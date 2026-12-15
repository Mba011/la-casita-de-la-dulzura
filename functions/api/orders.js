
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


