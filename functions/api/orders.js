
import { buildPushPayload } from "@block65/webcrypto-web-push";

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

    const result = await env.DB.prepare(`
      INSERT INTO orders (
        customer_name,
        fulfillment,
        address,
        delivery_date,
        delivery_time,
        notes,
        items_json,
        total,
        deposit
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      order.customer_name,
      order.fulfillment,
      order.address || null,
      order.delivery_date || null,
      order.delivery_time || null,
      order.notes || null,
      JSON.stringify(order.items),
      Number(order.total),
      Number(order.deposit || 0)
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
      order_id: result.meta.last_row_id
    });

  } catch (error) {
    return Response.json(
      { error: "No se pudo guardar el pedido" },
      { status: 500 }
    );
  }
}
