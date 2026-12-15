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
    if (!payload || !signature) return false;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    if (!await crypto.subtle.verify("HMAC", key, fromBase64Url(signature), new TextEncoder().encode(payload))) return false;
    const data = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
    return Number.isFinite(data.exp) && data.exp > Date.now() / 1000;
  } catch { return false; }
}

export async function onRequestPost({ request, env }) {
  if (!await isAdmin(request, env)) return Response.json({ error: "Sesión vencida." }, { status: 401 });
  if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) {
    return Response.json({ error: "El almacenamiento de imágenes no está configurado." }, { status: 500 });
  }
  try {
    const form = await request.formData();
    const file = form.get("image");
    if (!file || typeof file.arrayBuffer !== "function") return Response.json({ error: "Seleccioná una imagen." }, { status: 400 });
    const allowed = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
    if (!allowed[file.type] || file.size < 1 || file.size > 5 * 1024 * 1024) {
      return Response.json({ error: "Usá una imagen JPG, PNG o WEBP de hasta 5 MB." }, { status: 400 });
    }

    const baseUrl = String(env.SUPABASE_URL).trim().replace(/\\/+$/, "");
    const headers = { apikey: env.SUPABASE_SECRET_KEY, Authorization: "Bearer " + env.SUPABASE_SECRET_KEY, "Content-Type": "application/json" };
    const bucketResponse = await fetch(baseUrl + "/storage/v1/bucket", {
      method: "POST",
      headers,
      body: JSON.stringify({ id: "fotos-productos", name: "fotos-productos", public: true, file_size_limit: 5242880, allowed_mime_types: ["image/jpeg", "image/png", "image/webp"] })
    });
    if (!bucketResponse.ok && bucketResponse.status !== 409) {
      const detail = await bucketResponse.text();
      if (!detail.toLowerCase().includes("already exists")) throw new Error("No se pudo preparar el espacio para las fotos. Revisá los permisos de almacenamiento.");
    }

    const filename = crypto.randomUUID() + "." + allowed[file.type];
    const upload = await fetch(baseUrl + "/storage/v1/object/fotos-productos/" + filename, {
      method: "POST",
      headers: { apikey: env.SUPABASE_SECRET_KEY, Authorization: "Bearer " + env.SUPABASE_SECRET_KEY, "Content-Type": file.type, "x-upsert": "false" },
      body: await file.arrayBuffer()
    });
    if (!upload.ok) throw new Error("No se pudo subir la imagen. Revisá la configuración del almacenamiento.");
    return Response.json({ success: true, url: baseUrl + "/storage/v1/object/public/fotos-productos/" + filename });
  } catch (error) {
    return Response.json({ error: error.message || "No se pudo subir la imagen." }, { status: 500 });
  }
}
