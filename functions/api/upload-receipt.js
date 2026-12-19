const MAX_FILE_SIZE = 5 * 1024 * 1024;

function detectFile(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { type: "image/jpeg", extension: "jpg" };
  }
  if (bytes.length >= 8 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return { type: "image/png", extension: "png" };
  }
  if (bytes.length >= 5 &&
      String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-") {
    return { type: "application/pdf", extension: "pdf" };
  }
  return null;
}

export async function onRequestPost({ request, env }) {
  try {
    if (!env.SUPABASE_URL || !env.SUPABASE_SECRET_KEY) {
      return Response.json({ error: "El almacenamiento no está configurado." }, { status: 500 });
    }

    const form = await request.formData();
    const code = String(form.get("code") || "").trim();
    const file = form.get("receipt");

    if (!/^[A-Za-z0-9_-]{22}$/.test(code)) {
      return Response.json({ error: "Código de seguimiento inválido." }, { status: 400 });
    }
    if (!file || typeof file.arrayBuffer !== "function") {
      return Response.json({ error: "Seleccioná una foto o un PDF." }, { status: 400 });
    }
    if (file.size <= 0 || file.size > MAX_FILE_SIZE) {
      return Response.json({ error: "El archivo debe pesar menos de 5 MB." }, { status: 400 });
    }

    const order = await env.DB.prepare(`
      SELECT id, status, payment_status, receipt_url
      FROM orders WHERE tracking_code = ? LIMIT 1
    `).bind(code).first();

    if (!order) return Response.json({ error: "No encontramos ese pedido." }, { status: 404 });
    if (order.status === "pending" || order.status === "rejected") {
      return Response.json({ error: order.status === "pending" ? "Primero esperá a que el negocio acepte tu pedido para enviar el comprobante." : "Este pedido fue rechazado y no admite comprobantes." }, { status: 400 });
    }
    if (order.payment_status !== "unpaid" || order.receipt_url) {
      return Response.json({ error: "Ya recibimos un comprobante para este pedido." }, { status: 409 });
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const detected = detectFile(bytes);
    if (!detected) {
      return Response.json({ error: "El archivo debe ser una imagen JPG, PNG o un PDF válido." }, { status: 400 });
    }

    const objectPath = `${code}/${crypto.randomUUID()}.${detected.extension}`;
    const baseUrl = String(env.SUPABASE_URL).trim().replace(/\/+$/, "");
    let uploadUrl;
    try {
      const storageUrl = new URL(baseUrl);
      if (storageUrl.protocol !== "https:") throw new Error("La dirección debe usar HTTPS");
      uploadUrl = new URL(`/storage/v1/object/comprobantes/${objectPath.split("/").map(encodeURIComponent).join("/")}`, storageUrl).toString();
    } catch (urlError) {
      console.error("Invalid Supabase URL configuration:", urlError?.message || urlError);
      return Response.json({ error: "La dirección de almacenamiento configurada no es válida. Revisá SUPABASE_URL en Cloudflare." }, { status: 500 });
    }

    const upload = await fetch(uploadUrl, {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_SECRET_KEY,
        "Content-Type": detected.type,
        "x-upsert": "false"
      },
      body: bytes
    });

    if (!upload.ok) {
      const storageError = await upload.text();
      console.error("Supabase Storage upload failed:", upload.status, storageError);
      return Response.json({ error: `Supabase rechazó el archivo (HTTP ${upload.status}). Revisaremos el motivo.` }, { status: 502 });
    }

    const saved = await env.DB.prepare(`
      UPDATE orders SET receipt_url = ?, payment_status = 'reviewing'
      WHERE id = ? AND payment_status = 'unpaid'
        AND (receipt_url IS NULL OR receipt_url = '')
    `).bind(objectPath, order.id).run();

    if (!saved.meta || saved.meta.changes !== 1) {
      console.error("Receipt uploaded but order reference was not saved:", order.id, saved.meta);
      return Response.json({ error: "El archivo se subió, pero no se pudo vincular al pedido. Contactanos para revisarlo." }, { status: 500 });
    }

    return Response.json({ success: true, message: "Comprobante recibido. Queda pendiente de revisión." });
  } catch (error) {
    const detail = error?.cause?.code || error?.cause?.message || error?.message || error?.name || "Error desconocido";
    const shortDetail = String(detail).replace(/https?:\/\/\S+/g, "[dirección]").slice(0, 110);
    console.error("Receipt processing error:", detail);
    return Response.json({ error: "No se pudo conectar con el almacenamiento: " + shortDetail }, { status: 500 });
  }
}
