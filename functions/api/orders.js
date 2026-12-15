
import { buildPushPayload } from "@block65/webcrypto-web-push";

function createTrackingCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export async function onRequestPost({ request, env }) {
  try {
    const order = await request.json();

    if (
      !order.customer_name ||
      !order.fulfillment ||
      !Array.isArray(order.items) ||
      order.items.length === 0 ||
      !Number.isFinite(Number(order.total))
    ) {
      return Response.json(
        { error: "Datos del pedido incompletos" },
        { status: 400 }
      );
    }

    const customerPhone = String(order.customer_phone || "").replace(/\D/g, "");
    if (customerPhone.length < 8 || customerPhone.length > 15) {
      return Response.json({ error: "Ingresá un teléfono válido con código de área." }, { status: 400 });
    }

    const deliveryDate = String(order.delivery_date || "");
    const deliveryTime = String(order.delivery_time || "");
    const dateMatch = /^\d{4}-\d{2}-\d{2}$/.test(deliveryDate);
    const parsedDate = dateMatch ? new Date(deliveryDate + "T12:00:00Z") : null;
    if (!dateMatch || !parsedDate || parsedDate.toISOString().slice(0, 10) !== deliveryDate) {
      return Response.json({ error: "Elegí una fecha válida para el pedido." }, { status: 400 });
    }
    if (parsedDate.getUTCDay() === 0) {
      return Response.json({ error: "Los domingos no realizamos entregas ni retiros." }, { status: 400 });
    }
    const isSaturday = parsedDate.getUTCDay() === 6;
    const openingTime = isSaturday ? "10:00" : "09:00";
    const closingTime = isSaturday ? "18:00" : "20:00";
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(deliveryTime) || deliveryTime < openingTime || deliveryTime > closingTime) {
      return Response.json({ error: isSaturday
        ? "Los sábados el horario es de 10:00 a 18:00."
        : "El horario es de 09:00 a 20:00." }, { status: 400 });
    }
    const localParts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Argentina/San_Juan",
      year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }).formatToParts(new Date()).reduce((parts, part) => {
      parts[part.type] = part.value;
      return parts;
    }, {});
    const today = localParts.year + "-" + localParts.month + "-" + localParts.day;
    const currentTime = localParts.hour + ":" + localParts.minute;
    if (deliveryDate < today) {
      return Response.json({ error: "No podés elegir una fecha anterior a hoy." }, { status: 400 });
    }
    if (deliveryDate === today && deliveryTime <= currentTime) {
      return Response.json({ error: "Elegí un horario posterior a la hora actual." }, { status: 400 });
    }

    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      price INTEGER,
      image TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`).run();
    const currentProducts = await env.DB.prepare("SELECT name, price FROM products WHERE active = 1").all();
    const currentPrices = new Map(currentProducts.results.map(product => [product.name, product.price]));
    for (const item of order.items) {
      const name = String(item.name || "").trim();
      if (!currentPrices.has(name)) {
        return Response.json({ error: "Uno de los productos ya no está disponible. Actualizá la página y revisá tu pedido." }, { status: 400 });
      }
      item.price = currentPrices.get(name);
    }

    const itemCount = order.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
    const itemsSubtotal = order.items.reduce((sum, item) => {
      const price = Number(item.price);
      const quantity = Number(item.quantity);
      if (!Number.isFinite(price) || price < 0 || !Number.isInteger(quantity) || quantity < 1) {
        throw new Error("Los productos del pedido no son válidos.");
      }
      return sum + price * quantity;
    }, 0);
    const isDelivery = order.fulfillment === "Delivery";
    if (isDelivery && !String(order.address || "").trim()) {
      return Response.json({ error: "Indicá una dirección o compartí tu ubicación de Google Maps." }, { status: 400 });
    }
    const weekday = parsedDate.getUTCDay();
    const deliveryFee = isDelivery && (weekday === 5 || weekday === 6) ? 1500 : 0;
    const orderTotal = itemsSubtotal + deliveryFee;
    const paymentOption = order.payment_option === "deposit" && itemCount >= 3
      ? "deposit"
      : "full";
    const deposit = paymentOption === "deposit"
      ? Math.round(orderTotal * 0.40)
      : 0;

    const trackingCode = createTrackingCode();

    const result = await env.DB.prepare(`
      INSERT INTO orders (
        tracking_code,
        customer_name,
        customer_phone,
        fulfillment,
        address,
        delivery_date,
        delivery_time,
        notes,
        items_json,
        total,
        deposit,
        payment_method
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      trackingCode,
      order.customer_name,
      customerPhone,
      order.fulfillment,
      order.address || null,
      order.delivery_date || null,
      order.delivery_time || null,
      [order.notes || "", order.delivery_reference ? "Referencias de entrega: " + String(order.delivery_reference).trim().slice(0, 500) : ""].filter(Boolean).join("\n") || null,
      JSON.stringify(order.items),
      orderTotal,
      deposit,
      "transfer_" + paymentOption
    ).run();

    try {
      const subscriptions = await env.DB.prepare(`
        SELECT endpoint, subscription_json
        FROM push_subscriptions
      `).all();

      const vapid = {
        subject: env.VAPID_SUBJECT,
        publicKey: env.PUSH_PUBLIC_KEY,
        privateKey: env.VAPID_PRIVATE_KEY
      };

      await Promise.allSettled(
        subscriptions.results.map(async (row) => {
          const subscription = JSON.parse(row.subscription_json);

          const payload = await buildPushPayload(
            {
              data: {
                title: "¡Nuevo pedido!",
                body: "Entró un pedido a La casita de la dulzura."
              },
              options: { ttl: 60 }
            },
            subscription,
            vapid
          );

          const response = await fetch(
            subscription.endpoint,
            payload
          );

          if (response.status === 404 || response.status === 410) {
            await env.DB.prepare(`
              DELETE FROM push_subscriptions
              WHERE endpoint = ?
            `).bind(row.endpoint).run();
          }
        })
      );
    } catch (pushError) {
      // Un error de notificaciones no cancela el pedido.
    }

    return Response.json({
      success: true,
      order_id: result.meta.last_row_id,
      tracking_code: trackingCode
    });

  } catch (error) {
    return Response.json(
      { error: "No se pudo guardar el pedido" },
      { status: 500 }
    );
  }
}
