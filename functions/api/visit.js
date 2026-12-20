function decodeBase64Url(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

async function isAdminSession(request, env) {
  const cookie = request.headers.get("Cookie") || "";
  const match = cookie.match(/(?:^|;\\s*)admin_session=([^;]+)/);
  if (!match || !env.SESSION_SECRET) return false;

  try {
    const parts = match[1].split(".");
    if (parts.length !== 2) return false;
    const [payload, signature] = parts;
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(env.SESSION_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      decodeBase64Url(signature),
      new TextEncoder().encode(payload)
    );
    if (!valid) return false;
    const data = JSON.parse(new TextDecoder().decode(decodeBase64Url(payload)));
    return Number.isFinite(data.exp) && data.exp > Date.now() / 1000;
  } catch {
    return false;
  }
}

export async function onRequestPost({ request, env }) {
  try {
    if (await isAdminSession(request, env)) {
      return Response.json({ success: true, ignored: "admin" }, {
        headers: { "Cache-Control": "no-store" }
      });
    }

    const body = await request.json();
    const visitorId = typeof body.visitor_id === "string" ? body.visitor_id : "";
    const pagePath = typeof body.path === "string" ? body.path : "/";
    if (!/^[a-f0-9-]{36}$/i.test(visitorId)) {
      return Response.json({ error: "Identificador inválido" }, { status: 400 });
    }

    const safePath = pagePath.startsWith("/") && !pagePath.startsWith("//")
      ? pagePath.split("?")[0].slice(0, 180)
      : "/";
    const visitorHash = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(visitorId)
    );
    const hashHex = Array.from(new Uint8Array(visitorHash))
      .map(byte => byte.toString(16).padStart(2, "0"))
      .join("");

    await env.DB.prepare(`
      CREATE TABLE IF NOT EXISTS site_visit_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        visitor_hash TEXT NOT NULL,
        page_path TEXT NOT NULL,
        visited_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `).run();
    await env.DB.prepare(
      "CREATE INDEX IF NOT EXISTS idx_site_visit_events_date ON site_visit_events(visited_at)"
    ).run();

    await env.DB.prepare(
      "INSERT INTO site_visit_events (visitor_hash, page_path, visited_at) VALUES (?, ?, ?)"
    ).bind(hashHex, safePath, new Date().toISOString()).run();

    return Response.json({ success: true }, {
      headers: { "Cache-Control": "no-store" }
    });
  } catch {
    return Response.json({ error: "No se pudo registrar la visita" }, { status: 500 });
  }
}
