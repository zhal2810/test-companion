// Cloudflare Workers tidak punya global `process`, tapi satori membaca
// process.env (JEST_WORKER_ID dsb.) saat modul di-init.
// Import file ini SEBELUM import satori.
const g = globalThis as any;
if (typeof g.process === 'undefined') {
  g.process = { env: { NODE_ENV: 'production' } };
}
