function fromBase64Url(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - value.length % 4) % 4);
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}
async function isAdmin(request, env) {
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(/(?:^|;\s*)admin_session=([^;]+)/);
  if (!match || !env.SESSION_SECRET) return false;
  try {
    const parts = match[1].split(".");
    if (parts.length !== 2) return false;
    const [payload, signature] = parts;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    if (!await crypto.subtle.verify("HMAC", key, fromBase64Url(signature), new TextEncoder().encode(payload))) return false;
    const data = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
    return Number.isFinite(data.exp) && data.exp > Date.now() / 1000;
  } catch { return false; }
}
async function ensurePaymentsTable(DB) {
  await DB.prepare("CREATE TABLE IF NOT EXISTS order_payments (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, amount INTEGER NOT NULL, payment_date TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'manual', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
}
export async function onRequestGet({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida." }, { status: 401 });
  try {
    await ensurePaymentsTable(env.DB);
    const result = await env.DB.prepare("SELECT id,order_id,amount,payment_date,source,created_at FROM order_payments ORDER BY payment_date DESC,id DESC LIMIT 1000").all();
    return Response.json({ success: true, payments: result.results || [] });
  } catch { return Response.json({ error: "No se pudieron cargar los cobros." }, { status: 500 }); }
}
export async function onRequestPost({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida." }, { status: 401 });
  try {
    await ensurePaymentsTable(env.DB);
    const body = await request.json();
    const orderId = Number(body.order_id);
    const amount = Number(body.amount);
    const date = String(body.payment_date || "");
    if (!Number.isInteger(orderId) || orderId <= 0 || !Number.isInteger(amount) || amount <= 0 || amount > 100000000 || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return Response.json({ error: "Revisá el importe y la fecha del cobro." }, { status: 400 });
    }
    const order = await env.DB.prepare("SELECT id,total,deposit,payment_status FROM orders WHERE id=?").bind(orderId).first();
    if (!order) return Response.json({ error: "No encontramos ese pedido." }, { status: 404 });
    const rows = await env.DB.prepare("SELECT COALESCE(SUM(amount),0) AS total FROM order_payments WHERE order_id=?").bind(orderId).first();
    const entries = await env.DB.prepare("SELECT amount,source FROM order_payments WHERE order_id=?").bind(orderId).all();
    const paymentRows = entries.results || [];
    const logged = paymentRows.reduce((sum,item)=>sum+Number(item.amount||0),0);
    const hasReceipt = paymentRows.some(item=>item.source==="receipt");
    const previous = order.payment_status==="paid" && Number(order.deposit)>0 && !hasReceipt
      ? Number(order.deposit)+logged
      : (paymentRows.length ? logged : (order.payment_status==="paid" ? Number(order.total) : 0));
    const remaining = Math.max(0, Number(order.total || 0) - previous);
    if (remaining <= 0) return Response.json({ error: "Este pedido ya está completamente cobrado." }, { status: 400 });
    if (amount > remaining) return Response.json({ error: "El importe supera el saldo pendiente de " + remaining + "." }, { status: 400 });
    const nextTotal = previous + amount;
    const statements = [
      env.DB.prepare("INSERT INTO order_payments (order_id,amount,payment_date,source) VALUES (?,?,?,'manual')").bind(orderId, amount, date)
    ];
    if (nextTotal >= Number(order.total || 0)) statements.push(env.DB.prepare("UPDATE orders SET payment_status='paid' WHERE id=?").bind(orderId));
    await env.DB.prepare("CREATE TABLE IF NOT EXISTS order_activity_log (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, action TEXT NOT NULL, details TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    statements.push(env.DB.prepare("INSERT INTO order_activity_log (order_id,action,details,created_at) VALUES (?,?,?,?)").bind(orderId, "payment", "Cobro manual registrado: $" + amount + " · Fecha: " + date, new Date().toISOString()));
    await env.DB.batch(statements);
    return Response.json({ success: true, remaining: Math.max(0, Number(order.total || 0) - nextTotal) });
  } catch { return Response.json({ error: "No se pudo registrar el cobro." }, { status: 500 }); }
}
