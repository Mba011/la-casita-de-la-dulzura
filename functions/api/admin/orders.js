async function ensureOrderHistoryTable(DB) {
  await DB.prepare(`CREATE TABLE IF NOT EXISTS order_activity_log (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, action TEXT NOT NULL, details TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`).run();
  await DB.prepare(`
    CREATE TABLE IF NOT EXISTS order_status_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL,
      from_status TEXT,
      to_status TEXT NOT NULL,
      changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `).run();
}

export async function onRequestGet({ env }) {
  try {
    await ensureOrderHistoryTable(env.DB);
    const result = await env.DB.prepare(`
      SELECT * FROM orders
      ORDER BY created_at DESC
    `).all();
    const history = await env.DB.prepare(`
      SELECT order_id, from_status, to_status, changed_at
      FROM order_status_history
      ORDER BY changed_at ASC, id ASC
    `).all();
    const activity = await env.DB.prepare(`SELECT order_id, action, details, created_at FROM order_activity_log ORDER BY created_at ASC, id ASC`).all();
    const activityByOrder = new Map();
    for (const entry of activity.results || []) {
      const key = String(entry.order_id);
      if (!activityByOrder.has(key)) activityByOrder.set(key, []);
      activityByOrder.get(key).push(entry);
    }
    const byOrder = new Map();
    for (const entry of history.results || []) {
      const key = String(entry.order_id);
      if (!byOrder.has(key)) byOrder.set(key, []);
      byOrder.get(key).push(entry);
    }
    return Response.json({
      success: true,
      orders: (result.results || []).map(order => ({
        ...order,
        status_history: byOrder.get(String(order.id)) || [],
        activity_history: activityByOrder.get(String(order.id)) || []
      }))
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

    await ensureOrderHistoryTable(env.DB);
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

    await env.DB.batch([
      env.DB.prepare("UPDATE orders SET status=? WHERE id=?").bind(status, id),
      env.DB.prepare("INSERT INTO order_status_history (order_id,from_status,to_status,changed_at) VALUES (?,?,?,?)")
        .bind(id, current, status, new Date().toISOString()),
      env.DB.prepare("INSERT INTO order_activity_log (order_id,action,details,created_at) VALUES (?,?,?,?)")
        .bind(id, "status", "Estado: " + current + " → " + status, new Date().toISOString())
    ]);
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

    await ensureOrderHistoryTable(env.DB);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM reviews WHERE order_id = ?").bind(orderId),
      env.DB.prepare("DELETE FROM order_status_history WHERE order_id = ?").bind(orderId),
      env.DB.prepare("DELETE FROM order_activity_log WHERE order_id = ?").bind(orderId),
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
