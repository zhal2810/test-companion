// Sementara: diagnosis QuickChart dari runtime Cloudflare.
export const onRequest: PagesFunction = async ({ request }) => {
  const url = new URL(request.url);
  const chart = url.searchParams.get('chart') || `{type:'bar',data:{labels:['A'],datasets:[{data:[1]}]}}`;
  const mark = url.searchParams.get('mark') || 'https://test-companion.pages.dev/assets/bg-card-8bit.png';
  const out: Record<string, unknown> = { chartLen: chart.length };

  try {
    const create = await fetch('https://quickchart.io/chart/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: '4', width: 1000, height: 563, devicePixelRatio: 1, chart }),
    });
    const json: any = await create.json();
    out.create = { status: create.status, url: json?.url };
    if (json?.url) {
      const render = await fetch(json.url);
      const rb = await render.arrayBuffer();
      out.render = { status: render.status, size: rb.byteLength };
      const wmUrl = `https://quickchart.io/watermark?mainImageUrl=${encodeURIComponent(json.url)}&markImageUrl=${encodeURIComponent(mark)}&positionX=54&positionY=138&markWidth=267&markHeight=267`;
      const wm = await fetch(wmUrl);
      const wb = await wm.arrayBuffer();
      out.watermark = { status: wm.status, size: wb.byteLength, urlLen: wmUrl.length };
    }
  } catch (e) {
    out.error = String(e);
  }

  return new Response(JSON.stringify(out, null, 2), { headers: { 'Content-Type': 'application/json' } });
};
