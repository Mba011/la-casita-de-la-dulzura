export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json();
    const orderId = Number(body.order_id);
    const phone = String(body.phone || "").replace(/\\D/g, "");

    if (!Number.isSafeInteger(orderId) || orderId < 1 || phone.length < 8 || phone.length > 15) {
      return Response.json({ error: "No encontramos un pedido con esos datos." }, { status: 404 });
    }

    const order = await env.DB.prepare(`
      SELECT tracking_code
      FROM orders
      WHERE id = ? AND customer_phone = ?
      LIMIT 1
    `).bind(orderId, phone).first();

    if (!order) {
      return Response.json({ error: "No encontramos un pedido con esos datos." }, { status: 404 });
    }

    return Response.json({ success: true, tracking_code: order.tracking_code });
  } catch (error) {
    return Response.json({ error: "No se pudo consultar el pedido. Probá nuevamente." }, { status: 500 });
  }
}
