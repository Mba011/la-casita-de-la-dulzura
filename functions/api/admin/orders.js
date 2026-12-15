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

    const allowed = ["accepted", "rejected", "delivered"];

    if (!Number.isInteger(Number(order_id)) || !allowed.includes(status)) {
      return Response.json(
        { error: "Datos incorrectos" },
        { status: 400 }
      );
    }

    const result = status === "delivered"
      ? await env.DB.prepare(`
          UPDATE orders SET status = ?
          WHERE id = ? AND status = 'accepted'
        `).bind(status, Number(order_id)).run()
      : await env.DB.prepare(`
          UPDATE orders SET status = ?
          WHERE id = ? AND status = 'pending'
        `).bind(status, Number(order_id)).run();

    if (result.meta.changes === 0) {
      return Response.json(
        { error: "Pedido no encontrado o no se puede cambiar desde su estado actual" },
        { status: 404 }
      );
    }

    return Response.json({ success: true });
  } catch (error) {
    return Response.json(
      { error: "No se pudo actualizar el pedido" },
      { status: 500 }
    );
  }
}
