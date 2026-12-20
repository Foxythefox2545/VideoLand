const ORIGINS = new Set(["https://videoland-635.pages.dev","https://videoland.onrender.com"]);
const json = (data,status=200,headers={}) => new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8",...headers}});
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
const unb64 = s => { const normalized=s.replaceAll('-','+').replaceAll('_','/'); const padded=normalized+'='.repeat((4-normalized.length%4)%4); return Uint8Array.from(atob(padded),c=>c.charCodeAt(0)); };
const hex = b => [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
const digest = async v => hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v)));
const random = (n=32) => {const b=crypto.getRandomValues(new Uint8Array(n));return b64(b).replaceAll("+","-").replaceAll("/","_").replaceAll("=","");};
async function passwordHash(password,salt){const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveBits"]);const bits=await crypto.subtle.deriveBits({name:"PBKDF2",salt:unb64(salt),iterations:210000,hash:"SHA-256"},key,256);return b64(bits);}
function cors(request){const origin=request.headers.get("Origin")||"";return {"access-control-allow-origin":ORIGINS.has(origin)?origin:"https://videoland-635.pages.dev","access-control-allow-methods":"GET,POST,OPTIONS","access-control-allow-headers":"content-type,authorization","access-control-max-age":"86400","vary":"Origin"};}
async function body(request){try{return await request.json();}catch{return {};}}
async function auth(request,env){const token=(request.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");if(!token)return null;return await env.DB.prepare("SELECT users.id,users.username FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=? AND sessions.expires_at>? AND users.status='active'").bind(await digest(token),new Date().toISOString()).first();}
async function issueSession(user,env){const token=random(32);await env.DB.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)").bind(await digest(token),user.id,new Date(Date.now()+30*86400000).toISOString()).run();return token;}
const id=()=>crypto.randomUUID();
async function handle(request,env){
 let stage="route";
 const url=new URL(request.url),path=url.pathname;
 if(request.method==="OPTIONS")return new Response(null,{status:204});
 if(path==="/health"||path==="/api/health")return json({ok:true,service:"VideoLand API",database:"connected"});
 if(path==="/api/auth/register"&&request.method==="POST"){
  stage="register:parse"; const d=await body(request),username=String(d.username||"").trim(),password=String(d.password||"");
  if(!/^[a-zA-Z0-9_]{3,24}$/.test(username))return json({error:"Username must be 3–24 letters, numbers, or underscores."},400);
  if(password.length<10||password.length>128)return json({error:"Password must be 10–128 characters."},400);
  if(await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE").bind(username).first())return json({error:"That username is already taken."},409);
  stage="register:hash"; const user={id:id(),username},salt=random(16),hash=await passwordHash(password,salt);
  stage="register:user-insert"; try{await env.DB.prepare("INSERT INTO users(id,username,password_hash,password_salt) VALUES(?,?,?,?)").bind(user.id,user.username,hash,salt).run();}catch(e){console.error("VideoLand registration insert failed",e?.message||String(e));return json({error:"Could not create this account. Try another username."},409);}
  stage="register:session"; const token=await issueSession(user,env); return json({token,user},201);
 }
 if(path==="/api/auth/login"&&request.method==="POST"){
  const d=await body(request),username=String(d.username||"").trim(),password=String(d.password||"");
  const row=await env.DB.prepare("SELECT id,username,password_hash,password_salt FROM users WHERE username=? COLLATE NOCASE AND status='active'").bind(username).first();
  if(!row||await passwordHash(password,row.password_salt)!==row.password_hash)return json({error:"Username or password is incorrect."},401);
  const user={id:row.id,username:row.username};return json({token:await issueSession(user,env),user});
 }
 const user=await auth(request,env);
 if(path==="/api/auth/me"&&request.method==="GET")return user?json({user}):json({error:"Not signed in."},401);
 if(path==="/api/auth/logout"&&request.method==="POST"){const t=(request.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");if(t)await env.DB.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await digest(t)).run();return json({ok:true});}
 if(!user)return json({error:"Sign in to continue."},401);
 if(path==="/api/dm/conversations"&&request.method==="GET"){
  const rows=await env.DB.prepare("SELECT c.id,c.status,c.created_at,u.username AS other_username,u.id AS other_user_id,(SELECT body FROM messages m WHERE m.conversation_id=c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message,(SELECT created_at FROM messages m WHERE m.conversation_id=c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_at FROM conversations c JOIN conversation_members mine ON mine.conversation_id=c.id AND mine.user_id=? JOIN conversation_members other ON other.conversation_id=c.id AND other.user_id<>? JOIN users u ON u.id=other.user_id ORDER BY COALESCE(last_message_at,c.created_at) DESC LIMIT 100").bind(user.id,user.id).all();
  return json({conversations:rows.results||[]});
 }
 if(path==="/api/dm/requests"&&request.method==="GET"){
  const rows=await env.DB.prepare("SELECT c.id,c.created_at,u.username AS from_username FROM conversations c JOIN conversation_members mine ON mine.conversation_id=c.id AND mine.user_id=? JOIN conversation_members sender ON sender.conversation_id=c.id AND sender.user_id=c.created_by JOIN users u ON u.id=sender.user_id WHERE c.status='pending' AND c.created_by<>? ORDER BY c.created_at DESC LIMIT 50").bind(user.id,user.id).all();
  return json({requests:rows.results||[]});
 }
 if(path==="/api/dm/conversations"&&request.method==="POST"){
  const d=await body(request),targetName=String(d.username||"").trim(),target=await env.DB.prepare("SELECT id,username FROM users WHERE username=? COLLATE NOCASE AND status='active'").bind(targetName).first();
  if(!target)return json({error:"No VideoLand user found with that username."},404);
  if(target.id===user.id)return json({error:"You cannot message yourself."},400);
  const blocked=await env.DB.prepare("SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)").bind(user.id,target.id,target.id,user.id).first();
  if(blocked)return json({error:"This conversation is unavailable."},403);
  const existing=await env.DB.prepare("SELECT c.id,c.status FROM conversations c JOIN conversation_members a ON a.conversation_id=c.id AND a.user_id=? JOIN conversation_members b ON b.conversation_id=c.id AND b.user_id=? LIMIT 1").bind(user.id,target.id).first();
  if(existing)return json({conversation:existing,existing:true});
  const cid=id();
  await env.DB.batch([env.DB.prepare("INSERT INTO conversations(id,created_by,status) VALUES(?,?,'pending')").bind(cid,user.id),env.DB.prepare("INSERT INTO conversation_members(conversation_id,user_id) VALUES(?,?)").bind(cid,user.id),env.DB.prepare("INSERT INTO conversation_members(conversation_id,user_id) VALUES(?,?)").bind(cid,target.id)]);
  return json({conversation:{id:cid,status:"pending",other_username:target.username},message:"Message request sent. They must accept before chatting."},201);
 }
 const accept=path.match(/^\/api\/dm\/conversations\/([0-9a-f-]+)\/accept$/i);
 if(accept&&request.method==="POST"){
  const c=await env.DB.prepare("SELECT c.id,c.created_by FROM conversations c JOIN conversation_members m ON m.conversation_id=c.id WHERE c.id=? AND m.user_id=? AND c.status='pending'").bind(accept[1],user.id).first();
  if(!c||c.created_by===user.id)return json({error:"Request not found."},404);
  await env.DB.prepare("UPDATE conversations SET status='accepted' WHERE id=?").bind(c.id).run();return json({ok:true});
 }
 const mm=path.match(/^\/api\/dm\/conversations\/([0-9a-f-]+)\/messages$/i);
 if(mm){
  const cid=mm[1],c=await env.DB.prepare("SELECT c.id,c.status FROM conversations c JOIN conversation_members m ON m.conversation_id=c.id WHERE c.id=? AND m.user_id=?").bind(cid,user.id).first();
  if(!c)return json({error:"Conversation not found."},404);
  if(c.status!=="accepted")return json({error:"This message request must be accepted before messages can be viewed or sent."},403);
  if(request.method==="GET"){const rows=await env.DB.prepare("SELECT id,sender_id,body,created_at FROM messages WHERE conversation_id=? ORDER BY created_at DESC LIMIT 100").bind(cid).all();return json({messages:(rows.results||[]).reverse()});}
  if(request.method==="POST"){const d=await body(request),message=String(d.message||"").trim();if(!message||message.length>4000)return json({error:"Messages must be 1–4000 characters."},400);const mid=id();await env.DB.prepare("INSERT INTO messages(id,conversation_id,sender_id,body) VALUES(?,?,?,?)").bind(mid,cid,user.id,message).run();return json({message:{id:mid,sender_id:user.id,body:message,created_at:new Date().toISOString()}},201);}
 }
 const block=path.match(/^\/api\/users\/([a-zA-Z0-9_]{3,24})\/block$/);
 if(block&&request.method==="POST"){const target=await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE").bind(block[1]).first();if(!target||target.id===user.id)return json({error:"User not found."},404);await env.DB.prepare("INSERT OR IGNORE INTO blocks(blocker_id,blocked_id) VALUES(?,?)").bind(user.id,target.id).run();return json({ok:true});}
 return json({error:"Not found."},404);
}
export default {async fetch(request,env){const headers=cors(request);try{const response=await handle(request,env);const out=new Response(response.body,response);for(const [k,v] of Object.entries(headers))out.headers.set(k,v);out.headers.set("x-content-type-options","nosniff");out.headers.set("referrer-policy","no-referrer");return out;}catch(e){console.error("VideoLand API exception",JSON.stringify({stage,path:new URL(request.url).pathname,method:request.method,message:e?.message||String(e),stack:e?.stack||""}));return json({error:"The service could not complete that request."},500,headers);}}};
