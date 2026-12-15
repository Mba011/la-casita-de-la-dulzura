function clearSessionCookie() {
  return new Response(JSON.stringify({ success: true }), {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Set-Cookie": "admin_session=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; HttpOnly; Secure; SameSite=Strict"
    }
  });
}

export async function onRequestPost() {
  return clearSessionCookie();
}

export async function onRequest() {
  return clearSessionCookie();
}
