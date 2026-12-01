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
    const loc = {
      href: 'https://bot.local/',
      origin: 'https://bot.local',
      protocol: 'https:',
      host: 'bot.local',
      hostname: 'bot.local',
      port: '',
      pathname: '/',
      search: '',
      hash: ''
    };
    Object.defineProperty(g.self, 'location', {
      value: loc,
      writable: true,
      configurable: true,
      enumerable: true
    });
  } catch (e) {
    try { (g.self as any).location = { href: 'https://bot.local/' }; } catch {}
  }
}
