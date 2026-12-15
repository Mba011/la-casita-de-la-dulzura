export async function onRequestGet({ request, env }) {
  try {
    const url = new URL(request.url);
    const code = (url.searchParams.get("code") || "").trim();

    // Los códigos generados tienen 22 caracteres base64url.
    if (!/^[A-Za-z0-9_-]{22}$/.test(code)) {
      return Response.json(
        { error: "Código de seguimiento inválido" },
        { status: 400 }
      );
    }

    const result = await env.DB.prepare(`
      SELECT orders.tracking_code, orders.status, orders.payment_method,
             orders.payment_status, orders.total, orders.deposit, orders.created_at,\n             orders.fulfillment, orders.coupon_code, orders.discount,
             EXISTS (
               SELECT 1 FROM reviews WHERE reviews.order_id = orders.id
             ) AS has_review
      FROM orders
      WHERE orders.tracking_code = ?
      LIMIT 1
    `).bind(code).first();

    if (!result) {
      return Response.json(
        { error: "No encontramos un pedido con ese código" },
        { status: 404 }
      );
    }

    return Response.json({
      success: true,
      order: {
        tracking_code: result.tracking_code,
        status: result.status,
        payment_method: result.payment_method,
        payment_status: result.payment_status,
        total: result.total,
        deposit: result.deposit,
        created_at: result.created_at,
        has_review: Boolean(result.has_review)
      }
    });
  } catch (error) {
    return Response.json(
      { error: "No se pudo consultar el pedido" },
      { status: 500 }
    );
  }
}
