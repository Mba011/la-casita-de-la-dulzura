
function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export async function onRequestPost({ request, env }) {
  try {
    const { password } = await request.json();

    if (
      typeof password !== "string" ||
      password.length > 256 ||
      !env.ADMIN_PASSWORD ||
      !env.SESSION_SECRET
    ) {
      return Response.json(
        { error: "Datos incorrectos" },
        { status: 400 }
      );
    }

    const encoder = new TextEncoder();
    const expected = encoder.encode(env.ADMIN_PASSWORD);
    const received = encoder.encode(password);

    let difference = expected.length ^ received.length;
    const length = Math.max(expected.length, received.length);

    for (let i = 0; i < length; i++) {
      difference |=
        (expected[i] || 0) ^ (received[i] || 0);
    }

    if (difference !== 0) {
      return Response.json(
        { error: "Contraseña incorrecta" },
        { status: 401 }
      );
    }

    const payload = toBase64Url(
      encoder.encode(JSON.stringify({
        exp: Math.floor(Date.now() / 1000) + 28800
      }))
    );

    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(env.SESSION_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );

    const signature = await crypto.subtle.sign(
      "HMAC",
      key,
      encoder.encode(payload)
    );

    const token = payload + "." +
      toBase64Url(new Uint8Array(signature));

    return Response.json(
      { success: true },
      {
        headers: {
          "Cache-Control": "no-store",
          "Set-Cookie":
            `admin_session=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=28800`
        }
      }
    );
  } catch {
    return Response.json(
      { error: "No se pudo iniciar sesión" },
      { status: 400 }
    );
  }
}
