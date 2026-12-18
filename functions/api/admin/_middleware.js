
function fromBase64Url(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

export async function onRequest(context) {
  const { request, env } = context;
  try {
    const cookie = request.headers.get("Cookie") || "";
    const match = cookie.match(/(?:^|;\\s*)admin_session=([^;]+)/);

    if (!match) {
      return Response.json({ error: "El panel no recibió la cookie de sesión.", code: "missing_cookie" }, { status: 401 });
    }
    if (!env.SESSION_SECRET) {
      return Response.json({ error: "Falta configurar SESSION_SECRET en Cloudflare.", code: "missing_secret" }, { status: 401 });
    }

    const parts = match[1].split(".");
    if (parts.length !== 2) {
      return Response.json({ error: "La cookie de sesión tiene un formato inválido.", code: "invalid_format" }, { status: 401 });
    }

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
      fromBase64Url(signature),
      new TextEncoder().encode(payload)
    );

    if (!valid) {
      return Response.json({ error: "La firma de la sesión no coincide con SESSION_SECRET.", code: "invalid_signature" }, { status: 401 });
    }

    const data = JSON.parse(
      new TextDecoder().decode(fromBase64Url(payload))
    );

    if (!Number.isFinite(data.exp) || data.exp <= Date.now() / 1000) {
      return Response.json({ error: "La sesión está vencida.", code: "expired" }, { status: 401 });
    }
  } catch {
    return Response.json({ error: "No se pudo validar la cookie de sesión.", code: "validation_error" }, { status: 401 });
  }

  // Mantener los errores de la API separados de los errores de autenticación.
  return await context.next();
}
