export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json();
    const orderId = Number(body.order_id);

    if (!Number.isInteger(orderId) || orderId <= 0) {
      return Response.json({ error: "Pedido inválido." }, { status: 400 });
    }

    const result = await env.DB.prepare(`
      UPDATE orders
      SET payment_status = 'paid'
      WHERE id = ? AND status = 'accepted'
        AND payment_status = 'reviewing'
        AND receipt_url IS NOT NULL
    `).bind(orderId).run();

    if (result.meta.changes === 0) {
      return Response.json({ error: "No se pudo verificar el pago. Comprobá que exista un comprobante pendiente." }, { status: 400 });
    }

    return Response.json({ success: true });
  } catch (error) {
    return Response.json({ error: "No se pudo actualizar el pago." }, { status: 500 });
  }
}
