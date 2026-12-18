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

async function ensureTables(DB) {
  await DB.prepare(`CREATE TABLE IF NOT EXISTS product_losses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_name TEXT NOT NULL,
    quantity REAL NOT NULL,
    unit_cost INTEGER NOT NULL,
    reason TEXT NOT NULL,
    loss_date TEXT NOT NULL,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`).run();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS supplier_prices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    store_name TEXT NOT NULL,
    product_name TEXT NOT NULL,
    price INTEGER NOT NULL,
    price_date TEXT NOT NULL,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`).run();
}

export async function onRequestGet({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida." }, { status: 401 });
  try {
    await ensureTables(env.DB);
    const [losses, prices] = await Promise.all([
      env.DB.prepare("SELECT id,product_name,quantity,unit_cost,reason,loss_date,notes,created_at FROM product_losses ORDER BY loss_date DESC,id DESC LIMIT 500").all(),
      env.DB.prepare("SELECT id,store_name,product_name,price,price_date,notes,created_at FROM supplier_prices ORDER BY price_date DESC,id DESC LIMIT 1000").all()
    ]);
    return Response.json({ success: true, losses: losses.results || [], prices: prices.results || [] });
  } catch {
    return Response.json({ error: "No se pudieron cargar las pérdidas y los precios." }, { status: 500 });
  }
}

export async function onRequestPost({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida." }, { status: 401 });
  try {
    await ensureTables(env.DB);
    const body = await request.json();
    const type = String(body.type || "");
    const date = String(body.date || "");
    if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(date) || !Number.isFinite(Date.parse(date + "T12:00:00Z"))) {
      return Response.json({ error: "La fecha no es válida." }, { status: 400 });
    }
    if (type === "loss") {
      const product = String(body.product_name || "").trim().slice(0, 120);
      const quantity = Number(body.quantity);
      const unitCost = Number(body.unit_cost);
      const reason = String(body.reason || "").trim().slice(0, 80);
      const notes = String(body.notes || "").trim().slice(0, 400);
      if (!product || !Number.isFinite(quantity) || quantity <= 0 || quantity > 100000 ||
          !Number.isSafeInteger(unitCost) || unitCost <= 0 || unitCost > 100000000 || !reason) {
        return Response.json({ error: "Completá producto, cantidad, costo por unidad y motivo." }, { status: 400 });
      }
      await env.DB.prepare("INSERT INTO product_losses (product_name,quantity,unit_cost,reason,loss_date,notes) VALUES (?,?,?,?,?,?)")
        .bind(product, quantity, unitCost, reason, date, notes || null).run();
      return Response.json({ success: true });
    }
    if (type === "price") {
      const store = String(body.store_name || "").trim().slice(0, 120);
      const product = String(body.product_name || "").trim().slice(0, 120);
      const price = Number(body.price);
      const notes = String(body.notes || "").trim().slice(0, 400);
      if (!store || !product || !Number.isSafeInteger(price) || price <= 0 || price > 100000000) {
        return Response.json({ error: "Completá el local, producto y un precio válido." }, { status: 400 });
      }
      await env.DB.prepare("INSERT INTO supplier_prices (store_name,product_name,price,price_date,notes) VALUES (?,?,?,?,?)")
        .bind(store, product, price, date, notes || null).run();
      return Response.json({ success: true });
    }
    return Response.json({ error: "Tipo de registro inválido." }, { status: 400 });
  } catch {
    return Response.json({ error: "No se pudo guardar el registro." }, { status: 500 });
  }
}

export async function onRequestDelete({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida." }, { status: 401 });
  try {
    await ensureTables(env.DB);
    const body = await request.json();
    const id = Number(body.id);
    const type = String(body.type || "");
    if (!Number.isInteger(id) || id <= 0) return Response.json({ error: "Registro inválido." }, { status: 400 });
    const table = type === "loss" ? "product_losses" : type === "price" ? "supplier_prices" : "";
    if (!table) return Response.json({ error: "Tipo de registro inválido." }, { status: 400 });
    const result = await env.DB.prepare("DELETE FROM " + table + " WHERE id=?").bind(id).run();
    if (!result.meta.changes) return Response.json({ error: "No encontramos ese registro." }, { status: 404 });
    return Response.json({ success: true });
  } catch {
    return Response.json({ error: "No se pudo eliminar el registro." }, { status: 500 });
  }
}
