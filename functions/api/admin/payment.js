export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json();
    const orderId = Number(body.order_id);

    if (!Number.isInteger(orderId) || orderId <= 0) {
      return Response.json({ error: "Pedido inválido." }, { status: 400 });
    }

    const order = await env.DB.prepare("SELECT id,total,deposit FROM orders WHERE id=? AND status!='rejected' AND payment_status='reviewing' AND receipt_url IS NOT NULL").bind(orderId).first();
    if (!order) return Response.json({ error: "No se pudo verificar el pago. Comprobá que exista un comprobante pendiente." }, { status: 400 });
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS order_payments (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, amount INTEGER NOT NULL, payment_date TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'manual', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS order_activity_log (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, action TEXT NOT NULL, details TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    const localDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Argentina/San_Juan", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const received = Number(order.deposit) > 0 ? Number(order.deposit) : Number(order.total || 0);
    await env.DB.batch([
      env.DB.prepare("UPDATE orders SET payment_status='paid' WHERE id=? AND payment_status='reviewing'").bind(orderId),
      env.DB.prepare("INSERT INTO order_payments (order_id,amount,payment_date,source) VALUES (?,?,?,'receipt')").bind(orderId, received, localDate),
      env.DB.prepare("INSERT INTO order_activity_log (order_id,action,details,created_at) VALUES (?,?,?,?)").bind(orderId, "payment", "Comprobante verificado: $" + received + " · Fecha: " + localDate, new Date().toISOString())
    ]);
    return Response.json({ success: true });
  } catch (error) {
    return Response.json({ error: "No se pudo actualizar el pago." }, { status: 500 });
  }
}
