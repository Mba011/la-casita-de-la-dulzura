function fromBase64Url(value) {
  const base64=value.replace(/-/g,"+").replace(/_/g,"/");
  const padded=base64+"=".repeat((4-value.length%4)%4);
  return Uint8Array.from(atob(padded),c=>c.charCodeAt(0));
}
async function isAdmin(request,env) {
  const match=(request.headers.get("Cookie")||"").match(/(?:^|;\\s*)admin_session=([^;]+)/);
  if(!match||!env.SESSION_SECRET)return false;
  try {
    const [payload,signature]=match[1].split(".");
    const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(env.SESSION_SECRET),{name:"HMAC",hash:"SHA-256"},false,["verify"]);
    if(!await crypto.subtle.verify("HMAC",key,fromBase64Url(signature),new TextEncoder().encode(payload)))return false;
    const data=JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
    return Number.isFinite(data.exp)&&data.exp>Date.now()/1000;
  }catch{return false;}
}
const BUCKET="documentos-negocio";
async function ensureTable(DB){
  await DB.prepare(`CREATE TABLE IF NOT EXISTS business_documents(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'otros',
    document_date TEXT NOT NULL DEFAULT '',
    object_path TEXT NOT NULL,
    file_name TEXT NOT NULL,
    content_type TEXT NOT NULL,
    file_size INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`).run();
}
function storageHeaders(env){return {apikey:env.SUPABASE_SECRET_KEY,Authorization:"Bearer "+env.SUPABASE_SECRET_KEY};}
function base(env){return String(env.SUPABASE_URL||"").trim().replace(/\\/+$/,"");}
async function ensureBucket(env){
  const url=base(env);if(!url||!env.SUPABASE_SECRET_KEY)throw new Error("El almacenamiento no está configurado.");
  const r=await fetch(url+"/storage/v1/bucket",{method:"POST",headers:{...storageHeaders(env),"Content-Type":"application/json"},body:JSON.stringify({id:BUCKET,name:BUCKET,public:false,file_size_limit:5242880,allowed_mime_types:["image/jpeg","image/png","application/pdf"]})});
  if(!r.ok&&r.status!==409){const detail=await r.text();if(!detail.toLowerCase().includes("already exists"))throw new Error("No se pudo preparar el archivo privado en Supabase.");}
}
export async function onRequestGet({request,env}){
  if(!await isAdmin(request,env))return Response.json({error:"Sesión vencida."},{status:401});
  try{
    await ensureTable(env.DB);
    const url=new URL(request.url),id=Number(url.searchParams.get("id"));
    if(url.searchParams.has("id")){
      if(!Number.isInteger(id)||id<1)return Response.json({error:"Documento inválido."},{status:400});
      const doc=await env.DB.prepare("SELECT * FROM business_documents WHERE id=?").bind(id).first();
      if(!doc)return Response.json({error:"Documento no encontrado."},{status:404});
      const file=await fetch(base(env)+"/storage/v1/object/authenticated/"+BUCKET+"/"+doc.object_path.split("/").map(encodeURIComponent).join("/"),{headers:storageHeaders(env)});
      if(!file.ok)return Response.json({error:"No se pudo abrir el documento."},{status:502});
      return new Response(file.body,{headers:{"Content-Type":doc.content_type,"Content-Disposition":"inline; filename*=UTF-8''"+encodeURIComponent(doc.file_name),"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
    }
    const result=await env.DB.prepare("SELECT id,title,category,document_date,file_name,content_type,file_size,created_at FROM business_documents ORDER BY document_date DESC, id DESC").all();
    return Response.json({success:true,documents:result.results||[]});
  }catch(error){return Response.json({error:error.message||"No se pudieron cargar los documentos."},{status:500});}
}
export async function onRequestPost({request,env}){
  if(!await isAdmin(request,env))return Response.json({error:"Sesión vencida."},{status:401});
  try{
    await ensureTable(env.DB);await ensureBucket(env);
    const form=await request.formData(),file=form.get("file");
    const title=String(form.get("title")||"").trim().slice(0,120);
    const category=String(form.get("category")||"otros");
    const date=String(form.get("document_date")||"");
    const allowed=["compras","facturas","tickets","comprobantes","otros"];
    if(!title||!allowed.includes(category)||(date&&!/^\\d{4}-\\d{2}-\\d{2}$/.test(date)))return Response.json({error:"Completá el nombre, categoría y fecha correctamente."},{status:400});
    if(!file||typeof file.arrayBuffer!=="function"||file.size<1||file.size>5*1024*1024)return Response.json({error:"Elegí un JPG, PNG o PDF de hasta 5 MB."},{status:400});
    const bytes=new Uint8Array(await file.arrayBuffer());
    let type="",ext="";
    if(bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff){type="image/jpeg";ext="jpg";}
    else if(bytes[0]===0x89&&bytes[1]===0x50&&bytes[2]===0x4e&&bytes[3]===0x47){type="image/png";ext="png";}
    else if(String.fromCharCode(...bytes.slice(0,5))==="%PDF-"){type="application/pdf";ext="pdf";}
    if(!type||file.type!==type)return Response.json({error:"El archivo debe ser un JPG, PNG o PDF válido."},{status:400});
    const objectPath=crypto.randomUUID()+"."+ext;
    const upload=await fetch(base(env)+"/storage/v1/object/"+BUCKET+"/"+objectPath,{method:"POST",headers:{...storageHeaders(env),"Content-Type":type,"x-upsert":"false"},body:bytes});
    if(!upload.ok)throw new Error("Supabase no pudo guardar el archivo (HTTP "+upload.status+").");
    const result=await env.DB.prepare("INSERT INTO business_documents(title,category,document_date,object_path,file_name,content_type,file_size) VALUES(?,?,?,?,?,?,?)").bind(title,category,date,objectPath,String(file.name||("documento."+ext)).slice(0,180),type,file.size).run();
    if(!result.meta||result.meta.changes!==1)throw new Error("El archivo se subió pero no se pudo registrar.");
    return Response.json({success:true});
  }catch(error){return Response.json({error:error.message||"No se pudo guardar el documento."},{status:500});}
}
export async function onRequestDelete({request,env}){
  if(!await isAdmin(request,env))return Response.json({error:"Sesión vencida."},{status:401});
  try{
    await ensureTable(env.DB);const body=await request.json(),id=Number(body.id);
    if(!Number.isInteger(id)||id<1)return Response.json({error:"Documento inválido."},{status:400});
    const doc=await env.DB.prepare("SELECT object_path FROM business_documents WHERE id=?").bind(id).first();
    if(!doc)return Response.json({error:"Documento no encontrado."},{status:404});
    const removed=await fetch(base(env)+"/storage/v1/object/"+BUCKET+"/"+doc.object_path.split("/").map(encodeURIComponent).join("/"),{method:"DELETE",headers:storageHeaders(env)});
    if(!removed.ok&&removed.status!==404)throw new Error("No se pudo eliminar el archivo del almacenamiento.");
    await env.DB.prepare("DELETE FROM business_documents WHERE id=?").bind(id).run();
    return Response.json({success:true});
  }catch(error){return Response.json({error:error.message||"No se pudo eliminar el documento."},{status:500});}
}
