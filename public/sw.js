// Network only. Never cache invitation links, signed data, playback or API responses.
self.addEventListener('fetch',event=>{
  const req=event.request
  if(req.mode!=='navigate'||req.method!=='GET'||new URL(req.url).origin!==self.location.origin)return
  event.respondWith(fetch(req).catch(()=>new Response(`<!doctype html><html lang="ka"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Beatroom</title>
  <body style="background:#101013;color:white;font:18px system-ui;padding:12vh 8vw"><h1 style="color:#d2ff59">Beatroom</h1>
  <p>ინტერნეტთან კავშირი გაწყდა.</p><p lang="en">Reconnect to open your room.</p><a style="color:#d2ff59" href="">ხელახლა ცდა · Retry</a></body></html>`,
  {status:503,headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store'}})))
})
