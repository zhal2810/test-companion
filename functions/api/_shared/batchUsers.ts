// functions/api/_shared/batchUsers.ts
// Resolve banyak user dalam 1 request via tRPC batch (api2, cadangan api4):
// POST https://api2.warera.io/trpc/user.getUserById,...?batch=1
// body {"0":{"userId":"..."},"1":...} -> [{result:{data:{username,avatarUrl,country}}}, ...]
// 1 request per 50 user (limit komunitas ~500/mnt — jauh di bawah).
// Fallback: null (pemanggil lanjut ke getUserLite per user).

export interface BatchUser {
  username: string;
  avatarUrl: string;
  country: string;
}

export async function batchGetUsers(userIds: string[], timeoutMs = 10000): Promise<Map<string, BatchUser>> {
  const out = new Map<string, BatchUser>();
  const uniq = [...new Set((userIds || []).filter(Boolean))];
  for (let i = 0; i < uniq.length; i += 50) {
    const chunk = uniq.slice(i, i + 50);
    const proc = chunk.map(() => 'user.getUserById').join(',');
    const body: Record<string, unknown> = {};
    chunk.forEach((id, k) => {
      body[String(k)] = { userId: id };
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        // api2 dulu, api4 cadangan (host game client langsung).
        const bases = ['https://api2.warera.io', 'https://api4.warera.io'];
        let done = false;
        for (const base of bases) {
      try {
        const res = await fetch(`${base}/trpc/${proc}?batch=1`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          },
              body: JSON.stringify(body),
              signal: ctrl.signal,
            });
            if (!res.ok) continue;
            const json: any = await res.json();
            if (Array.isArray(json)) {
              json.forEach((entry: any, k: number) => {
                const u = entry?.result?.data;
                if (u && (u.username || u._id)) {
                  out.set(chunk[k], {
                    username: String(u.username || chunk[k].slice(0, 8)),
                    avatarUrl: u.avatarUrl ? String(u.avatarUrl) : '',
                    country: String(u.country || ''),
                  });
                }
              });
              done = true;
              break;
            }
          } catch {
            // coba base berikut
          }
        }
        clearTimeout(timer);
        if (done) break;
      } catch {
        // retry sekali
      } finally {
        clearTimeout(timer);
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  return out;
}
