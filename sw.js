const CACHE='arpadel-shell-store2';
const ASSETS=['/','/welcome-phone2.jpg','/index.html','/player.html','/print.html','/get.html','/manifest.json','/player-manifest.json','/icon.svg','/opening.jpg','/icon-180.png','/icon-192.png','/icon-512.png','/icon-maskable-512.png'];
self.addEventListener('install',event=>{self.skipWaiting();event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)))});
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(key=>key.startsWith('arpadel-shell')&&key!==CACHE).map(key=>caches.delete(key)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{const url=new URL(event.request.url);if(event.request.method!=='GET'||url.origin!==location.origin||url.pathname.startsWith('/api/')||url.pathname.endsWith('.mp3'))return;event.respondWith(fetch(event.request).then(response=>{if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(event.request,copy))}return response}).catch(()=>caches.match(event.request).then(response=>response||caches.match('/index.html'))))});
// Match-day alerts: show the notification, and open the player app when it's tapped
self.addEventListener('push',event=>{let d={};try{d=event.data?event.data.json():{}}catch(e){d={body:event.data?event.data.text():''}}
  event.waitUntil(self.registration.showNotification(d.title||'Padel',{body:d.body||'Open the player app.',icon:'/icon-192.png',badge:'/icon-192.png',tag:d.tag||'arpadel',data:{url:d.url||'/player.html'}}))});
self.addEventListener('notificationclick',event=>{event.notification.close();const url=(event.notification.data&&event.notification.data.url)||'/player.html';
  event.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(list=>{for(const c of list){if(c.url.includes('/player')&&'focus' in c){c.navigate(url).catch(()=>{});return c.focus()}}return self.clients.openWindow(url)}))});
