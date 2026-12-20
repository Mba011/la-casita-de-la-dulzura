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

function detectFile(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { type: "image/jpeg", extension: "jpg" };
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return { type: "image/png", extension: "png" };
  if (bytes.length >= 5 && String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-") return { type: "application/pdf", extension: "pdf" };
  return null;
}

export async function onRequestPost({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida. Iniciá sesión nuevamente." }, { status: 401 });
  try {
    if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return Response.json({ error: "El almacenamiento no está configurado." }, { status: 500 });
    const form = await request.formData();
    const orderId = Number(form.get("order_id"));
    const file = form.get("receipt");
    if (!Number.isInteger(orderId) || orderId <= 0) return Response.json({ error: "Pedido inválido." }, { status: 400 });
    if (!file || typeof file.arrayBuffer !== "function") return Response.json({ error: "Elegí una foto o un PDF del comprobante." }, { status: 400 });
    if (file.size <= 0 || file.size > 5 * 1024 * 1024) return Response.json({ error: "El archivo debe pesar menos de 5 MB." }, { status: 400 });

    const order = await env.DB.prepare("SELECT id,tracking_code,status,payment_status,receipt_url FROM orders WHERE id=? LIMIT 1").bind(orderId).first();
    if (!order) return Response.json({ error: "No encontramos ese pedido." }, { status: 404 });
    if (order.status === "pending" || order.status === "rejected") return Response.json({ error: order.status === "pending" ? "Primero aceptá el pedido antes de cargar el comprobante." : "Este pedido fue rechazado." }, { status: 400 });
    if (order.payment_status !== "unpaid" || order.receipt_url) return Response.json({ error: "Este pedido ya tiene un comprobante o el pago fue registrado." }, { status: 409 });
    if (!/^[A-Za-z0-9_-]{22}$/.test(String(order.tracking_code || ""))) return Response.json({ error: "El código de seguimiento del pedido no es válido." }, { status: 400 });

    const bytes = new Uint8Array(await file.arrayBuffer());
    const detected = detectFile(bytes);
    if (!detected) return Response.json({ error: "El archivo debe ser una imagen JPG, PNG o un PDF válido." }, { status: 400 });
    const objectPath = order.tracking_code + "/" + crypto.randomUUID() + "." + detected.extension;
    const baseUrl = String(env.SUPABASE_URL).trim().replace(/\/+$/, "");
    const storageUrl = new URL(baseUrl);
    if (storageUrl.protocol !== "https:") return Response.json({ error: "La dirección de almacenamiento debe usar HTTPS." }, { status: 500 });
    const uploadUrl = new URL("/storage/v1/object/comprobantes/" + objectPath.split("/").map(encodeURIComponent).join("/"), storageUrl).toString();
    const upload = await fetch(uploadUrl, {
      method: "POST",
      headers: { apikey: env.SUPABASE_SECRET_KEY, "Content-Type": detected.type, "x-upsert": "false" },
      body: bytes
    });
    if (!upload.ok) {
      const detail = await upload.text();
      console.error("Admin receipt upload failed:", upload.status, detail);
      return Response.json({ error: "No se pudo guardar el archivo en el almacenamiento." }, { status: 502 });
    }

    const saved = await env.DB.prepare("UPDATE orders SET receipt_url=?,payment_status='reviewing' WHERE id=? AND payment_status='unpaid' AND (receipt_url IS NULL OR receipt_url='')").bind(objectPath, orderId).run();
    if (!saved.meta || saved.meta.changes !== 1) return Response.json({ error: "El archivo se subió, pero el pedido cambió. Actualizá y revisalo." }, { status: 409 });

    await env.DB.prepare("CREATE TABLE IF NOT EXISTS order_activity_log (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id INTEGER NOT NULL, action TEXT NOT NULL, details TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    await env.DB.prepare("INSERT INTO order_activity_log (order_id,action,details,created_at) VALUES (?,?,?,?)").bind(orderId, "receipt", "Comprobante recibido por WhatsApp y cargado desde administración.", new Date().toISOString()).run();
    return Response.json({ success: true, message: "Comprobante guardado y pendiente de revisión." });
  } catch (error) {
    console.error("Admin receipt upload error:", error?.message || error);
    return Response.json({ error: "No se pudo procesar el comprobante." }, { status: 500 });
  }
}
