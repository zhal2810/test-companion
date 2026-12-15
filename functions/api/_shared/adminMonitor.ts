// functions/api/_shared/adminMonitor.ts
// Perintah monitoring admin untuk bot Discord (khusus deployment VPS/Node).
//
// Semua data diambil dari host lokal:
//   - journalctl  → log per service
//   - systemctl   → unit gagal + jadwal timer
//   - os/statfs   → RAM, load, disk
//   - HTTP lokal  → health server + PostgREST
//
// Di Cloudflare Pages modul ini tidak dipakai (handler akan mengembalikan pesan).
// Command hanya untuk admin; jangan didaftarkan di daftar /help.

export const ADMIN_UNITS = [
  'era-web',
  'era-discord-signal',
  'era-bursa',
  'era-turnover',
  'era-market-tax',
  'era-countries',
  'era-contract-baseline',
] as const;

type EnvLike = Record<string, any>;

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

const isNode =
  typeof process !== 'undefined' && !!process.versions?.node;

const ANSI = /\u001b\[[0-9;]*m/g;
const stripAnsi = (s: string): string => s.replace(ANSI, '');

const MAX_CHARS = 1850;

function clamp(s: string, max = MAX_CHARS): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max - 40)}\n… (dipotong)`;
}

function run(
  cmd: string,
  args: string[],
  timeoutMs = 10000,
): Promise<RunResult> {
  return (async () => {
    const { execFile } = await import('node:child_process');
    return new Promise<RunResult>((resolve) => {
      execFile(
        cmd,
        args,
        {
          timeout: timeoutMs,
          maxBuffer: 4 * 1024 * 1024,
          env: { ...process.env, SYSTEMD_COLORS: '0', SYSTEMD_PAGER: '' },
        },
        (err, stdout, stderr) => {
          const code = err ? Number((err as any).code) : 0;
          resolve({
            code: Number.isFinite(code) ? code : 1,
            stdout: String(stdout ?? ''),
            stderr: String(stderr ?? ''),
          });
        },
      );
    });
  })();
}

function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  const gb = n / 1024 ** 3;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${(n / 1024 ** 2).toFixed(0)} MB`;
}

function fmtUptime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}h ${h}j`;
  if (h > 0) return `${h}j ${m}m`;
  return `${m}m`;
}

function fmtDur(us: number): string {
  if (!Number.isFinite(us) || us <= 0) return '-';
  const s = Math.round(us / 1_000_000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}j ${m % 60}m` : `${h}j`;
  return `${Math.floor(h / 24)}h ${h % 24}j`;
}

function fmtClock(us: number): string {
  if (!Number.isFinite(us) || us <= 0) return '-';
  return `${new Date(us / 1000).toISOString().slice(11, 19)}Z`;
}

// ─── /log ────────────────────────────────────────────────────────────────────

export async function buildLogReport(unit: string, lines: number): Promise<string> {
  if (!isNode) return 'Perintah ini hanya tersedia di server VPS.';

  const u = (ADMIN_UNITS as readonly string[]).includes(unit) ? unit : 'era-web';
  const n = Math.min(40, Math.max(5, Math.floor(Number(lines) || 20)));

  const r = await run('/usr/bin/journalctl', [
    '-q',
    '-u',
    u,
    '-n',
    String(n),
    '--no-pager',
    '-o',
    'short-iso',
  ]);

  const body = stripAnsi(r.stdout || r.stderr).trim() || '(tidak ada output)';
  return clamp(`📜 **Log \`${u}\`** — ${n} baris terakhir\n\`\`\`\n${body}\n\`\`\``);
}

// ─── /error ──────────────────────────────────────────────────────────────────

export async function buildErrorReport(): Promise<string> {
  if (!isNode) return 'Perintah ini hanya tersedia di server VPS.';

  const failed = await run('/usr/bin/systemctl', [
    '--failed',
    '--no-pager',
    '--plain',
    '--no-legend',
  ]);

  const jargs = ['-q', '--no-pager', '-o', 'short-iso', '-n', '25', '-p', 'warning'];
  for (const u of ADMIN_UNITS) jargs.push('-u', u);
  const journal = await run('/usr/bin/journalctl', jargs);

  const failedText = stripAnsi(failed.stdout).trim();
  const journalText = stripAnsi(journal.stdout).trim();
  const noEntries = !journalText || journalText === '-- No entries --';

  const parts = [
    '🩺 **Unit gagal**',
    failedText ? `\`\`\`\n${failedText}\n\`\`\`` : '✅ Tidak ada unit gagal.',
    '',
    '⚠️ **Warning/error terbaru (era-*)**',
    noEntries ? '✅ Tidak ada warning/error.' : `\`\`\`\n${journalText}\n\`\`\``,
  ];

  return clamp(parts.join('\n'));
}

// ─── /status ─────────────────────────────────────────────────────────────────

interface CpuSample {
  idle: number;
  total: number;
}

function parseCpuLine(text: string): CpuSample | null {
  const line = text.split('\n').find((l) => l.startsWith('cpu '));
  if (!line) return null;
  const nums = line.trim().split(/\s+/).slice(1).map(Number);
  if (nums.length < 4 || nums.some((n) => !Number.isFinite(n))) return null;
  // idle + iowait dianggap waktu menganggur (seperti top).
  const idle = (nums[3] || 0) + (nums[4] || 0);
  const total = nums.reduce((a, b) => a + b, 0);
  return { idle, total };
}

/** Persentase CPU terpakai total, dihitung dari selisih dua sampel /proc/stat. */
async function readCpuUsagePct(): Promise<number | null> {
  try {
    const fsp = await import('node:fs/promises');
    const first = parseCpuLine(await fsp.readFile('/proc/stat', 'utf8'));
    if (!first) return null;
    await new Promise((resolve) => setTimeout(resolve, 250));
    const second = parseCpuLine(await fsp.readFile('/proc/stat', 'utf8'));
    if (!second) return null;
    const totalDelta = second.total - first.total;
    const idleDelta = second.idle - first.idle;
    if (totalDelta <= 0) return null;
    const busy = (totalDelta - idleDelta) / totalDelta;
    return Math.max(0, Math.min(100, Math.round(busy * 100)));
  } catch {
    return null;
  }
}

/** RAM terpakai mengikuti top: total - MemAvailable (bukan MemFree). */
async function readMemInfo(): Promise<{ total: number; used: number } | null> {
  try {
    const fsp = await import('node:fs/promises');
    const text = await fsp.readFile('/proc/meminfo', 'utf8');
    const get = (key: string): number => {
      const m = text.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm'));
      return m ? Number(m[1]) * 1024 : 0;
    };
    const total = get('MemTotal');
    const available = get('MemAvailable');
    if (total > 0 && available > 0) return { total, used: total - available };
    return null;
  } catch {
    return null;
  }
}

async function countRowsWhere(env: EnvLike, table: string, filter = ''): Promise<number | null> {
  const url = String(env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = String(env.SUPABASE_SERVICE_KEY || '');
  if (!url || !key) return null;
  try {
    const q = filter ? `&${filter}` : '';
    const res = await fetch(`${url}/rest/v1/${table}?select=*${q}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, Prefer: 'count=exact', Range: '0-0' },
    });
    const total = (res.headers.get('content-range') || '').split('/')[1];
    return total && total !== '*' ? Number(total) : null;
  } catch { return null; }
}

async function countDistinctCompany(env: EnvLike): Promise<number | null> {
  const url = String(env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = String(env.SUPABASE_SERVICE_KEY || '');
  if (!url || !key) return null;
  try {
    const res = await fetch(`${url}/rest/v1/dim_company_estimate?select=company_id`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    if (!res.ok) return null;
    const rows = await res.json() as any[];
    return new Set(rows.map((r) => String(r.company_id))).size;
  } catch { return null; }
}

async function latestCompanyEstimate(env: EnvLike): Promise<string | null> {
  const url = String(env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = String(env.SUPABASE_SERVICE_KEY || '');
  if (!url || !key) return null;
  try {
    const res = await fetch(`${url}/rest/v1/dim_company_estimate?select=updated_at&order=updated_at.desc&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    if (!res.ok) return null;
    const rows = await res.json() as any[];
    return rows[0]?.updated_at ?? null;
  } catch { return null; }
}

async function latestCompanyCursor(env: EnvLike): Promise<{ page: number | null; hasCursor: boolean; updatedAt: string | null } | null> {
  const url = String(env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = String(env.SUPABASE_SERVICE_KEY || '');
  if (!url || !key) return null;
  try {
    const res = await fetch(`${url}/rest/v1/upstream_cursor?select=page,cursor,updated_at&procedure=eq.company.getCompanies&order=updated_at.desc&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    if (!res.ok) return null;
    const rows = await res.json() as any[];
    if (!rows.length) return null;
    return {
      page: Number(rows[0].page ?? 0) || null,
      hasCursor: rows[0].cursor != null,
      updatedAt: rows[0].updated_at ?? null,
    };
  } catch { return null; }
}

async function countRows(env: EnvLike, table: string): Promise<string> {
  const cnt = await countRowsWhere(env, table, '');
  return cnt === null ? 'n/a' : String(cnt);
}

export async function buildProgressReport(env: EnvLike = {}, section = 'all'): Promise<string> {

  if (!isNode) return 'Perintah ini hanya tersedia di server VPS.';
  const parts: string[] = [];

  if (section === 'all' || section === 'detail') {
    const [user, mu, party] = await Promise.all([
      Promise.all([
        countRowsWhere(env, 'dim_user', ''),
        countRowsWhere(env, 'dim_user', 'detail_fetched_at=not.is.null'),
        countRowsWhere(env, 'dim_user', 'is_active=eq.true'),
        countRowsWhere(env, 'dim_user', 'is_active=eq.false'),
      ]),
      Promise.all([
        countRowsWhere(env, 'dim_mu', ''),
        countRowsWhere(env, 'dim_mu', 'detail_fetched_at=not.is.null'),
      ]),
      Promise.all([
        countRowsWhere(env, 'dim_party', ''),
        countRowsWhere(env, 'dim_party', 'detail_fetched_at=not.is.null'),
      ]),
    ]);

    const render = (title: string, counts: (number | null)[], showActive: boolean) => {
      const [total, done, active, inactive] = counts;
      if (total === null) return `❌ Gagal ambil data ${title}.`;
      const pending = Math.max(0, total - (done ?? 0));
      const pct = total > 0 ? (((done ?? 0) / total) * 100).toFixed(1) : '0.0';
      const barLen = 12;
      const filled = total > 0 ? Math.round(((done ?? 0) / total) * barLen) : 0;
      const bar = '█'.repeat(filled) + '░'.repeat(barLen - filled);
      const lines = [
        `📊 **${title}** \`${bar}\` ${pct}%`,
        `Done: ${(done ?? 0).toLocaleString()} / ${total.toLocaleString()} · Pending: ${pending.toLocaleString()}`,
      ];
      if (showActive) {
        lines.push(`Active: ${active?.toLocaleString() ?? 'n/a'} · Inactive: ${inactive?.toLocaleString() ?? 'n/a'}`);
      }
      return lines.join('\n');
    };

    const renderCompanies = async (): Promise<string> => {
      const [estRows, estCompanies, lastUpdated, crawl] = await Promise.all([
        countRowsWhere(env, 'dim_company_estimate', ''),
        countDistinctCompany(env),
        latestCompanyEstimate(env),
        latestCompanyCursor(env),
      ]);
      if (estRows === null && estCompanies === null) return '❌ Gagal ambil data company.';
      const lines = ['📊 **Companies (estimate)**'];
      if (estRows !== null) lines.push(`Rows: ${estRows.toLocaleString()}${estCompanies !== null && estCompanies !== estRows ? ` · company: ${estCompanies.toLocaleString()}` : ''}`);
      if (lastUpdated) {
        const d = new Date(lastUpdated);
        if (!Number.isNaN(d.getTime())) lines.push(`Last update: ${d.toISOString().replace('T', ' ').slice(0, 19)}Z`);
      }
      if (crawl) {
        lines.push(`Company crawl: p${crawl.page ?? '?'}${crawl.hasCursor ? ' ➡️' : ' ✅'} (${crawl.updatedAt ? new Date(crawl.updatedAt).toISOString().slice(11, 19) + 'Z' : 'n/a'} lalu)`);
      }
      return lines.join('\n');
    };

    parts.push(
      render('dim_user (detail)', user, true),
      '',
      render('dim_mu (detail)', mu, false),
      '',
      render('dim_party (detail)', party, false),
    );

    parts.push('', await renderCompanies());
  }

  if (section === 'all' || section === 'crawl') {
    if (parts.length > 0) parts.push('');
    parts.push('🕸️ **Crawl Upstream Cursor**');
    try {
      const url = String(env.SUPABASE_URL || '').replace(/\/$/, '');
      const key = String(env.SUPABASE_SERVICE_KEY || '');
      const procs = 'user.getUsersByCountry,mu.getManyPaginated,party.getManyPaginated';
      const res = await fetch(`${url}/rest/v1/upstream_cursor?select=procedure,scope,page,cursor,updated_at&procedure=in.(${procs})&order=updated_at.desc&limit=15`, {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
      });
      const data = await res.json() as any[];
      if (Array.isArray(data) && data.length > 0) {
        for (const r of data) {
          const procShort = String(r.procedure).replace('user.getUsersByCountry', 'user.country').replace('mu.getManyPaginated', 'mu').replace('party.getManyPaginated', 'party');
          const hasNext = r.cursor != null;
          const ago = fmtUptime(Math.floor((Date.now() - new Date(r.updated_at).getTime()) / 1000));
          parts.push(`• \`${procShort}\` [${r.scope}] p${r.page} ${hasNext ? '➡️' : '✅'} (${ago} lalu)`);
        }
      } else {
        parts.push('_Tidak ada data cursor_');
      }
    } catch { parts.push('_Gagal ambil data cursor_'); }
  }

  return clamp(parts.join('\n'));
}

export async function buildStatusReport(env: EnvLike = {}): Promise<string> {
  if (!isNode) return 'Perintah ini hanya tersedia di server VPS.';

  const os = await import('node:os');
  const fsp = await import('node:fs/promises');

  const load = os.loadavg();
  const [cpuPct, memInfo] = await Promise.all([readCpuUsagePct(), readMemInfo()]);
  const totalMem = memInfo ? memInfo.total : os.totalmem();
  const usedMem = memInfo ? memInfo.used : os.totalmem() - os.freemem();
  const memPct = totalMem ? Math.round((usedMem / totalMem) * 100) : 0;

  let disk = 'n/a';
  try {
    const st: any = await (fsp as any).statfs('/');
    const total = Number(st.blocks) * Number(st.bsize);
    const free = Number(st.bfree) * Number(st.bsize);
    const used = total - free;
    disk = `${fmtBytes(used)} / ${fmtBytes(total)} (${total ? Math.round((used / total) * 100) : 0}%)`;
  } catch {
    /* abaikan */
  }

  // Health server + PostgREST
  let web = '❌ tidak merespons';
  try {
    const res = await fetch('http://127.0.0.1:3000/api/health', {
      signal: AbortSignal.timeout(3000),
    });
    web = res.ok ? '✅ OK' : `❌ HTTP ${res.status}`;
  } catch {
    /* biarkan */
  }

  let db = 'n/a';
  const dbUrl = String(env.SUPABASE_URL || '').replace(/\/$/, '');
  const dbKey = String(env.SUPABASE_SERVICE_KEY || '');
  if (dbUrl && dbKey) {
    try {
      const res = await fetch(`${dbUrl}/rest/v1/countries?select=code&limit=1`, {
        headers: { apikey: dbKey, Authorization: `Bearer ${dbKey}` },
        signal: AbortSignal.timeout(3000),
      });
      db = res.ok ? '✅ OK' : `❌ HTTP ${res.status}`;
    } catch {
      db = '❌ tidak merespons';
    }
  }

  // Timer
  const timersRes = await run('/usr/bin/systemctl', [
    'list-timers',
    'era-*',
    '--all',
    '--no-pager',
    '--output=json',
  ]);

  let timers: any[] = [];
  try {
    timers = JSON.parse(timersRes.stdout || '[]');
  } catch {
    timers = [];
  }

  // Unit gagal
  const failedRes = await run('/usr/bin/systemctl', [
    '--failed',
    '--no-pager',
    '--plain',
    '--no-legend',
  ]);
  const failedLines = stripAnsi(failedRes.stdout)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  // Log terakhir tiap cron
  const crons = [
    'era-discord-signal',
    'era-bursa',
    'era-turnover',
    'era-market-tax',
    'era-countries',
    'era-contract-baseline',
  ];
  const lastRuns = await Promise.all(
    crons.map(async (u) => {
      const r = await run(
        '/usr/bin/journalctl',
        ['-q', '-u', u, '-n', '1', '--no-pager', '-o', 'cat'],
        4000,
      );
      const line =
        stripAnsi(r.stdout).trim().split('\n').filter(Boolean).pop() ||
        '(tidak ada output)';
      return `• \`${u.replace('era-', '')}\`: ${line.slice(0, 110)}`;
    }),
  );

  const [signalCount, snapshotCount] = await Promise.all([
    countRows(env, 'discord_signal_state'),
    countRows(env, 'profile_snapshots'),
  ]);

  const timerLines = timers
    .filter((t) => t && t.unit)
    .map((t) => {
      const next = Number(t.next) || 0;
      // systemctl JSON mengembalikan `left` sebagai timestamp absolut juga,
      // jadi hitung sendiri dari selisih waktu sekarang.
      const leftUs = next > 0 ? next - Date.now() * 1000 : 0;
      const label = String(t.activates || t.unit).replace('era-', '').replace('.service', '');
      const when =
        next <= 0
          ? 'next -'
          : leftUs <= 0
            ? '⏳ berjalan'
            : `next ${fmtDur(leftUs)} (${fmtClock(next)})`;
      return `• \`${label}\` — ${when}`;
    });

  const parts = [
    `🖥️ **STATUS VPS** · ${new Date().toISOString().slice(11, 16)} UTC`,
    `Uptime: ${fmtUptime(os.uptime())}`,
    `Load: ${load.map((n) => n.toFixed(2)).join(' / ')}`,
    `CPU: ${cpuPct === null ? 'n/a' : `${cpuPct}%`}`,
    `RAM: ${fmtBytes(usedMem)} / ${fmtBytes(totalMem)} (${memPct}%)`,
    `Disk /: ${disk}`,
    `Web :3000: ${web}`,
    `DB PostgREST: ${db}`,
    `Data sinyal: ${signalCount} · snapshot profil: ${snapshotCount}`,
    `Unit gagal: ${failedLines.length ? `⚠️ ${failedLines.length}` : '✅ 0'}`,
    '',
    '⏱️ **Timer**',
    timerLines.length ? timerLines.join('\n') : '(tidak ada timer)',
    '',
    '🗒️ **Cron terakhir**',
    lastRuns.join('\n'),
  ];

  if (failedLines.length) {
    parts.push('', '⚠️ **Detail unit gagal**', `\`\`\`\n${failedLines.join('\n')}\n\`\`\``);
  }

  return clamp(parts.join('\n'));
}
