// supabase/functions/discord-signal/index.ts
// Proxy cron Supabase → Cloudflare Pages Function /api/discord-signal.
//
// pg_cron/pg_net gagal resolve domain pages.dev dari dalam project Supabase,
// jadi cron memanggil Edge Function ini (domain supabase.co), lalu Edge Function
// meneruskan ke Cloudflare.
//
// Deploy:
//   supabase functions deploy discord-signal --no-verify-jwt
//
// Secret Supabase yang dibutuhkan:
//   CRON_SECRET (sama dengan secret di Cloudflare)

const CLOUDFLARE_SIGNAL_URL =
  (Deno.env.get('DISCORD_SIGNAL_URL') || 'https://test-companion.pages.dev/api/discord-signal')
    .replace(/\/$/, '');

const JSON_HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-cron-secret',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: JSON_HEADERS });
  }
  if (req.method !== 'POST') {
    return json({ success: false, error: 'Gunakan POST' }, 405);
  }

  const expected = Deno.env.get('CRON_SECRET') || '';
  const received = req.headers.get('x-cron-secret') || '';
  if (!expected) return json({ success: false, error: 'CRON_SECRET belum diset' }, 500);
  if (!safeEqual(expected, received)) return json({ success: false, error: 'Unauthorized' }, 401);

  try {
    const rawBody = await req.text().catch(() => '');
    let forwarded: any = {};
    try { forwarded = rawBody ? JSON.parse(rawBody) : {}; } catch { forwarded = {}; }

    const url = new URL(req.url);
    const testMode =
      url.searchParams.get('test') === '1' ||
      url.searchParams.get('force') === '1' ||
      forwarded?.test === true ||
      forwarded?.force === true;
    if (testMode) forwarded.test = true;

    const res = await fetch(CLOUDFLARE_SIGNAL_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-cron-secret': expected,
      },
      body: JSON.stringify(forwarded),
    });
    const text = await res.text();
    let body: unknown = text;
    try { body = JSON.parse(text); } catch { /* biarkan text */ }
    return json(body, res.status);
  } catch (err: any) {
    console.error('[discord-signal] proxy error', err);
    return json({ success: false, error: err?.message || 'Gagal meneruskan sinyal' }, 502);
  }
});
