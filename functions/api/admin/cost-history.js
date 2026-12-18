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
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SESSION_SECRET), {name:"HMAC",hash:"SHA-256"}, false, ["verify"]);
    if (!await crypto.subtle.verify("HMAC", key, fromBase64Url(signature), new TextEncoder().encode(payload))) return false;
    const data = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
    return Number.isFinite(data.exp) && data.exp > Date.now()/1000;
  } catch { return false; }
}
export async function onRequestGet({request,env}) {
  if (!await isAdmin(request,env)) return Response.json({error:"Sesión vencida."},{status:401});
  try {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS product_cost_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL, product_name TEXT NOT NULL,
      cost INTEGER, recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`).run();
    const id = Number(new URL(request.url).searchParams.get("product_id"));
    if (!Number.isInteger(id) || id < 1) return Response.json({error:"Producto inválido."},{status:400});
    const result = await env.DB.prepare("SELECT id,product_name,cost,recorded_at FROM product_cost_history WHERE product_id=? ORDER BY recorded_at DESC,id DESC LIMIT 100").bind(id).all();
    return Response.json({success:true,history:result.results||[]});
  } catch { return Response.json({error:"No se pudo cargar el historial de costos."},{status:500}); }
}
