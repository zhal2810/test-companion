#!/usr/bin/env python3
"""pg_client.py — native PostgreSQL client untuk cron scripts era.

Menggantikan akses PostgREST (`/rest/v1` + header JWT). Semua nilai query
dikirim sebagai parameter `%s`, nama tabel/kolom divalidasi lalu di-quote.
Koneksi dibuka lewat libpq startup `options="-c role=era_service"` supaya
setiap koneksi berjalan sebagai role dengan hak penuh (era_authenticator
memiliki NOINHERIT).

Contoh:
    from pg_client import pg_request, pg_select, pg_upsert
    rows = pg_request("GET", "countries?select=country_id&limit=10")
    pg_upsert("upstream_cursor", [{"procedure": "x", "cursor": 1}], merge=True)
"""
from __future__ import annotations

import os
import re
import urllib.parse
from pathlib import Path
from typing import Any, Iterable, Sequence

import psycopg
from psycopg import sql
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

_IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_ENV_FILES = (
    Path("/opt/era/.env"),
    Path(__file__).resolve().parents[1] / ".env",
)

_FilterOps = {
    "eq": "=",
    "neq": "<>",
    "gt": ">",
    "gte": ">=",
    "lt": "<",
    "lte": "<=",
    "like": "LIKE",
    "ilike": "ILIKE",
}

_conflict_cache: dict[str, tuple[str, ...]] = {}


def load_env() -> None:
    """Isi os.environ dari .env lokal bila belum diset (env menang)."""
    for path in _ENV_FILES:
        if not path.is_file():
            continue
        for raw in path.read_text(encoding="utf-8", errors="replace").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            if key.startswith("PG") or key in os.environ:
                continue
            val = val.strip().strip('"').strip("'")
            os.environ[key] = val


def database_url() -> str:
    load_env()
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        raise RuntimeError("DATABASE_URL belum dikonfigurasi")
    return url


def db_role() -> str:
    """Role startup untuk koneksi (default era_service)."""
    load_env()
    role = os.environ.get("DB_ROLE", "").strip() or "era_service"
    if not _IDENT_RE.fullmatch(role):
        raise ValueError(f"DB_ROLE tidak valid: {role!r}")
    return role


def connect() -> psycopg.Connection[dict[str, Any]]:
    """Buka koneksi native dengan startup options `-c role=<DB_ROLE>`."""
    return psycopg.connect(
        database_url(),
        options=f"-c role={db_role()}",
        autocommit=True,
        row_factory=dict_row,
    )


def _ident(name: str) -> sql.Identifier:
    if not isinstance(name, str) or not _IDENT_RE.fullmatch(name) or len(name) > 63:
        raise ValueError(f"Identifier SQL tidak valid: {name!r}")
    return sql.Identifier(name)


def _value(v: Any) -> Any:
    """Bungkus dict/list sebagai jsonb (kolom Public tidak memakai array)."""
    if isinstance(v, (dict, list)):
        return Jsonb(v)
    return v


def _split_path(path: str) -> tuple[str, dict[str, str]]:
    path = (path or "").lstrip("/")
    if "?" in path:
        table, qs = path.split("?", 1)
    else:
        table, qs = path, ""
    if not table:
        raise ValueError("Nama tabel wajib diisi")
    params: dict[str, str] = {}
    for part in qs.split("&"):
        if not part:
            continue
        k, _, v = part.partition("=")
        params[urllib.parse.unquote_plus(k)] = urllib.parse.unquote_plus(v)
    return table, params


def _parse_filter(col: str, expr: str, params: list[Any]) -> sql.Composable:
    """Terjemahkan filter PostgREST (`eq.`, `in.(...)`, `is.null`, `not.in.(...)`)
    menjadi SQL berparameter `%s`.
    """
    negated = False
    if expr.startswith("not."):
        negated = True
        expr = expr[4:]

    if "." in expr:
        op, val = expr.split(".", 1)
    else:
        op, val = "eq", expr
    op = op.lower()

    if op == "is":
        val_l = val.lower()
        if val_l == "null":
            clause = sql.SQL("{} IS NULL").format(_ident(col))
        elif val_l in ("true", "false"):
            clause = sql.SQL("{} IS {}").format(_ident(col), sql.SQL(val_l.upper()))
        elif val_l == "unknown":
            clause = sql.SQL("{} IS UNKNOWN").format(_ident(col))
        else:
            raise ValueError(f"Operator is tidak dikenal: {expr!r}")
        return sql.SQL("NOT ({})").format(clause) if negated else clause

    if op in ("in", "notin") or (op == "not" and negated):
        # Bentuk: in.(a,b,c), not.in.(a,b,c)
        inner = val
        if inner.startswith("(") and inner.endswith(")"):
            inner = inner[1:-1]
        items = [x for x in inner.split(",") if x != ""] if inner else []
        if not items:
            return sql.SQL("FALSE") if not negated else sql.SQL("TRUE")
        placeholders = sql.SQL(", ").join(sql.Placeholder() * len(items))
        params.extend(items)
        clause = sql.SQL("{} IN ({})").format(_ident(col), placeholders)
        return sql.SQL("NOT ({})").format(clause) if negated else clause

    if op not in _FilterOps:
        raise ValueError(f"Operator filter tidak didukung: {col}={expr!r}")
    params.append(val)
    clause = sql.SQL("{} {} %s").format(_ident(col), sql.SQL(_FilterOps[op]))
    return sql.SQL("NOT ({})").format(clause) if negated else clause


def _build_where(
    query: dict[str, str], params: list[Any]
) -> tuple[sql.Composable | None, list[str], list[str], int | None, int | None]:
    clauses: list[sql.Composable] = []
    select_cols: list[str] = []
    order_clauses: list[str] = []
    limit: int | None = None
    offset: int | None = None

    for key, raw in query.items():
        if key == "select":
            select_cols = [c.strip() for c in raw.split(",") if c.strip()]
        elif key == "order":
            for part in raw.split(","):
                seg = part.strip().split(".")
                if not seg or not seg[0]:
                    continue
                col = _ident(seg[0])
                direction = "ASC"
                nulls = ""
                for opt in seg[1:]:
                    o = opt.lower()
                    if o in ("asc", "desc"):
                        direction = o.upper()
                    elif o in ("nullsfirst", "nullslast"):
                        nulls = " NULLS FIRST" if o == "nullsfirst" else " NULLS LAST"
                order_clauses.append(f"{col.as_string(None)} {direction}{nulls}")
        elif key == "limit":
            limit = int(raw)
        elif key == "offset":
            offset = int(raw)
        elif key in ("on_conflict", "columns", "return"):
            continue
        else:
            clauses.append(_parse_filter(key, raw, params))

    where = (
        sql.SQL(" WHERE ") + sql.SQL(" AND ").join(clauses) if clauses else None
    )
    return where, select_cols, order_clauses, limit, offset


def _select_list(select_cols: Sequence[str]) -> sql.Composable:
    if not select_cols or select_cols == ["*"]:
        return sql.SQL("*")
    return sql.SQL(", ").join(_ident(c) for c in select_cols)


def pg_query(
    text: str | sql.Composable,
    params: Sequence[Any] | None = None,
    *,
    fetch: bool = True,
) -> list[dict[str, Any]]:
    """Jalankan SQLberparameter, gagal cepat bila error (tanpa fallback palsu)."""
    with connect() as conn:
        with conn.cursor() as cur:
            cur.execute(text, list(params or []))
            if fetch and cur.description is not None:
                return list(cur.fetchall())
            return []


def pg_select(table: str, query: str | dict[str, str] = "") -> list[dict[str, Any]]:
    t, q0 = _split_path(table)
    q: dict[str, str] = dict(q0)
    if isinstance(query, dict):
        q.update(query)
    elif "?" in query:
        _, q1 = _split_path(query)
        q.update(q1)
    elif query:
        _, q2 = _split_path(f"{t}?{query}")
        q.update(q2)
    params: list[Any] = []
    where, cols, orders, limit, offset = _build_where(q, params)
    parts = [sql.SQL("SELECT "), _select_list(cols), sql.SQL(" FROM "), _ident(t)]
    if where is not None:
        parts.append(where)
    if orders:
        parts.append(sql.SQL(" ORDER BY ") + sql.SQL(", ").join(sql.SQL(o) for o in orders))
    if limit is not None:
        params.append(limit)
        parts.append(sql.SQL(" LIMIT %s"))
    if offset is not None:
        params.append(offset)
        parts.append(sql.SQL(" OFFSET %s"))
    return pg_query(sql.SQL("").join(parts), params)


def pg_count(table: str, query: str | dict[str, str] = "") -> int:
    t, q0 = _split_path(table)
    q: dict[str, str] = dict(q0)
    if isinstance(query, dict):
        q.update(query)
    elif "?" in query:
        _, q1 = _split_path(query)
        q.update(q1)
    elif query:
        _, q2 = _split_path(f"{t}?{query}")
        q.update(q2)
    params: list[Any] = []
    where, _, _, _, _ = _build_where(q, params)
    parts = [sql.SQL("SELECT count(*)::bigint AS n FROM "), _ident(t)]
    if where is not None:
        parts.append(where)
    rows = pg_query(sql.SQL("").join(parts), params)
    return int(rows[0]["n"]) if rows else 0


def table_conflict_cols(table: str) -> tuple[str, ...]:
    """Balik kolom primary key (atau unique index pertama) untuk ON CONFLICT."""
    if table in _conflict_cache:
        return _conflict_cache[table]
    rows = pg_query(
        """
        SELECT a.attname AS col
        FROM pg_index i
        JOIN pg_class c ON c.oid = i.indrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY(i.indkey)
        WHERE n.nspname = 'public' AND c.relname = %s
          AND i.indisunique AND i.indnkeyatts = cardinality(i.indkey)
        ORDER BY i.indisprimary DESC, i.indexrelid ASC,
                 array_position(i.indkey::int[], a.attnum)
        """,
        [table],
    )
    # ambil group pertama (primary key bila ada)
    cols: tuple[str, ...] = tuple()
    if rows:
        pk_rows = pg_query(
            """
            SELECT a.attname AS col
            FROM pg_index i
            JOIN pg_class c ON c.oid = i.indrelid
            JOIN pg_namespace n ON n.oid = c.relnamespace
            JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ANY(i.indkey)
            WHERE n.nspname = 'public' AND c.relname = %s AND i.indisprimary
            ORDER BY array_position(i.indkey::int[], a.attnum)
            """,
            [table],
        )
        cols = tuple(r["col"] for r in (pk_rows or rows))
    if not cols:
        raise RuntimeError(f"Tidak ada primary/unique constraint untuk tabel {table!r}")
    _conflict_cache[table] = cols
    return cols


def pg_upsert(
    table: str,
    rows: Sequence[dict[str, Any]],
    on_conflict: str | Iterable[str] | None = None,
    *,
    merge: bool = True,
    returning: bool = False,
) -> list[dict[str, Any]]:
    """Insert bulk + ON CONFLICT DO UPDATE / DO NOTHING, semua nilai %s."""
    rows = list(rows)
    if not rows:
        return []
    cols = list(dict.fromkeys(k for r in rows for k in r.keys()))
    if not cols:
        raise ValueError("Baris kosong tidak bisa di-insert")
    if isinstance(on_conflict, str):
        conflict_cols = [c.strip() for c in on_conflict.split(",") if c.strip()]
    elif on_conflict is not None:
        conflict_cols = list(on_conflict)
    else:
        conflict_cols = list(table_conflict_cols(table))

    col_idents = sql.SQL(", ").join(_ident(c) for c in cols)
    val_rows: list[sql.Composable] = []
    params: list[Any] = []
    for r in rows:
        params.extend(_value(r.get(c)) for c in cols)
        val_rows.append(sql.SQL("(") + sql.SQL(", ").join(sql.Placeholder() * len(cols)) + sql.SQL(")"))

    parts = [
        sql.SQL("INSERT INTO "), _ident(table),
        sql.SQL(" ("), col_idents, sql.SQL(") VALUES "),
        sql.SQL(", ").join(val_rows),
    ]
    if conflict_cols:
        conflict_idents = sql.SQL(", ").join(_ident(c) for c in conflict_cols)
        parts.append(sql.SQL(" ON CONFLICT (") + conflict_idents + sql.SQL(") "))
        if merge:
            update_cols = [c for c in cols if c not in conflict_cols]
            if update_cols:
                sets = sql.SQL(", ").join(
                    sql.SQL("{} = EXCLUDED.{}").format(_ident(c), _ident(c))
                    for c in update_cols
                )
                parts.append(sql.SQL("DO UPDATE SET ") + sets)
            else:
                parts.append(sql.SQL("DO NOTHING"))
        else:
            parts.append(sql.SQL("DO NOTHING"))
    if returning:
        parts.append(sql.SQL(" RETURNING *"))
    return pg_query(sql.SQL("").join(parts), params, fetch=returning)


def pg_insert(
    table: str, rows: Sequence[dict[str, Any]], *, returning: bool = False
) -> list[dict[str, Any]]:
    return pg_upsert(table, rows, None, merge=False, returning=returning)


def pg_update(
    table: str,
    patch: dict[str, Any],
    query: str = "",
    *,
    returning: bool = False,
) -> list[dict[str, Any]]:
    if not patch:
        raise ValueError("patch kosong")
    params: list[Any] = []
    where, _, _, _, _ = _build_where(query, params)
    set_parts = sql.SQL(", ").join(
        sql.SQL("{} = %s").format(_ident(c)) for c in patch.keys()
    )
    set_params = [_value(v) for v in patch.values()]
    parts = [sql.SQL("UPDATE "), _ident(table), sql.SQL(" SET "), set_parts]
    if where is not None:
        parts.append(where)
    if returning:
        parts.append(sql.SQL(" RETURNING *"))
    return pg_query(sql.SQL("").join(parts), set_params + params, fetch=returning)


def pg_delete(
    table: str, query: str = "", *, returning: bool = False
) -> list[dict[str, Any]]:
    params: list[Any] = []
    where, _, _, _, _ = _build_where(query, params)
    parts = [sql.SQL("DELETE FROM "), _ident(table)]
    if where is not None:
        parts.append(where)
    if returning:
        parts.append(sql.SQL(" RETURNING *"))
    return pg_query(sql.SQL("").join(parts), params, fetch=returning)


def pg_rpc(fn: str, args: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    args = args or {}
    arg_parts = [sql.SQL("{} => %s").format(_ident(k)) for k in args.keys()]
    params = [_value(v) for v in args.values()]
    text = sql.SQL("SELECT * FROM {}({})").format(_ident(fn), sql.SQL(", ").join(arg_parts))
    return pg_query(text, params)


def pg_request(
    method: str,
    path: str,
    payload: Any = None,
    *,
    prefer: str = "",
) -> Any:
    """Adapter kompatibel dengan pola `sb_request(method, path, ...)`.

    `path` tetap memakai format query PostgREST (`tabel?kol=eq.nilai`),
    tetapi diterjemahkan ke SQL berparameter `%s`; tidak ada URL /rest/v1
    maupun header JWT.
    """
    method = method.upper()
    table, query = _split_path(path)
    prefers = {p.strip().lower() for p in (prefer or "").split(",") if p.strip()}
    merge = "resolution=merge-duplicates" in prefers or "resolution=resolution=merge-duplicates" in prefers
    returning = "return=representation" in prefers

    if method == "GET":
        return pg_select(table, query)
    if method == "DELETE":
        return pg_delete(table, query, returning=returning)
    if method == "PATCH":
        if not isinstance(payload, dict):
            raise ValueError("PATCH butuh dict payload")
        return pg_update(table, payload, query, returning=returning)
    if method == "POST":
        if isinstance(payload, dict):
            payload = [payload]
        if not isinstance(payload, list):
            raise ValueError("POST butuh list/dict rows")
        on_conflict = query.get("on_conflict")
        return pg_upsert(
            table, payload, on_conflict, merge=merge, returning=returning
        )
    raise ValueError(f"Method tidak didukung: {method!r}")
