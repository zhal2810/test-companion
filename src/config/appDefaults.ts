// Isi data kamu di sini biar tidak perlu input di Settings tiap buka app
// Aman untuk pemakaian PRIVATE. JANGAN commit token asli ke repo public!

// Token game JANGAN ditulis di sini — pindah ke secret server:
// - Lokal: OWNER_API_TOKEN di .env (gitignored)
// - Production: secret OWNER_API_TOKEN di Cloudflare Pages.
// Server menempelkannya otomatis untuk pengunjung tanpa token.
export const DEFAULT_TOKEN = "";
export const DEFAULT_USERNAME = "zxz";
export const DEFAULT_USER_ID = "69b6e417eb350ea7e6ec9bc6";

// Jika DEFAULT_TOKEN diisi, akan dipakai otomatis jika localStorage kosong.
// Prioritas: localStorage > DEFAULT_TOKEN > import.meta.env.VITE_WARERA_TOKEN

// Mode Bursa Only: true = hanya tampil Bursa Pasar, header tetap, lainnya hidden
export const SHOW_ONLY_MARKET = true;
