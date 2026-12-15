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
    const [payload, signature] = match[1].split(".");
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    if (!await crypto.subtle.verify("HMAC", key, fromBase64Url(signature), new TextEncoder().encode(payload))) return false;
    const data = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
    return Number.isFinite(data.exp) && data.exp > Date.now() / 1000;
  } catch { return false; }
}
async function ensureTable(DB) {
  await DB.prepare(`CREATE TABLE IF NOT EXISTS coupons (
    code TEXT PRIMARY KEY, type TEXT NOT NULL, value INTEGER NOT NULL,
    min_total INTEGER NOT NULL DEFAULT 0, expires_at TEXT, max_uses INTEGER,
    uses INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  )`).run();
}
export async function onRequestGet({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida." }, { status: 401 });
  try { await ensureTable(env.DB); const result = await env.DB.prepare("SELECT * FROM coupons ORDER BY created_at DESC").all(); return Response.json({ success: true, coupons: result.results }); }
  catch { return Response.json({ error: "No se pudieron cargar los cupones." }, { status: 500 }); }
}
export async function onRequestPost({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida." }, { status: 401 });
  try {
    await ensureTable(env.DB);
    const body = await request.json();
    const code = String(body.code || "").trim().toUpperCase();
    const type = body.type === "percent" ? "percent" : "fixed";
    const value = Number(body.value), minTotal = Number(body.min_total || 0);
    const expiresAt = body.expires_at ? String(body.expires_at) : null;
    const maxUses = body.max_uses === "" || body.max_uses === null || body.max_uses === undefined ? null : Number(body.max_uses);
    if (!/^[A-Z0-9_-]{3,30}$/.test(code) || !Number.isInteger(value) || value < 1 || (type === "percent" && value > 100) || value > 100000000 || !Number.isInteger(minTotal) || minTotal < 0 || (expiresAt && !/^\\d{4}-\\d{2}-\\d{2}$/.test(expiresAt)) || (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1))) {
      return Response.json({ error: "Revisá el código y los valores del cupón." }, { status: 400 });
    }
    await env.DB.prepare("INSERT INTO coupons (code,type,value,min_total,expires_at,max_uses) VALUES (?,?,?,?,?,?)").bind(code,type,value,minTotal,expiresAt,maxUses).run();
    return Response.json({ success: true });
  } catch (error) { return Response.json({ error: String(error).includes("UNIQUE") ? "Ya existe ese código." : "No se pudo crear el cupón." }, { status: 400 }); }
}
export async function onRequestPatch({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida." }, { status: 401 });
  try {
    await ensureTable(env.DB);
    const body = await request.json(), code = String(body.code || "").trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,30}$/.test(code)) return Response.json({ error: "Código inválido." }, { status: 400 });
    const result = await env.DB.prepare("UPDATE coupons SET active=? WHERE code=?").bind(body.active ? 1 : 0,code).run();
    if (!result.meta.changes) return Response.json({ error: "Cupón no encontrado." }, { status: 404 });
    return Response.json({ success: true });
  } catch { return Response.json({ error: "No se pudo actualizar el cupón." }, { status: 500 }); }
}
export async function onRequestDelete({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida." }, { status: 401 });
  try {
    const body = await request.json(), code = String(body.code || "").trim().toUpperCase();
    await env.DB.prepare("DELETE FROM coupons WHERE code=?").bind(code).run();
    return Response.json({ success: true });
  } catch { return Response.json({ error: "No se pudo eliminar el cupón." }, { status: 500 }); }
}
