// functions/api/express-mount.ts
// Menjalankan handler Cloudflare Pages Functions (Discord) di Express/VPS.
//
// Handler aslinya memakai PagesFunction: (context) => Response.
// Di sini context dibuat dari request Express + process.env, dengan `waitUntil`
// yang menampung pekerjaan background (Discord butuh respons < 3 detik).

import express, { type Express, type Request, type Response } from 'express';
import { onRequest as discordInteraction } from './discord-interaction';
import { onRequestPost as discordSignal } from './discord-signal';

function headersToObject(req: Request): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (value == null) continue;
    headers[key] = Array.isArray(value) ? value.join(', ') : String(value);
  }
  return headers;
}

function originOf(req: Request): string {
  const proto =
    (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0].trim() ||
    req.protocol ||
    'http';
  const host =
    (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0].trim() ||
    req.headers.host ||
    '127.0.0.1';
  return `${proto}://${host}`;
}

async function sendFetchResponse(res: Response, response: globalThis.Response): Promise<void> {
  res.status(response.status);
  response.headers.forEach((value, key) => res.setHeader(key, value));
  const body = Buffer.from(await response.arrayBuffer());
  res.end(body);
}

function makeContext(req: Request, body: BodyInit | undefined) {
  const request = new Request(`${originOf(req)}${req.originalUrl}`, {
    method: req.method,
    headers: headersToObject(req),
    body,
  });

  const pending: Promise<unknown>[] = [];
  const context = {
    request,
    env: process.env,
    params: {},
    data: {},
    next: () => Promise.resolve(),
    waitUntil: (promise: Promise<unknown>) => {
      pending.push(Promise.resolve(promise).catch((e) => {
        console.error('[discord] background error:', (e as any)?.message || e);
      }));
    },
  };

  return { context, pending };
}

export function mountDiscord(app: Express): void {
  // HARUS dipasang sebelum express.json() global: signature Discord butuh raw body.
  app.post(
    '/api/discord-interaction',
    express.raw({ type: '*/*', limit: '2mb' }),
    async (req, res) => {
      try {
        const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        const { context } = makeContext(req, raw.length > 0 ? raw : undefined);
        const response = await discordInteraction(context as any);
        await sendFetchResponse(res, response);
      } catch (e: any) {
        console.error('[discord-interaction] error:', e);
        if (!res.headersSent) res.status(500).json({ error: 'internal error' });
      }
    },
  );

  app.post('/api/discord-signal', express.json({ limit: '1mb' }), async (req, res) => {
    try {
      const payload = req.body && Object.keys(req.body).length > 0 ? req.body : {};
      const { context } = makeContext(req, JSON.stringify(payload));
      const response = await discordSignal(context as any);
      await sendFetchResponse(res, response);
    } catch (e: any) {
      console.error('[discord-signal] error:', e);
      if (!res.headersSent) res.status(500).json({ error: 'internal error' });
    }
  });
}
