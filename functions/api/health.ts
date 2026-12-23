import { getDbCreds } from './_shared/db';

export const onRequestGet: PagesFunction = async (context) => {
  const env = (context as any)?.env || process.env;
  return Response.json({
    status: 'ok',
    message: 'WarEra Planner Backend Proxy is online!',
    database: {
      core: Boolean(getDbCreds(env, 'core')),
      bigdata: Boolean(getDbCreds(env, 'bigdata')),
    },
  });
};
