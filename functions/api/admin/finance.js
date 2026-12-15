function fromBase64Url(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - value.length % 4) % 4);
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

async function isAdmin(request, env) {
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(/(?:^|;\\s*)admin_session=([^;]+)/);
  if (!match || !env.SESSION_SECRET) return false;
  try {
    const parts = match[1].split(".");
    if (parts.length !== 2) return false;
    const [payload, signature] = parts;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const valid = await crypto.subtle.verify("HMAC", key, fromBase64Url(signature), new TextEncoder().encode(payload));
    if (!valid) return false;
    const data = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
    return Number.isFinite(data.exp) && data.exp > Date.now() / 1000;
  } catch { return false; }
}

async function ensureExpensesTable(DB) {
  await DB.prepare(`CREATE TABLE IF NOT EXISTS business_expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    description TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'Otros',
    amount INTEGER NOT NULL,
    expense_date TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`).run();
}

export async function onRequestGet({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida." }, { status: 401 });
  try {
    await ensureExpensesTable(env.DB);
    const result = await env.DB.prepare("SELECT id,description,category,amount,expense_date,created_at FROM business_expenses ORDER BY expense_date DESC,id DESC LIMIT 500").all();
    return Response.json({ success: true, expenses: result.results || [] });
  } catch {
    return Response.json({ error: "No se pudieron cargar los gastos." }, { status: 500 });
  }
}

export async function onRequestPost({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida." }, { status: 401 });
  try {
    await ensureExpensesTable(env.DB);
    const body = await request.json();
    const description = String(body.description || "").trim().slice(0,120);
    const category = String(body.category || "Otros").trim().slice(0,40);
    const amount = Number(body.amount);
    const expenseDate = String(body.expense_date || "");
    if (!description || !Number.isInteger(amount) || amount <= 0 || amount > 100000000 ||
        !/^\\d{4}-\\d{2}-\\d{2}$/.test(expenseDate)) {
      return Response.json({ error: "Completá el concepto, un importe válido y la fecha." }, { status: 400 });
    }
    await env.DB.prepare("INSERT INTO business_expenses (description,category,amount,expense_date) VALUES (?,?,?,?)")
      .bind(description, category || "Otros", amount, expenseDate).run();
    return Response.json({ success: true });
  } catch {
    return Response.json({ error: "No se pudo guardar el gasto." }, { status: 500 });
  }
}

export async function onRequestDelete({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida." }, { status: 401 });
  try {
    await ensureExpensesTable(env.DB);
    const body = await request.json();
    const id = Number(body.id);
    if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "Gasto inválido." }, { status: 400 });
    const result = await env.DB.prepare("DELETE FROM business_expenses WHERE id=?").bind(id).run();
    if (!result.meta.changes) return Response.json({ error: "No encontramos ese gasto." }, { status: 404 });
    return Response.json({ success: true });
  } catch {
    return Response.json({ error: "No se pudo eliminar el gasto." }, { status: 500 });
  }
}
