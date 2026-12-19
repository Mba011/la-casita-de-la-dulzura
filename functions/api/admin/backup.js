const BACKUP_TABLES = ["orders", "products", "coupons", "reviews", "order_status_history", "direct_sales", "product_losses", "supplier_prices", "product_cost_history", "internal_notes", "admin_tasks", "business_documents", "packaging_items", "recipes"];

export async function onRequestGet({ env }) {
  try {
    const available = await env.DB.prepare(
      "SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
    ).all();
    const schema = new Map((available.results || []).map(row => [row.name, row.sql]));
    const tables = {};
    for (const name of BACKUP_TABLES) {
      if (!schema.has(name)) continue;
      const rows = await env.DB.prepare('SELECT * FROM "' + name + '"').all();
      tables[name] = {
        schema: schema.get(name),
        rows: rows.results || []
      };
    }
    const backup = {
      application: "La casita de la dulzura",
      format_version: 1,
      generated_at: new Date().toISOString(),
      note: "Copia de datos del negocio. Guardar en un lugar privado: puede contener datos personales de clientes.",
      tables
    };
    const date = new Date().toISOString().slice(0, 10);
    return new Response(JSON.stringify(backup, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": 'attachment; filename="la-casita-respaldo-' + date + '.json"',
        "Cache-Control": "no-store"
      }
    });
  } catch (error) {
    return Response.json({ error: "No se pudo generar la copia de seguridad." }, { status: 500 });
  }
}
