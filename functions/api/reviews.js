export async function onRequestGet({ env }) {
  try {
    const result = await env.DB.prepare(`
      SELECT rating, comment, created_at
      FROM reviews
      ORDER BY created_at DESC
      LIMIT 12
    `).all();

    const stats = await env.DB.prepare(`
      SELECT COUNT(*) AS count, ROUND(AVG(rating), 1) AS average
      FROM reviews
    `).first();

    return Response.json({
      success: true,
      reviews: result.results || [],
      count: stats?.count || 0,
      average: stats?.average || 0
    });
  } catch (error) {
    return Response.json(
      { error: "No se pudieron cargar las opiniones" },
      { status: 500 }
    );
  }
}

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json();
    const code = (body.code || "").trim();
    const rating = Number(body.rating);
    const comment = (body.comment || "").trim();

    if (!/^[A-Za-z0-9_-]{22}$/.test(code)) {
      return Response.json({ error: "Código de seguimiento inválido" }, { status: 400 });
    }

    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return Response.json({ error: "Elegí una puntuación de 1 a 5 estrellas" }, { status: 400 });
    }

    if (comment.length < 3 || comment.length > 500) {
      return Response.json({ error: "El comentario debe tener entre 3 y 500 caracteres" }, { status: 400 });
    }

    const order = await env.DB.prepare(`
      SELECT id, status
      FROM orders
      WHERE tracking_code = ?
      LIMIT 1
    `).bind(code).first();

    if (!order) {
      return Response.json({ error: "No encontramos un pedido con ese código" }, { status: 404 });
    }

    if (order.status !== "delivered") {
      return Response.json({ error: "Podés dejar tu opinión cuando el pedido figure como entregado" }, { status: 403 });
    }

    await env.DB.prepare(`
      INSERT INTO reviews (order_id, rating, comment)
      VALUES (?, ?, ?)
    `).bind(order.id, rating, comment).run();

    return Response.json({ success: true });
  } catch (error) {
    const message = String(error?.message || "");
    if (message.includes("UNIQUE") || message.includes("unique")) {
      return Response.json({ error: "Este pedido ya tiene una opinión registrada" }, { status: 409 });
    }

    return Response.json(
      { error: "No se pudo guardar tu opinión" },
      { status: 500 }
    );
  }
}
