export async function onRequestGet({ env }) {
  if (!env.PUSH_PUBLIC_KEY) {
    return Response.json(
      { error: "Clave pública no configurada" },
      { status: 500 }
    );
  }

  return Response.json({
    publicKey: env.PUSH_PUBLIC_KEY
  });
}
