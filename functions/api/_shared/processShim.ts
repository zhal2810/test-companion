// Cloudflare Workers tidak punya global `process`, tapi satori membaca
// process.env (JEST_WORKER_ID dsb.) saat modul di-init.
// Import file ini SEBELUM import satori.
const g = globalThis as any;
if (typeof g.process === 'undefined') {
  g.process = { env: { NODE_ENV: 'production' } };
}

// satori >= 0.6x memuat layout engine wasm lewat glue emscripten yang, saat
// mendeteksi `WorkerGlobalScope`, membaca `self.location.href`. Cloudflare
// Workers punya WorkerGlobalScope tapi TIDAK punya `self.location`, sehingga
// render gagal dengan "Cannot read properties of undefined (reading 'href')".
// Stub ini harus dipasang sebelum modul satori dievaluasi.
if (typeof g.WorkerGlobalScope !== 'undefined' && g.self && !g.self.location) {
  try {
    g.self.location = { href: 'https://bot.local/' };
  } catch {
    // Kalau global read-only, biarkan: satori akan melaporkan error aslinya.
  }
}
