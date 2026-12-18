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
    const valid = await crypto.subtle.verify("HMAC", key, fromBase64Url(signature), new TextEncoder().encode(payload));
    if (!valid) return false;
    const data = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
    return Number.isFinite(data.exp) && data.exp > Date.now() / 1000;
  } catch { return false; }
}

async function ensureProductsTable(DB) {
  await DB.prepare(`CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    price INTEGER,
    image TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`).run();
  await DB.prepare(`CREATE TABLE IF NOT EXISTS product_cost_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    product_name TEXT NOT NULL,
    cost INTEGER,
    recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`).run();
  await DB.prepare(`INSERT INTO product_cost_history (product_id,product_name,cost)
    SELECT p.id,p.name,p.cost FROM products p
    WHERE p.cost IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM product_cost_history h WHERE h.product_id=p.id
    )`).run();
  const columns = await DB.prepare("PRAGMA table_info(products)").all();
  if (!(columns.results || []).some(column => column.name === "cost")) {
    await DB.prepare("ALTER TABLE products ADD COLUMN cost INTEGER").run();
  }
  const count = await DB.prepare("SELECT COUNT(*) AS total FROM products").first();
  if (!count || Number(count.total) === 0) {
    const defaults = [
      ["Pan Dulce",4500,"Pan-Dulce.jpg"],["Bizcochuelo por porción",1000,"Bizcochuelo-Porcion.jpg"],
      ["Bizcochuelo entero",8500,"Bizcochuelo-Completo.jpg"],["Budín de mandarina",2500,"Budin-mandarina.jpg"],
      ["Budín de chocolate",1500,"Budin-Chocolate.jpg"],["Budín marmolado",2500,"Budin-Marmolado.jpg"],
      ["Budín de vainilla con chips de chocolate",2500,"Budin-de-vainilla-con-chips-de-chocolate.jpg"],
      ["Ensalada de frutas",2500,"Ensalda-Frutas.jpg"],["Chocotorta",4000,"Chocotorta.jpg"],["Chocooreo",4000,"Chocooreo.jpg"]
    ];
    for (let i=0;i<defaults.length;i++) await DB.prepare("INSERT OR IGNORE INTO products (name,price,image,sort_order) VALUES (?,?,?,?)").bind(...defaults[i],i).run();
  }
}

function validProduct(body) {
  const name = String(body.name || "").trim();
  const description = String(body.description || "").trim();
  const image = String(body.image || "").trim();
  const price = body.price === "" || body.price === null ? null : Number(body.price);
  const cost = body.cost === "" || body.cost === null || body.cost === undefined ? null : Number(body.cost);
  if (!name || name.length > 100 || description.length > 500 || image.length > 1000) return null;
  if (price !== null && (!Number.isInteger(price) || price < 0 || price > 100000000)) return null;
  if (cost !== null && (!Number.isInteger(cost) || cost < 0 || cost > 100000000)) return null;
  if (image && !(image.startsWith("/") || /^https:\/\//i.test(image)) && !/^[a-zA-Z0-9._-]+$/.test(image)) return null;
  return { name, description, image, price, cost };
}

export async function onRequestGet({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida." }, { status: 401 });
  try {
    await ensureProductsTable(env.DB);
    const result = await env.DB.prepare("SELECT id,name,description,price,cost,image,active,sort_order FROM products ORDER BY sort_order,id").all();
    return Response.json({ success: true, products: result.results });
  } catch { return Response.json({ error: "No se pudieron cargar los productos." }, { status: 500 }); }
}

export async function onRequestPost({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida." }, { status: 401 });
  try {
    await ensureProductsTable(env.DB);
    const product = validProduct(await request.json());
    if (!product) return Response.json({ error: "Revisá el nombre, precio, descripción y foto." }, { status: 400 });
    const max = await env.DB.prepare("SELECT COALESCE(MAX(sort_order),-1)+1 AS next FROM products").first();
    const inserted = await env.DB.prepare("INSERT INTO products (name,description,price,cost,image,sort_order) VALUES (?,?,?,?,?,?)")
      .bind(product.name,product.description,product.price,product.cost,product.image,Number(max.next)).run();
    const id = inserted.meta.last_row_id;
    if (product.cost !== null) await env.DB.prepare("INSERT INTO product_cost_history (product_id,product_name,cost) VALUES (?,?,?)").bind(id,product.name,product.cost).run();
    return Response.json({ success: true });
  } catch (error) {
    return Response.json({ error: String(error).includes("UNIQUE") ? "Ya existe un producto con ese nombre." : "No se pudo guardar el producto." }, { status: 400 });
  }
}

export async function onRequestPut({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida." }, { status: 401 });
  try {
    await ensureProductsTable(env.DB);
    const body = await request.json();
    const id = Number(body.id);
    const product = validProduct(body);
    if (!Number.isInteger(id) || id < 1 || !product) return Response.json({ error: "Revisá los datos del producto." }, { status: 400 });
    const previous = await env.DB.prepare("SELECT name,cost FROM products WHERE id=?").bind(id).first();
    if (!previous) return Response.json({ error: "Producto no encontrado." }, { status: 404 });
    const result = await env.DB.prepare("UPDATE products SET name=?,description=?,price=?,cost=?,image=?,active=? WHERE id=?")
      .bind(product.name,product.description,product.price,product.cost,product.image,body.active === false ? 0 : 1,id).run();
    if (!result.meta.changes) return Response.json({ error: "Producto no encontrado." }, { status: 404 });
    if (String(previous.cost ?? "") !== String(product.cost ?? "")) {
      await env.DB.prepare("INSERT INTO product_cost_history (product_id,product_name,cost) VALUES (?,?,?)").bind(id,product.name,product.cost).run();
    }
    return Response.json({ success: true });
  } catch (error) {
    return Response.json({ error: String(error).includes("UNIQUE") ? "Ya existe un producto con ese nombre." : "No se pudo actualizar el producto." }, { status: 400 });
  }
}

export async function onRequestDelete({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida." }, { status: 401 });
  try {
    await ensureProductsTable(env.DB);
    const body = await request.json();
    const id = Number(body.id);
    if (!Number.isInteger(id) || id < 1) return Response.json({ error: "Producto inválido." }, { status: 400 });
    await env.DB.prepare("DELETE FROM products WHERE id=?").bind(id).run();
    return Response.json({ success: true });
  } catch { return Response.json({ error: "No se pudo eliminar el producto." }, { status: 500 }); }
}
