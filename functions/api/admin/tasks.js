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
async function ensureTable(DB) {
  await DB.prepare(`CREATE TABLE IF NOT EXISTS admin_tasks(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    due_date TEXT NOT NULL DEFAULT '',
    priority TEXT NOT NULL DEFAULT 'normal',
    completed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`).run();
}
export async function onRequestGet({request,env}) {
  if(!await isAdmin(request,env))return Response.json({error:"Sesión vencida."},{status:401});
  try { await ensureTable(env.DB);const result=await env.DB.prepare("SELECT * FROM admin_tasks ORDER BY completed,due_date,id DESC").all();return Response.json({success:true,tasks:result.results||[]}); }
  catch{return Response.json({error:"No se pudieron cargar las tareas."},{status:500});}
}
export async function onRequestPost({request,env}) {
  if(!await isAdmin(request,env))return Response.json({error:"Sesión vencida."},{status:401});
  try {
    await ensureTable(env.DB);const body=await request.json();
    if(body.id!==undefined){
      const id=Number(body.id);if(!Number.isInteger(id)||id<1)return Response.json({error:"Tarea inválida."},{status:400});
      const current=await env.DB.prepare("SELECT * FROM admin_tasks WHERE id=?").bind(id).first();if(!current)return Response.json({error:"Tarea no encontrada."},{status:404});
      const title=String(body.title??current.title).trim().slice(0,160);const due=String(body.due_date??current.due_date).trim();const priority=body.priority??current.priority;const completed=body.completed===undefined?Number(current.completed):Number(body.completed);
      if(!title||!["normal","high"].includes(priority)||![0,1].includes(completed)|| (due&&!/^\\d{4}-\\d{2}-\\d{2}$/.test(due)))return Response.json({error:"Revisá los datos de la tarea."},{status:400});
      await env.DB.prepare("UPDATE admin_tasks SET title=?,due_date=?,priority=?,completed=?,updated_at=CURRENT_TIMESTAMP WHERE id=?").bind(title,due,priority,completed,id).run();
    }else{
      const title=String(body.title||"").trim().slice(0,160);const due=String(body.due_date||"").trim();const priority=String(body.priority||"normal");
      if(!title||!["normal","high"].includes(priority)||(due&&!/^\\d{4}-\\d{2}-\\d{2}$/.test(due)))return Response.json({error:"Revisá la tarea y su fecha."},{status:400});
      await env.DB.prepare("INSERT INTO admin_tasks(title,due_date,priority) VALUES(?,?,?)").bind(title,due,priority).run();
    }
    return Response.json({success:true});
  }catch{return Response.json({error:"No se pudo guardar la tarea."},{status:500});}
}
export async function onRequestDelete({request,env}) {
  if(!await isAdmin(request,env))return Response.json({error:"Sesión vencida."},{status:401});
  try { await ensureTable(env.DB);const body=await request.json();const id=Number(body.id);if(!Number.isInteger(id)||id<1)return Response.json({error:"Tarea inválida."},{status:400});await env.DB.prepare("DELETE FROM admin_tasks WHERE id=?").bind(id).run();return Response.json({success:true}); }
  catch{return Response.json({error:"No se pudo eliminar la tarea."},{status:500});}
}
