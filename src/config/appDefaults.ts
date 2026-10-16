// Isi data kamu di sini biar tidak perlu input di Settings tiap buka app
// Aman untuk pemakaian PRIVATE. JANGAN commit token asli ke repo public!

// Token game JANGAN ditulis di sini — pindah ke secret server:
// - Lokal: OWNER_API_TOKEN di .env (gitignored)
// - Production: secret OWNER_API_TOKEN di Cloudflare Pages.
// Server menempelkannya otomatis untuk pengunjung tanpa token.
export const DEFAULT_TOKEN = "";
// Default user dikosongkan — tiap browser cari/pilih akun sendiri,
// terakhir dilihat tersimpan di localStorage masing-masing.
export const DEFAULT_USERNAME = "";
export const DEFAULT_USER_ID = "";

// Jika DEFAULT_TOKEN diisi, akan dipakai otomatis jika localStorage kosong.
// Prioritas: localStorage > DEFAULT_TOKEN > import.meta.env.VITE_WARERA_TOKEN

// Mode Bursa Only: true = hanya tampil Bursa Pasar, header tetap, lainnya hidden
export const SHOW_ONLY_MARKET = true;
