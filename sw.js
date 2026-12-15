self.addEventListener("push", event => {
  let data = {};

  try {
    data = event.data.json();
  } catch {
    data = { title: "¡Nuevo pedido!", body: "Entró un pedido a La casita de la dulzura." };
  }

  const title = data.title || "¡Nuevo pedido!";

  const options = {
    body: data.body || "Tenés un nuevo pedido en la tienda.",
    icon: "/logo_la_casita_circular_transparente.png",
    badge: "/logo_la_casita_circular_transparente.png",
    data: {
      url: "/admin/"
    }
  };

  event.waitUntil(
    self.registration.showNotification(title, options)
  );
});

self.addEventListener("notificationclick", event => {
  event.notification.close();

  event.waitUntil(
    clients.openWindow(event.notification.data.url || "/admin/")
  );
});
