// functions/api/discord/avatar.ts
// Proxy avatar WarEra supaya bisa dipakai QuickChart /watermark.
// QuickChart menolak hotlink langsung ke media.warera.io.

const AVATAR_HOST = 'media.warera.io';

function avatarUrlFromRequest(request: Request): string | null {
  const url = new URL(request.url);
  const raw = url.searchParams.get('url');
  if (!raw) return null;

  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname !== AVATAR_HOST) return null;
    if (!parsed.pathname.startsWith('/avatars/')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export const onRequest: PagesFunction = async ({ request }) => {
  const avatarUrl = avatarUrlFromRequest(request);
  if (!avatarUrl) {
    return new Response('Invalid avatar URL', { status: 400 });
  }

  try {
    const upstream = await fetch(avatarUrl, {
      headers: {
        Accept: 'image/jpeg,image/png,image/webp,image/*',
        Origin: 'https://app.warera.io',
        Referer: 'https://app.warera.io/',
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
      },
    });
    if (!upstream.ok || !upstream.body) {
      return new Response(`Upstream HTTP ${upstream.status}`, { status: 502 });
    }

    const type = upstream.headers.get('Content-Type') || 'image/jpeg';
    return new Response(upstream.body, {
      headers: {
        'Content-Type': type,
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch (e) {
    console.log(`[AVATAR PROXY] error: ${e}`);
    return new Response('Avatar fetch failed', { status: 502 });
  }
};
