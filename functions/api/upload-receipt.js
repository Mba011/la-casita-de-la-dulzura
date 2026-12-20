export async function onRequestPost() {
  return Response.json({
    error: "El envío de comprobantes desde la página ya no está disponible. Por favor, aguardá la confirmación del pago en el seguimiento de tu pedido."
  }, { status: 410 });
}
