/* Recebe os avisos da fila com o site fechado.
   De propósito NÃO guarda página nenhuma: sem "fetch" e sem cache, o app instalado sempre abre a versão que está no ar. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let n = {};
  try { n = e.data.json().notification || {}; } catch (err) { /* sem texto: usa o padrão */ }
  const { title, navigate, ...opcoes } = n;
  // o iPhone cancela os avisos de quem recebe e não mostra: sempre mostra alguma coisa
  e.waitUntil(self.registration.showNotification(title || 'A fila andou', {
    body: 'Toque para ver a sua vez.', lang: 'pt-BR', icon: '/img/app-192.png', badge: '/img/aviso-selo.png', tag: 'fila', renotify: true, ...opcoes, data: { url: navigate }
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil((async () => {
    const abertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const area = abertas.find(c => new URL(c.url).pathname.startsWith('/cliente'));
    if (area) return area.focus();
    return self.clients.openWindow('/cliente');
  })());
});
