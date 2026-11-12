# Service Layer WarEra

Tujuan: komponen tidak pernah memanggil `fetchWarera` langsung. Semua akses API
lewat folder ini, supaya saat migrasi ke `@wareraprojects/api` (tRPC) cukup
mengubah satu file: `client.ts`.

## Struktur

```
services/warera/
  client.ts            # adapter transport (query + batch)
  types.ts             # WareraResult, WareraCall
  userService.ts       # user.getUserById, getUserLite, search, equipment, bundle
  transactionService.ts# transaction.getPaginatedTransactions + normalisasi
```

## Aturan pemakaian

```ts
// SALAH: komponen tahu nama prosedur & bentuk respons
const res = await fetchWarera('user.getUserById', { userId });

// BENAR: komponen panggil service domain
const res = await getUserById(userId);
```

Service mengembalikan `WareraResult<T>`:

```ts
{ success: boolean; error: string | null; data: T | null }
```

## Batching

`wareraClient.batch()` menerima beberapa prosedur dan menjaga urutan hasil:

```ts
const res = await wareraClient.batch([
  { procedure: 'user.getUserById', input: { userId } },
  { procedure: 'company.getCompanies', input: { userId } },
]);
// res.data[0] => user, res.data[1] => companies
```

Sekarang dijalankan paralel lewat proxy lokal. Setelah tRPC dipakai, method ini
memakai `httpBatchLink` (satu HTTP request untuk semua call) dengan signature
yang sama, jadi pemanggil tidak berubah.

## Migrasi ke tRPC nanti

Cukup ganti isi `client.ts`:

```ts
import { createAPIClient } from '@wareraprojects/api';

const trpc = createAPIClient({ apiKey: token });

async query<T>(procedure, input) {
  const [router, method] = procedure.split('.');
  return { success: true, error: null, data: await trpc[router][method](input) };
}
```

Komponen dan service domain tetap sama. Ini sebabnya `query()` memakai nama
prosedur bertitik (`router.method`) yang identik dengan struktur tRPC.

## Catatan

- Token privat (`transaction.*`, `inventoryAccount.*`) harus diteruskan dari
  pemanggil ke service, bukan dibaca diam-diam di komponen.
- `getPaginatedTransactions` sudah menormalkan respons array maupun
  `{ items, nextCursor }` menjadi `{ rows, nextCursor }`.
