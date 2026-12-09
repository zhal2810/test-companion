// functions/api/ingest/run.ts
import type { Request, Response } from 'express';
import { runTier, type Tier } from '../_shared/ingest.js';

export default async function handler(req: Request, res: Response) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method_not_allowed' });
  const token = req.headers['x-ingest-token'] || (process.env as any).INGEST_TOKEN;
  const given = req.headers['x-ingest-token'];
  if (!token || !given || String(given) !== String(token)) {
    return res.status(401).json({ error: 'unauthorized' });
  }
  const tier = String((req.body as any)?.tier || req.query?.tier || 'static') as Tier;
  try {
    await runTier(tier);
    return res.status(200).json({ ok: true, tier });
  } catch (e: any) {
    console.error('[ingest/run] failed', e);
    return res.status(500).json({ error: String(e?.message || e) });
  }
}
