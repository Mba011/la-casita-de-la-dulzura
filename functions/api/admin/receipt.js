export async function onRequestGet({ request, env }) {
  try {
    if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) {
      return Response.json({ error: "El almacenamiento no está configurado." }, { status: 500 });
    }

    const url = new URL(request.url);
    const orderId = Number(url.searchParams.get("order_id"));
    if (!Number.isInteger(orderId) || orderId <= 0) {
      return Response.json({ error: "Pedido inválido." }, { status: 400 });
    }

    const order = await env.DB.prepare(
      "SELECT receipt_url FROM orders WHERE id = ? LIMIT 1"
    ).bind(orderId).first();

    if (!order || !order.receipt_url) {
      return Response.json({ error: "Este pedido todavía no tiene comprobante." }, { status: 404 });
    }

    const objectPath = String(order.receipt_url);
    if (!/^[A-Za-z0-9_-]{22}\/[A-Za-z0-9-]+\.(jpg|png|pdf)$/.test(objectPath)) {
      return Response.json({ error: "Comprobante inválido." }, { status: 400 });
    }

    const baseUrl = env.SUPABASE_URL.replace(/\/+$/, "");
    const fileUrl = `${baseUrl}/storage/v1/object/authenticated/comprobantes/${objectPath.split("/").map(encodeURIComponent).join("/")}`;
    const fileResponse = await fetch(fileUrl, {
      headers: { apikey: env.SUPABASE_SECRET_KEY, Authorization: "Bearer " + env.SUPABASE_SECRET_KEY }
    });

    if (!fileResponse.ok) {
      return Response.json({ error: "No se pudo abrir el comprobante." }, { status: 502 });
    }

    const contentType = fileResponse.headers.get("Content-Type") || "application/octet-stream";
    return new Response(fileResponse.body, {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": contentType === "application/pdf" ? "inline" : "inline",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff"
      }
    });
  } catch (error) {
    return Response.json({ error: "No se pudo abrir el comprobante." }, { status: 500 });
  }
}
