// Service worker do Painel Yale Barbosa: recebe e mostra as notificações de lead novo.
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });

self.addEventListener('push', function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { title: 'Lead novo', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Lead novo', {
    body: d.body || 'Entrou um novo contato pelo formulário.',
    icon: 'icone-192.png',
    badge: 'icone-192.png',
    data: { url: d.url || './#funil' }
  }));
});

self.addEventListener('notificationclick', function (e) {
  e.notification.close();
  var alvo = new URL((e.notification.data && e.notification.data.url) || './#funil', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (lista) {
    for (var i = 0; i < lista.length; i++) {
      if ('focus' in lista[i]) { lista[i].navigate(alvo); return lista[i].focus(); }
    }
    return self.clients.openWindow(alvo);
  }));
});
