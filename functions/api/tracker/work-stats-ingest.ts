import { callApi2OrCommunity } from '../_shared/api2';
import { getSupabaseCreds, sbSelect, sbUpsert } from '../_shared/supabase';

export async function onRequest(context: any): Promise<Response> {
  const creds = getSupabaseCreds(context.env);
  if (!creds) {
    return new Response(JSON.stringify({ error: 'Database context tidak tersedia' }), { status: 500 });
  }

  // 1. Ambil daftar owner unik dari pabrik yang sudah terpetakan
  const allFactories = await sbSelect(creds, 'factories', 'select=owner_id,country_id&limit=5000').catch(() => []);
  const factories = (allFactories || []).filter((f: any) => f && f.country_id);
  if (!factories || factories.length === 0) {
    return new Response(
      JSON.stringify({ message: 'Belum ada pabrik terpetakan', ownersScanned: 0, processedCompanies: 0, insertedDailyStats: 0 }),
      { status: 200 }
    );
  }

  const uniqueOwners = Array.from(new Set(factories.map((o: any) => o.owner_id))).filter(Boolean);
  let processedCompanies = 0;
  let insertedDailyStats = 0;

  for (const ownerId of uniqueOwners) {
    try {
      const userStatsRes = await callApi2OrCommunity(
        'work.getStatsByUserId',
        { userId: ownerId },
        context.env
      );
      const userStats = userStatsRes?.result?.data ?? userStatsRes?.result ?? [];

      const isOwnerActive = userStats.some(
        (st: any) => (st.wage > 0 || st.selfWork > 0) && st.dailyDate >= '2026-10-01'
      );

      if (!isOwnerActive) continue;

      const userFactories = await sbSelect(creds, 'factories', `owner_id=eq.${ownerId}&select=factory_id`).catch(() => []);
      if (!userFactories) continue;

      for (const f of userFactories) {
        const compStatsRes = await callApi2OrCommunity(
          'work.getStatsByCompany',
          { companyId: f.factory_id, days: 31 },
          context.env
        );

        const statsList = compStatsRes?.result?.data ?? compStatsRes?.result ?? [];
        const rowsToInsert: any[] = [];

        for (const st of statsList) {
          if (st.dailyDate >= '2026-10-01') {
            rowsToInsert.push({
              company_id: f.factory_id,
              daily_date: st.dailyDate,
              total: st.total || 0,
              wage: st.wage || 0,
              employee_prod: st.employeeProd || 0,
              self_work: st.selfWork || 0,
              automated_engine: st.automatedEngine || 0,
            });
          }
        }

        if (rowsToInsert.length > 0) {
          await sbUpsert(creds, 'work_daily', rowsToInsert, 'company_id,daily_date');
          insertedDailyStats += rowsToInsert.length;
        }

        processedCompanies++;
        await new Promise((r) => setTimeout(r, 150));
      }
    } catch (e) {
      // lewati
    }
  }

  return new Response(
    JSON.stringify({
      message: 'Work stats ingest selesai',
      ownersScanned: uniqueOwners.length,
      processedCompanies,
      insertedDailyStats,
    }),
    { status: 200 }
  );
}

