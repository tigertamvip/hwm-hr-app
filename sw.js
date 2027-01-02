// Network only for documents, API requests, personnel data and credentials.
const ASSETS='hwm-hr-assets-74q';
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(k=>k.startsWith('hwm-hr-')&&k!==ASSETS).map(k=>caches.delete(k)));
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const req=event.request,url=new URL(req.url);
  if(req.method!=='GET'||url.origin!==location.origin||req.headers.has('Authorization')||
    !/^\/(?:bg-(?:login|guide)\.(?:jpg|webp)|icon-(?:192|512)\.png|(?:wp|page)-header-bg\.jpg|stheiti-subset\.woff2)$/.test(url.pathname))return;
  event.respondWith((async()=>{
    const cache=await caches.open(ASSETS);
    try{const res=await fetch(req);if(res.ok)await cache.put(req,res.clone());return res;}
    catch(e){return await cache.match(req)||Response.error();}
  })());
});
