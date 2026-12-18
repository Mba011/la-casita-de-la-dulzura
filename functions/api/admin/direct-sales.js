async function ensureDirectSalesTable(DB) {
  await DB.prepare(`CREATE TABLE IF NOT EXISTS direct_sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    description TEXT NOT NULL,
    amount INTEGER NOT NULL,
    payment_method TEXT NOT NULL DEFAULT 'Efectivo',
    sale_date TEXT NOT NULL,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`).run();
}

export async function onRequestGet({ env }) {
  try {
    await ensureDirectSalesTable(env.DB);
    const result = await env.DB.prepare("SELECT id,description,amount,payment_method,sale_date,notes,created_at FROM direct_sales ORDER BY sale_date DESC,id DESC LIMIT 300").all();
    return Response.json({ success: true, sales: result.results || [] });
  } catch {
    return Response.json({ error: "No se pudieron cargar las ventas presenciales." }, { status: 500 });
  }
}

export async function onRequestPost({ request, env }) {
  try {
    await ensureDirectSalesTable(env.DB);
    const body = await request.json();
    const description = String(body.description || "").trim().slice(0, 300);
    const amount = Number(body.amount);
    const paymentMethod = ["Efectivo", "Transferencia", "Otro"].includes(body.payment_method) ? body.payment_method : "Efectivo";
    const saleDate = String(body.sale_date || "");
    const notes = String(body.notes || "").trim().slice(0, 500);
    if (!description || !Number.isSafeInteger(amount) || amount <= 0 || amount > 100000000 ||
        !/^\\d{4}-\\d{2}-\\d{2}$/.test(saleDate) ||
        !Number.isFinite(Date.parse(saleDate + "T12:00:00Z"))) {
      return Response.json({ error: "Completá el detalle, un importe válido y la fecha." }, { status: 400 });
    }
    await env.DB.prepare("INSERT INTO direct_sales (description,amount,payment_method,sale_date,notes) VALUES (?,?,?,?,?)")
      .bind(description, amount, paymentMethod, saleDate, notes || null).run();
    return Response.json({ success: true });
  } catch {
    return Response.json({ error: "No se pudo registrar la venta presencial." }, { status: 500 });
  }
}

export async function onRequestDelete({ request, env }) {
  try {
    await ensureDirectSalesTable(env.DB);
    const body = await request.json();
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "Venta inválida." }, { status: 400 });
    const result = await env.DB.prepare("DELETE FROM direct_sales WHERE id=?").bind(id).run();
    if (!result.meta.changes) return Response.json({ error: "No encontramos esa venta." }, { status: 404 });
    return Response.json({ success: true });
  } catch {
    return Response.json({ error: "No se pudo eliminar la venta." }, { status: 500 });
  }
}
