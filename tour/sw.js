// Padel Tour — works offline. It never talks to the scores server; everything here is sample data.
const CACHE='ar-tour-v2001';
const FILES=['/tour/','/tour/index.html','/tour/court.html','/tour/results.html','/tour/stats.html','/tour/rules.html','/tour/done.html','/tour/manifest.webmanifest','/icon.svg','/icon-180.png','/icon-192.png','/icon-512.png'];
self.addEventListener('install',e=>{self.skipWaiting();e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)))});
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x.startsWith('ar-tour-')&&x!==CACHE).map(x=>caches.delete(x)))).then(()=>self.clients.claim())));
// cache first, then refresh in the background
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(u.pathname.endsWith('.mp3')||e.request.method!=='GET'||u.origin!==location.origin||!(u.pathname.startsWith('/tour/')||FILES.includes(u.pathname)))return;
  e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(hit=>{const net=fetch(e.request).then(r=>{if(r.ok){const c=r.clone();caches.open(CACHE).then(x=>x.put(e.request,c))}return r}).catch(()=>hit);return hit||net}))});
