function fromBase64Url(value) {
  const base64=value.replace(/-/g,"+").replace(/_/g,"/");
  const padded=base64+"=".repeat((4-value.length%4)%4);
  return Uint8Array.from(atob(padded),c=>c.charCodeAt(0));
}
async function isAdmin(request,env) {
  const cookie=request.headers.get("Cookie")||"";
  const match=cookie.match(/(?:^|;\\s*)admin_session=([^;]+)/);
  if(!match||!env.SESSION_SECRET)return false;
  try {
    const [payload,signature]=match[1].split(".");
    const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(env.SESSION_SECRET),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
    if(!await crypto.subtle.verify("HMAC",key,fromBase64Url(signature),new TextEncoder().encode(payload)))return false;
    const data=JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
    return Number.isFinite(data.exp)&&data.exp>Date.now()/1000;
  }catch{return false;}
}
async function ensureTable(DB){
  await DB.prepare(`CREATE TABLE IF NOT EXISTS internal_notes(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    entity_type TEXT NOT NULL,
    entity_id INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(entity_type,entity_id)
  )`).run();
}
export async function onRequestGet({request,env}){
  if(!await isAdmin(request,env))return Response.json({error:"Sesión vencida."},{status:401});
  try{
    await ensureTable(env.DB);
    const result=await env.DB.prepare("SELECT entity_type,entity_id,note,updated_at FROM internal_notes").all();
    return Response.json({success:true,notes:result.results||[]});
  }catch{return Response.json({error:"No se pudieron cargar las notas internas."},{status:500});}
}
export async function onRequestPost({request,env}){
  if(!await isAdmin(request,env))return Response.json({error:"Sesión vencida."},{status:401});
  try{
    await ensureTable(env.DB);
    const body=await request.json();
    const type=String(body.entity_type||"");
    const id=Number(body.entity_id);
    const note=String(body.note||"").trim().slice(0,1000);
    if(!["order","sale","expense"].includes(type)||!Number.isInteger(id)||id<1)return Response.json({error:"Registro inválido."},{status:400});
    if(note){
      await env.DB.prepare("INSERT INTO internal_notes(entity_type,entity_id,note,updated_at) VALUES(?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(entity_type,entity_id) DO UPDATE SET note=excluded.note,updated_at=CURRENT_TIMESTAMP").bind(type,id,note).run();
    }else{
      await env.DB.prepare("DELETE FROM internal_notes WHERE entity_type=? AND entity_id=?").bind(type,id).run();
    }
    return Response.json({success:true});
  }catch{return Response.json({error:"No se pudo guardar la nota interna."},{status:500});}
}
