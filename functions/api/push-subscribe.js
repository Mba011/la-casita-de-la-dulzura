export async function onRequestPost({ request, env }) {
  try {
    const subscription = await request.json();

    if (!subscription.endpoint || !subscription.keys) {
      return Response.json(
        { error: "Suscripción inválida" },
        { status: 400 }
      );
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
