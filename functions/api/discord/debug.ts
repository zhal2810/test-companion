// Sementara: diagnosis QuickChart dari runtime Cloudflare.
export const onRequest: PagesFunction = async () => {
  const shortChart = `{type:'bar',data:{labels:['A'],datasets:[{data:[1]}]}}`;
  const longChart = `{type:'bubble',data:{datasets:[{data:[{x:500,y:70,r:0}],datalabels:{align:"center",anchor:'center',color:"#f8fafc",font:{size:36,family:'Arial',weight:"bold"},formatter:()=>"ZXZ"}},{data:[{x:500,y:110,r:0}],datalabels:{align:"center",anchor:'center',color:"#cbd5e1",font:{size:22,family:'Arial',weight:"normal"},formatter:()=>"🪖 LEVEL 33 · 2★ Marshal"}},{data:[{x:350,y:230,r:0}],datalabels:{align:"center",anchor:'center',color:"#94a3b8",font:{size:16,family:'Arial',weight:"normal"},formatter:()=>"DAMAGE"}},{data:[{x:350,y:265,r:0}],datalabels:{align:"center",anchor:'center',color:"#f8fafc",font:{size:28,family:'Arial',weight:"bold"},formatter:()=>"85.420.896"}}]},options:{plugins:{backgroundImageUrl:"https://test-companion.pages.dev/assets/bg-card-8bit.png",legend:{display:false},datalabels:{display:true}},scales:{xAxes:[{ticks:{min:0,max:1000},display:false}],yAxes:[{ticks:{min:0,max:563,reverse:true},display:false}]}}}`;

  const out: Record<string, unknown> = {};
  const test = async (name: string, url: string) => {
    try {
      const res = await fetch(url, { headers: { Accept: 'image/png' } });
      const buf = await res.arrayBuffer();
      out[name] = { urlLen: url.length, status: res.status, type: res.headers.get('content-type'), size: buf.byteLength };
    } catch (e) {
      out[name] = { urlLen: url.length, error: String(e) };
    }
  };

  await test('short', `https://quickchart.io/chart?c=${encodeURIComponent(shortChart)}&w=1000&h=563`);
  await test('long', `https://quickchart.io/chart?c=${encodeURIComponent(longChart)}&w=1000&h=563&devicePixelRatio=1`);
  await test('watermarkShort', `https://quickchart.io/watermark?mainImageUrl=${encodeURIComponent(`https://quickchart.io/chart?c=${encodeURIComponent(shortChart)}&w=1000&h=563`)}&markImageUrl=${encodeURIComponent('https://test-companion.pages.dev/assets/bg-card-8bit.png')}&positionX=54&positionY=138&markWidth=267&markHeight=267`);

  try {
    const res = await fetch('https://quickchart.io/chart/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: '4', width: 1000, height: 563, devicePixelRatio: 1, chart: longChart }),
    });
    const json: any = await res.json();
    out.create = { status: res.status, url: json?.url };
    if (json?.url) await test('created', json.url);
  } catch (e) {
    out.create = { error: String(e) };
  }

  return new Response(JSON.stringify(out, null, 2), { headers: { 'Content-Type': 'application/json' } });
};
