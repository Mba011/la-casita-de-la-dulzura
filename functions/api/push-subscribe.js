function fromBase64Url(value) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - base64.length % 4) % 4);
  return Uint8Array.from(atob(padded), c => c.charCodeAt(0));
}

export async function onRequestPost({ request, env }) {
  try {
    const cookie = request.headers.get("Cookie") || "";
    const match = cookie.match(/(?:^|;\s*)admin_session=([^;]+)/);

    if (!match || !env.SESSION_SECRET) {
      return Response.json({ error: "No autorizado" }, { status: 401 });
    }

    const parts = match[1].split(".");
    if (parts.length !== 2) {
      return Response.json({ error: "No autorizado" }, { status: 401 });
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
      return Response.json({ error: "No autorizado" }, { status: 401 });
    }

    const data = JSON.parse(
      new TextDecoder().decode(fromBase64Url(payload))
    );

    if (!Number.isFinite(data.exp) || data.exp <= Date.now() / 1000) {
      return Response.json({ error: "Sesión vencida" }, { status: 401 });
    }

    const subscription = await request.json();

    if (!subscription.endpoint || !subscription.keys) {
      return Response.json({ error: "Suscripción inválida" }, { status: 400 });
    }

    await env.DB.prepare(`
      INSERT OR REPLACE INTO push_subscriptions
      (endpoint, subscription_json)
      VALUES (?, ?)
    `).bind(
      subscription.endpoint,
      JSON.stringify(subscription)
    ).run();

    return Response.json({ success: true });

  } catch (error) {
    return Response.json(
      { error: "No se pudo guardar la suscripción" },
      { status: 500 }
    );
  }
}
