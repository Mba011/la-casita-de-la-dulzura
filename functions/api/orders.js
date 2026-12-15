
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

    const itemCount = order.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
    const paymentOption = order.payment_option === "deposit" && itemCount >= 3
      ? "deposit"
      : "full";
    const deposit = paymentOption === "deposit"
      ? Math.round(Number(order.total) * 0.40)
      : 0;

    const trackingCode = createTrackingCode();

    const result = await env.DB.prepare(`
      INSERT INTO orders (
        tracking_code,
        customer_name,
        fulfillment,
        address,
        delivery_date,
        delivery_time,
        notes,
        items_json,
        total,
        deposit,
        payment_method
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      trackingCode,
      order.customer_name,
      order.fulfillment,
      order.address || null,
      order.delivery_date || null,
      order.delivery_time || null,
      order.notes || null,
      JSON.stringify(order.items),
      Number(order.total),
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
