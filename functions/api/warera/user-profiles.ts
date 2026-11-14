// functions/api/warera/user-profiles.ts
import { batchGetUsers } from '../_shared/batchUsers';

export const onRequestGet: PagesFunction = async (context) => {
  const { request } = context;
  const url = new URL(request.url);
  const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean);

  try {
    const map = await batchGetUsers(ids);
    const users = ids.map((id) => {
      const u = map.get(id);
      return {
        userId: id,
        username: u?.username || id.slice(0, 8),
        avatarUrl: u?.avatarUrl || '',
        country: u?.country || '',
      };
    });
    return Response.json({ success: true, users });
  } catch (err: any) {
    return Response.json({ success: false, error: err?.message || 'error' }, { status: 502 });
  }
};
