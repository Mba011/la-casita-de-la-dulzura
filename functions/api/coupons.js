async function ensureCouponsTable(DB) {
  await DB.prepare(`CREATE TABLE IF NOT EXISTS coupons (
    code TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    value INTEGER NOT NULL,
    min_total INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT,
    max_uses INTEGER,
    uses INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`).run();
}

export async function onRequestPost({ request, env }) {
  try {
    await ensureCouponsTable(env.DB);
    const body = await request.json();
    const code = String(body.code || "").trim().toUpperCase();
    const subtotal = Number(body.subtotal);
    if (!/^[A-Z0-9_-]{3,30}$/.test(code) || !Number.isFinite(subtotal) || subtotal < 0) {
      return Response.json({ error: "Ingresá un código de descuento válido." }, { status: 400 });
    }
    const coupon = await env.DB.prepare("SELECT code,type,value,min_total,expires_at,max_uses,uses,active FROM coupons WHERE code=?").bind(code).first();
    if (!coupon || Number(coupon.active) !== 1) return Response.json({ error: "Ese cupón no existe o no está activo." }, { status: 404 });
    if (coupon.expires_at && String(coupon.expires_at) < new Date().toISOString().slice(0,10)) return Response.json({ error: "Ese cupón ya venció." }, { status: 400 });
    if (coupon.max_uses !== null && Number(coupon.uses) >= Number(coupon.max_uses)) return Response.json({ error: "Ese cupón ya alcanzó su límite de usos." }, { status: 400 });
    if (subtotal < Number(coupon.min_total || 0)) return Response.json({ error: "El pedido mínimo para este cupón es $" + Number(coupon.min_total).toLocaleString("es-AR") + "." }, { status: 400 });
    const discount = coupon.type === "percent" ? Math.round(subtotal * Number(coupon.value) / 100) : Math.min(subtotal, Number(coupon.value));
    return Response.json({ success: true, coupon: { code: coupon.code, type: coupon.type, value: Number(coupon.value), min_total: Number(coupon.min_total || 0), discount } });
  } catch {
    return Response.json({ error: "No se pudo validar el cupón." }, { status: 500 });
  }
}
