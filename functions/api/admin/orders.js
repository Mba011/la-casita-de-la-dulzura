export async function onRequestGet({ env }) {
  try {
    const result = await env.DB.prepare(`
      SELECT * FROM orders
      ORDER BY created_at DESC
    `).all();

    return Response.json({
      success: true,
      orders: result.results
    });
  } catch (error) {
    return Response.json(
      { error: "No se pudieron cargar los pedidos" },
      { status: 500 }
    );
  }
}

export async function onRequestPatch({ request, env }) {
  try {
    const { order_id, status } = await request.json();
    const id = Number(order_id);
    if (!Number.isInteger(id) || id <= 0) {
      return Response.json({ error: "Número de pedido inválido." }, { status: 400 });
    }

    const order = await env.DB.prepare("SELECT id,status,fulfillment FROM orders WHERE id=?").bind(id).first();
    if (!order) return Response.json({ error: "Pedido no encontrado." }, { status: 404 });

    const current = order.status || "pending";
    const isDelivery = String(order.fulfillment || "").toLowerCase() === "delivery";
    const nextAllowed = {
      pending: ["accepted", "rejected"],
      accepted: ["preparing"],
      preparing: [isDelivery ? "out_for_delivery" : "ready_for_pickup"],
      out_for_delivery: ["delivered"],
      ready_for_pickup: ["delivered"]
    };
    if (!(nextAllowed[current] || []).includes(status)) {
      return Response.json({ error: "No se puede pasar el pedido de ese estado al solicitado." }, { status: 400 });
    }

    await env.DB.prepare("UPDATE orders SET status=? WHERE id=?").bind(status, id).run();
    return Response.json({ success: true, status });
  } catch {
    return Response.json({ error: "No se pudo actualizar el pedido." }, { status: 500 });
  }
}


export async function onRequestDelete({ request, env }) {
  try {
    const body = await request.json();
    const orderId = Number(body.order_id);

    if (!Number.isInteger(orderId) || orderId <= 0) {
      return Response.json({ error: "Número de pedido inválido" }, { status: 400 });
    }

    const existing = await env.DB.prepare(
      "SELECT id FROM orders WHERE id = ?"
    ).bind(orderId).first();

    if (!existing) {
      return Response.json({ error: "No encontramos ese pedido" }, { status: 404 });
    }

    await env.DB.batch([
      env.DB.prepare("DELETE FROM reviews WHERE order_id = ?").bind(orderId),
      env.DB.prepare("DELETE FROM orders WHERE id = ?").bind(orderId)
    ]);

    return Response.json({ success: true, deleted_order_id: orderId });
  } catch (error) {
    return Response.json(
      { error: "No se pudo eliminar el pedido" },
      { status: 500 }
    );
  }
}
