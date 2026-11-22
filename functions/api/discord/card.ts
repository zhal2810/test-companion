// functions/api/discord/card.ts
// Proxy kartu QuickChart supaya Discord fetch lewat domain sendiri.
// Discord kadang gagal mengambil gambar langsung dari quickchart.io.

function cardUrlFromRequest(request: Request): string | null {
  const raw = new URL(request.url).searchParams.get('url');
  if (!raw) return null;

  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname !== 'quickchart.io') return null;
    if (parsed.pathname !== '/watermark') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export const onRequest: PagesFunction = async ({ request }) => {
  const cardUrl = cardUrlFromRequest(request);
  if (!cardUrl) {
    return new Response('Invalid card URL', { status: 400 });
  }

  try {
    const upstream = await fetch(cardUrl, {
      headers: { Accept: 'image/png,image/webp,image/*' },
    });
    if (!upstream.ok || !upstream.body) {
      return new Response(`QuickChart HTTP ${upstream.status}`, { status: 502 });
    }

    const type = upstream.headers.get('Content-Type') || 'image/png';
    return new Response(upstream.body, {
      headers: {
        'Content-Type': type,
        'Cache-Control': 'public, max-age=300',
      },
    });
  } catch (e) {
    console.log(`[CARD PROXY] error: ${e}`);
    return new Response('Card fetch failed', { status: 502 });
  }
};
