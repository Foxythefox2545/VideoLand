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
async function foxidProfile(accessToken){
 const response=await fetch("https://foxid-api.onrender.com/api/v1/accounts/me",{headers:{authorization:"Bearer "+accessToken}});
 if(!response.ok)return null;
 const data=await response.json().catch(()=>null);
 return data&&data.id!=null&&data.username?{id:String(data.id),username:String(data.username)}:null;
}

const GITHUB_CLIENT_ID = "Ov23limqTXZrxRDS21jU";
const GITHUB_CALLBACK = "https://videoland-api.qzzszkeeu8is.workers.dev/api/auth/github/callback";
const VIDEOLAND_HOME = "https://videoland.onrender.com";
function githubRedirect(code){
 const target=new URL(VIDEOLAND_HOME);
 if(code)target.searchParams.set("github_error",code);
 return Response.redirect(target.toString(),302);
}
async function githubCallback(request,env){
 const url=new URL(request.url),state=url.searchParams.get("state"),code=url.searchParams.get("code");
 if(url.searchParams.has("error"))return githubRedirect("cancelled");
 if(!state||!code)return githubRedirect("invalid_callback");
 const stateRow=await env.DB.prepare("SELECT user_id FROM github_oauth_states WHERE state_hash=? AND expires_at>?").bind(await digest(state),new Date().toISOString()).first();
 if(!stateRow)return githubRedirect("expired_state");
 await env.DB.prepare("DELETE FROM github_oauth_states WHERE state_hash=?").bind(await digest(state)).run();
 const tokenResponse=await fetch("https://github.com/login/oauth/access_token",{
  method:"POST",headers:{"accept":"application/json","content-type":"application/json"},
  body:JSON.stringify({client_id:GITHUB_CLIENT_ID,client_secret:env.GITHUB_CLIENT_SECRET,code,redirect_uri:GITHUB_CALLBACK})
 });
 const tokenData=await tokenResponse.json().catch(()=>null);
 if(!tokenResponse.ok||!tokenData?.access_token)return githubRedirect("token_exchange_failed");
 const profileResponse=await fetch("https://api.github.com/user",{
  headers:{authorization:"Bearer "+tokenData.access_token,accept:"application/vnd.github+json","x-github-api-version":"2022-11-28","user-agent":"VideoLand"}
 });
 const profile=await profileResponse.json().catch(()=>null);
 if(!profileResponse.ok||!profile?.id||!profile?.login)return githubRedirect("profile_failed");
 const githubId=String(profile.id),githubLogin=String(profile.login).slice(0,80);
 let user;
 if(stateRow.user_id){
  user=await env.DB.prepare("SELECT id,username FROM users WHERE id=? AND status='active'").bind(stateRow.user_id).first();
  if(!user)return githubRedirect("link_session_expired");
  const existing=await env.DB.prepare("SELECT user_id FROM github_identities WHERE github_user_id=?").bind(githubId).first();
  if(existing&&existing.user_id!==user.id)return githubRedirect("already_linked");
  const other=await env.DB.prepare("SELECT github_user_id FROM github_identities WHERE user_id=?").bind(user.id).first();
  if(other&&other.github_user_id!==githubId)return githubRedirect("account_already_has_github");
  await env.DB.prepare("INSERT OR IGNORE INTO github_identities(github_user_id,user_id,github_login) VALUES(?,?,?)").bind(githubId,user.id,githubLogin).run();
 }else{
  const mapped=await env.DB.prepare("SELECT u.id,u.username FROM github_identities g JOIN users u ON u.id=g.user_id WHERE g.github_user_id=? AND u.status='active'").bind(githubId).first();
  if(mapped)user=mapped;
  else{
   let base=githubLogin.replace(/[^a-zA-Z0-9_]/g,"_").slice(0,18);
   if(base.length<3)base="githubuser";
   let username=base;
   for(let i=0;i<8;i++){
    const taken=await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE").bind(username).first();
    if(!taken)break;
    username=base.slice(0,18)+"_"+random(4).replace(/[^a-zA-Z0-9]/g,"").slice(0,4);
   }
   if(await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE").bind(username).first())return githubRedirect("username_unavailable");
   user={id:id(),username};
   const salt=random(16),hash=await passwordHash(random(48),salt);
   await env.DB.prepare("INSERT INTO users(id,username,password_hash,password_salt) VALUES(?,?,?,?)").bind(user.id,user.username,hash,salt).run();
   await env.DB.prepare("INSERT INTO github_identities(github_user_id,user_id,github_login) VALUES(?,?,?)").bind(githubId,user.id,githubLogin).run();
  }
 }
 const exchangeCode=random(32);
 await env.DB.prepare("INSERT INTO github_oauth_codes(code_hash,user_id,expires_at) VALUES(?,?,?)").bind(await digest(exchangeCode),user.id,new Date(Date.now()+2*60*1000).toISOString()).run();
 const target=new URL(VIDEOLAND_HOME);target.searchParams.set("github_code",exchangeCode);
 return Response.redirect(target.toString(),302);
}

async function handle(request,env){
 
 const url=new URL(request.url),path=url.pathname;
 if(request.method==="OPTIONS")return new Response(null,{status:204});
 if(path==="/health"||path==="/api/health")return json({ok:true,service:"VideoLand API",database:"connected"});
 if(path==="/api/auth/github/start"&&request.method==="POST"){
  if(!env.GITHUB_CLIENT_SECRET)return json({error:"GitHub sign-in is not configured yet. Add the GitHub OAuth client secret in Cloudflare."},503);
  const d=await body(request),link=d.link===true;
  const local=link?await auth(request,env):null;
  if(link&&!local)return json({error:"Sign in to VideoLand first, then link GitHub."},401);
  const state=random(32),expires=new Date(Date.now()+10*60*1000).toISOString();
  await env.DB.prepare("DELETE FROM github_oauth_states WHERE expires_at<=?").bind(new Date().toISOString()).run();
  await env.DB.prepare("INSERT INTO github_oauth_states(state_hash,user_id,expires_at) VALUES(?,?,?)").bind(await digest(state),local?.id||null,expires).run();
  const authorize=new URL("https://github.com/login/oauth/authorize");
  authorize.searchParams.set("client_id",GITHUB_CLIENT_ID);
  authorize.searchParams.set("redirect_uri",GITHUB_CALLBACK);
  authorize.searchParams.set("scope","read:user");
  authorize.searchParams.set("state",state);
  return json({url:authorize.toString()});
 }
 if(path==="/api/auth/github/callback"&&request.method==="GET")return await githubCallback(request,env);
 if(path==="/api/auth/github/exchange"&&request.method==="POST"){
  const d=await body(request),code=String(d.code||"");
  if(code.length<20||code.length>200)return json({error:"Invalid or expired GitHub sign-in code."},400);
  const row=await env.DB.prepare("DELETE FROM github_oauth_codes WHERE code_hash=? AND expires_at>? RETURNING user_id").bind(await digest(code),new Date().toISOString()).first();
  if(!row)return json({error:"This GitHub sign-in link has expired or was already used. Please try again."},401);
  const user=await env.DB.prepare("SELECT id,username FROM users WHERE id=? AND status='active'").bind(row.user_id).first();
  if(!user)return json({error:"VideoLand account is unavailable."},401);
  return json({token:await issueSession(user,env),user});
 }

 if(path==="/api/auth/register"&&request.method==="POST"){
  const d=await body(request),username=String(d.username||"").trim(),password=String(d.password||"");
  if(!/^[a-zA-Z0-9_]{3,24}$/.test(username))return json({error:"Username must be 3–24 letters, numbers, or underscores."},400);
  if(password.length<10||password.length>128)return json({error:"Password must be 10–128 characters."},400);
  if(await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE").bind(username).first())return json({error:"That username is already taken."},409);
  const user={id:id(),username},salt=random(16),hash=await passwordHash(password,salt);
  try{await env.DB.prepare("INSERT INTO users(id,username,password_hash,password_salt) VALUES(?,?,?,?)").bind(user.id,user.username,hash,salt).run();}catch(e){console.error("VideoLand registration insert failed",e?.message||String(e));return json({error:"Could not create this account. Try another username."},409);}
  const token=await issueSession(user,env); return json({token,user},201);
 }
 if(path==="/api/auth/foxid"&&request.method==="POST"){
  const d=await body(request),accessToken=String(d.access_token||"");
  if(!accessToken||accessToken.length>8192)return json({error:"A valid FoxID access token is required."},400);
  const profile=await foxidProfile(accessToken);
  if(!profile)return json({error:"FoxID rejected this sign-in. Please sign in again."},401);
  const link=d.link===true;
  if(link){
   const local=await auth(request,env);
   if(!local)return json({error:"Sign in to your existing VideoLand account first, then link FoxID."},401);
   const mapped=await env.DB.prepare("SELECT user_id FROM foxid_identities WHERE foxid_account_id=?").bind(profile.id).first();
   if(mapped&&mapped.user_id!==local.id)return json({error:"This FoxID account is already linked to another VideoLand account."},409);
   await env.DB.prepare("INSERT OR IGNORE INTO foxid_identities(foxid_account_id,user_id,foxid_username) VALUES(?,?,?)").bind(profile.id,local.id,profile.username).run();
   return json({ok:true,linked:true,user:local});
  }
  const mapped=await env.DB.prepare("SELECT u.id,u.username FROM foxid_identities x JOIN users u ON u.id=x.user_id WHERE x.foxid_account_id=? AND u.status='active'").bind(profile.id).first();
  if(mapped)return json({token:await issueSession(mapped,env),user:mapped});
  const username=profile.username.trim();
  if(!/^[a-zA-Z0-9_]{3,24}$/.test(username))return json({error:"Your FoxID username cannot be used as a VideoLand username."},400);
  if(await env.DB.prepare("SELECT id FROM users WHERE username=? COLLATE NOCASE").bind(username).first())return json({error:"A VideoLand account already uses this username. Sign in to that VideoLand account first, then choose Continue with FoxID to link it."},409);
  const user={id:id(),username},salt=random(16),unusablePassword=random(48),hash=await passwordHash(unusablePassword,salt);
  await env.DB.prepare("INSERT INTO users(id,username,password_hash,password_salt) VALUES(?,?,?,?)").bind(user.id,user.username,hash,salt).run();
  await env.DB.prepare("INSERT INTO foxid_identities(foxid_account_id,user_id,foxid_username) VALUES(?,?,?)").bind(profile.id,user.id,profile.username).run();
  return json({token:await issueSession(user,env),user},201);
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
export default {async fetch(request,env){const headers=cors(request);try{const response=await handle(request,env);const out=new Response(response.body,response);for(const [k,v] of Object.entries(headers))out.headers.set(k,v);out.headers.set("x-content-type-options","nosniff");out.headers.set("referrer-policy","no-referrer");return out;}catch(e){console.error("VideoLand API exception",JSON.stringify({path:new URL(request.url).pathname,method:request.method,message:e?.message||String(e),stack:e?.stack||""}));return json({error:"The service could not complete that request."},500,headers);}}};
