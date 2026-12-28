const DEFAULT_PRODUCTS = [
  ["Pan Dulce", 4500, "Pan-Dulce.jpg"],
  ["Bizcochuelo por porción", 1000, "Bizcochuelo-Porcion.jpg"],
  ["Bizcochuelo entero", 8500, "Bizcochuelo-Completo.jpg"],
  ["Budín de mandarina", 2500, "Budin-mandarina.jpg"],
  ["Budín de chocolate", 1500, "Budin-Chocolate.jpg"],
  ["Budín marmolado", 2500, "Budin-Marmolado.jpg"],
  ["Budín de vainilla con chips de chocolate", 2500, "Budin-de-vainilla-con-chips-de-chocolate.jpg"],
  ["Ensalada de frutas", 2500, "Ensalda-Frutas.jpg"],
  ["Chocotorta", 4000, "Chocotorta.jpg"],
  ["Chocooreo", 4000, "Chocooreo.jpg"]
];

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
  const count = await DB.prepare("SELECT COUNT(*) AS total FROM products").first();
  if (!count || Number(count.total) === 0) {
    for (let i = 0; i < DEFAULT_PRODUCTS.length; i++) {
      const [name, price, image] = DEFAULT_PRODUCTS[i];
      await DB.prepare("INSERT OR IGNORE INTO products (name, price, image, sort_order) VALUES (?, ?, ?, ?)")
        .bind(name, price, image, i).run();
    }
  }
}

export async function onRequestGet({ env }) {
  try {
    await ensureProductsTable(env.DB);
    const result = await env.DB.prepare(
      "SELECT id, name, description, price, image FROM products WHERE active = 1 ORDER BY sort_order, id"
    ).all();
    return Response.json({ success: true, products: result.results });
  } catch (error) {
    console.error("GET /api/products:", error);
    return Response.json({ error: "No se pudieron cargar los productos.", detail: String(error?.message || error) }, { status: 500 });
  }
}
