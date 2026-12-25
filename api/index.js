const express = require("express");
const cors = require("cors");
const crypto = require("node:crypto");
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner");
const { Pool } = require("pg");
const { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } = require("@aws-sdk/client-s3");

const app = express();
app.set("trust proxy", 1);
app.use(express.json({limit:"32kb"}));
const allowed = new Set(["https://videoland.onrender.com","https://videoland-635.pages.dev"]);
app.use(cors({origin(origin,cb){cb(null,!origin||allowed.has(origin));},methods:["GET","POST","PUT","OPTIONS"],allowedHeaders:["content-type","authorization"]}));
const pool = new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},max:5,idleTimeoutMillis:30000,connectionTimeoutMillis:10000});
const random = (n=32)=>crypto.randomBytes(n).toString("base64url");
const digest = value=>crypto.createHash("sha256").update(value).digest("hex");
const passwordHash = (password,salt)=>new Promise((resolve,reject)=>crypto.pbkdf2(password,Buffer.from(salt,"base64url"),210000,32,"sha256",(e,b)=>e?reject(e):resolve(b.toString("base64"))));
const now = ()=>new Date();
const home = "https://videoland.onrender.com";
const callback = process.env.GITHUB_CALLBACK_URL || "https://videoland-api.qzzszkeeu8is.workers.dev/api/auth/github/callback";
const githubRedirect = code => {const u=new URL(home);u.searchParams.set("github_error",code);return u.toString();};
async function currentUser(req){const token=(req.get("authorization")||"").replace(/^Bearer\s+/i,"");if(!token)return null;const r=await pool.query("SELECT u.id,u.username FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.status='active'",[digest(token)]);return r.rows[0]||null;}
async function issueSession(user){const token=random();await pool.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '30 days')",[digest(token),user.id]);return token;}
async function foxidProfile(accessToken){const r=await fetch("https://foxid-api.onrender.com/api/v1/accounts/me",{headers:{authorization:"Bearer "+accessToken}});if(!r.ok)return null;const d=await r.json().catch(()=>null);return d&&d.id!=null&&d.username?{id:String(d.id),username:String(d.username)}:null;}
app.get(["/health","/api/health"],async(_req,res)=>{try{await pool.query("SELECT 1");res.json({ok:true,service:"VideoLand API",database:"Neon PostgreSQL"});}catch(e){console.error("health",e);res.status(503).json({ok:false,database:"unavailable"});}});
app.post("/api/auth/register",async(req,res)=>{try{const username=String(req.body.username||"").trim(),password=String(req.body.password||"");if(!/^[a-zA-Z0-9_]{3,24}$/.test(username))return res.status(400).json({error:"Username must be 3–24 letters, numbers, or underscores."});if(password.length<10||password.length>128)return res.status(400).json({error:"Password must be 10–128 characters."});const exists=await pool.query("SELECT id FROM users WHERE lower(username)=lower($1)",[username]);if(exists.rowCount)return res.status(409).json({error:"That username is already taken."});const user={id:crypto.randomUUID(),username},salt=random(16),hash=await passwordHash(password,salt);await pool.query("INSERT INTO users(id,username,password_hash,password_salt) VALUES($1,$2,$3,$4)",[user.id,user.username,hash,salt]);res.status(201).json({token:await issueSession(user),user});}catch(e){console.error("register",e);res.status(500).json({error:"Could not create this account."});}});
app.post("/api/auth/login",async(req,res)=>{try{const username=String(req.body.username||"").trim(),password=String(req.body.password||"");const r=await pool.query("SELECT id,username,password_hash,password_salt FROM users WHERE lower(username)=lower($1) AND status='active'",[username]);const row=r.rows[0];if(!row||await passwordHash(password,row.password_salt)!==row.password_hash)return res.status(401).json({error:"Username or password is incorrect."});const user={id:row.id,username:row.username};res.json({token:await issueSession(user),user});}catch(e){console.error("login",e);res.status(500).json({error:"The service could not complete that request."});}});
app.get("/api/auth/me",async(req,res)=>{try{const user=await currentUser(req);res.status(user?200:401).json(user?{user}:{error:"Not signed in."});}catch(e){console.error("me",e);res.status(500).json({error:"The service could not complete that request."});}});
app.post("/api/auth/logout",async(req,res)=>{try{const token=(req.get("authorization")||"").replace(/^Bearer\s+/i,"");if(token)await pool.query("DELETE FROM sessions WHERE token_hash=$1",[digest(token)]);res.json({ok:true});}catch(e){console.error("logout",e);res.status(500).json({error:"Logout failed."});}});
app.post("/api/auth/foxid",async(req,res)=>{try{const accessToken=String(req.body.access_token||"");if(!accessToken||accessToken.length>8192)return res.status(400).json({error:"A valid FoxID access token is required."});const profile=await foxidProfile(accessToken);if(!profile)return res.status(401).json({error:"FoxID rejected this sign-in. Please sign in again."});if(req.body.link===true){const local=await currentUser(req);if(!local)return res.status(401).json({error:"Sign in to your existing VideoLand account first, then link FoxID."});const mapped=await pool.query("SELECT user_id FROM foxid_identities WHERE foxid_account_id=$1",[profile.id]);if(mapped.rowCount&&mapped.rows[0].user_id!==local.id)return res.status(409).json({error:"This FoxID account is already linked to another VideoLand account."});await pool.query("INSERT INTO foxid_identities(foxid_account_id,user_id,foxid_username) VALUES($1,$2,$3) ON CONFLICT(foxid_account_id) DO NOTHING",[profile.id,local.id,profile.username]);return res.json({ok:true,linked:true,user:local});}const mapped=await pool.query("SELECT u.id,u.username FROM foxid_identities x JOIN users u ON u.id=x.user_id WHERE x.foxid_account_id=$1 AND u.status='active'",[profile.id]);if(mapped.rowCount){const user=mapped.rows[0];return res.json({token:await issueSession(user),user});}const username=profile.username.trim();if(!/^[a-zA-Z0-9_]{3,24}$/.test(username))return res.status(400).json({error:"Your FoxID username cannot be used as a VideoLand username."});const taken=await pool.query("SELECT id FROM users WHERE lower(username)=lower($1)",[username]);if(taken.rowCount)return res.status(409).json({error:"A VideoLand account already uses this username. Sign in to that account first, then choose Continue with FoxID to link it."});const user={id:crypto.randomUUID(),username},salt=random(16),hash=await passwordHash(random(48),salt);await pool.query("INSERT INTO users(id,username,password_hash,password_salt) VALUES($1,$2,$3,$4)",[user.id,user.username,hash,salt]);await pool.query("INSERT INTO foxid_identities(foxid_account_id,user_id,foxid_username) VALUES($1,$2,$3)",[profile.id,user.id,profile.username]);res.status(201).json({token:await issueSession(user),user});}catch(e){console.error("foxid",e);res.status(500).json({error:"The service could not complete that request."});}});
app.post("/api/auth/github/start",async(req,res)=>{try{if(!process.env.GITHUB_CLIENT_SECRET)return res.status(503).json({error:"GitHub sign-in is not configured on the new API yet."});const link=req.body.link===true,local=link?await currentUser(req):null;if(link&&!local)return res.status(401).json({error:"Sign in to VideoLand first, then link GitHub."});const state=random(),expires=new Date(Date.now()+10*60*1000);await pool.query("DELETE FROM github_oauth_states WHERE expires_at<=now()");await pool.query("INSERT INTO github_oauth_states(state_hash,user_id,expires_at) VALUES($1,$2,$3)",[digest(state),local?.id||null,expires]);const u=new URL("https://github.com/login/oauth/authorize");u.searchParams.set("client_id",process.env.GITHUB_CLIENT_ID||"Ov23limqTXZrxRDS21jU");u.searchParams.set("redirect_uri",process.env.GITHUB_CALLBACK_URL||home+"/api/auth/github/callback");u.searchParams.set("scope","read:user");u.searchParams.set("state",state);res.json({url:u.toString()});}catch(e){console.error("github start",e);res.status(500).json({error:"Could not start GitHub sign-in."});}});
app.get("/api/auth/github/callback",async(req,res)=>{try{const {state,code}=req.query;if(req.query.error)return res.redirect(githubRedirect("cancelled"));if(!state||!code)return res.redirect(githubRedirect("invalid_callback"));const sr=await pool.query("SELECT user_id FROM github_oauth_states WHERE state_hash=$1 AND expires_at>now()",[digest(String(state))]);if(!sr.rowCount)return res.redirect(githubRedirect("expired_state"));await pool.query("DELETE FROM github_oauth_states WHERE state_hash=$1",[digest(String(state))]);const tr=await fetch("https://github.com/login/oauth/access_token",{method:"POST",headers:{accept:"application/json","content-type":"application/json"},body:JSON.stringify({client_id:process.env.GITHUB_CLIENT_ID||"Ov23limqTXZrxRDS21jU",client_secret:process.env.GITHUB_CLIENT_SECRET,code:String(code),redirect_uri:process.env.GITHUB_CALLBACK_URL||home+"/api/auth/github/callback"})});const td=await tr.json().catch(()=>null);if(!tr.ok||!td?.access_token)return res.redirect(githubRedirect("token_exchange_failed"));const pr=await fetch("https://api.github.com/user",{headers:{authorization:"Bearer "+td.access_token,accept:"application/vnd.github+json","x-github-api-version":"2022-11-28","user-agent":"VideoLand"}});const profile=await pr.json().catch(()=>null);if(!pr.ok||!profile?.id||!profile?.login)return res.redirect(githubRedirect("profile_failed"));const gid=String(profile.id),login=String(profile.login).slice(0,80);let user;if(sr.rows[0].user_id){const ur=await pool.query("SELECT id,username FROM users WHERE id=$1 AND status='active'",[sr.rows[0].user_id]);user=ur.rows[0];if(!user)return res.redirect(githubRedirect("link_session_expired"));const existing=await pool.query("SELECT user_id FROM github_identities WHERE github_user_id=$1",[gid]);if(existing.rowCount&&existing.rows[0].user_id!==user.id)return res.redirect(githubRedirect("already_linked"));const other=await pool.query("SELECT github_user_id FROM github_identities WHERE user_id=$1",[user.id]);if(other.rowCount&&other.rows[0].github_user_id!==gid)return res.redirect(githubRedirect("account_already_has_github"));await pool.query("INSERT INTO github_identities(github_user_id,user_id,github_login) VALUES($1,$2,$3) ON CONFLICT(github_user_id) DO NOTHING",[gid,user.id,login]);}else{const mapped=await pool.query("SELECT u.id,u.username FROM github_identities g JOIN users u ON u.id=g.user_id WHERE g.github_user_id=$1 AND u.status='active'",[gid]);user=mapped.rows[0];if(!user){let base=login.replace(/[^a-zA-Z0-9_]/g,"_").slice(0,18);if(base.length<3)base="githubuser";let username=base;for(let i=0;i<8;i++){const t=await pool.query("SELECT id FROM users WHERE lower(username)=lower($1)",[username]);if(!t.rowCount)break;username=base.slice(0,18)+"_"+random(4).replace(/[^a-zA-Z0-9]/g,"").slice(0,4);}if((await pool.query("SELECT id FROM users WHERE lower(username)=lower($1)",[username])).rowCount)return res.redirect(githubRedirect("username_unavailable"));user={id:crypto.randomUUID(),username};const salt=random(16),hash=await passwordHash(random(48),salt);await pool.query("INSERT INTO users(id,username,password_hash,password_salt) VALUES($1,$2,$3,$4)",[user.id,user.username,hash,salt]);await pool.query("INSERT INTO github_identities(github_user_id,user_id,github_login) VALUES($1,$2,$3)",[gid,user.id,login]);}}const oneTime=random();await pool.query("INSERT INTO github_oauth_codes(code_hash,user_id,expires_at) VALUES($1,$2,now()+interval '2 minutes')",[digest(oneTime),user.id]);const u=new URL(home);u.searchParams.set("github_code",oneTime);res.redirect(u.toString());}catch(e){console.error("github callback",e);res.redirect(githubRedirect("callback_failed"));}});
app.post("/api/auth/github/exchange",async(req,res)=>{try{const code=String(req.body.code||"");if(code.length<20||code.length>200)return res.status(400).json({error:"Invalid or expired GitHub sign-in code."});const r=await pool.query("DELETE FROM github_oauth_codes WHERE code_hash=$1 AND expires_at>now() RETURNING user_id",[digest(code)]);if(!r.rowCount)return res.status(401).json({error:"This GitHub sign-in link has expired or was already used. Please try again."});const u=await pool.query("SELECT id,username FROM users WHERE id=$1 AND status='active'",[r.rows[0].user_id]);if(!u.rowCount)return res.status(401).json({error:"VideoLand account is unavailable."});const user=u.rows[0];res.json({token:await issueSession(user),user});}catch(e){console.error("github exchange",e);res.status(500).json({error:"GitHub sign-in could not be completed."});}});
app.use(async(req,res,next)=>{try{req.vlUser=await currentUser(req);if(!req.vlUser)return res.status(401).json({error:"Sign in to continue."});next();}catch(e){console.error("auth middleware",e);res.status(500).json({error:"Authentication failed."});}});
app.get("/api/dm/conversations",async(req,res)=>{try{const q=await pool.query("SELECT c.id,c.status,c.created_at,u.username AS other_username,u.id AS other_user_id,(SELECT body FROM messages m WHERE m.conversation_id=c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message,(SELECT created_at FROM messages m WHERE m.conversation_id=c.id ORDER BY m.created_at DESC LIMIT 1) AS last_message_at FROM conversations c JOIN conversation_members mine ON mine.conversation_id=c.id AND mine.user_id=$1 JOIN conversation_members other ON other.conversation_id=c.id AND other.user_id<>$1 JOIN users u ON u.id=other.user_id ORDER BY COALESCE((SELECT max(m.created_at) FROM messages m WHERE m.conversation_id=c.id),c.created_at) DESC LIMIT 100",[req.vlUser.id]);res.json({conversations:q.rows});}catch(e){console.error("conversations",e);res.status(500).json({error:"Could not load conversations."});}});
app.get("/api/dm/requests",async(req,res)=>{try{const q=await pool.query("SELECT c.id,c.created_at,u.username AS from_username FROM conversations c JOIN conversation_members mine ON mine.conversation_id=c.id AND mine.user_id=$1 JOIN conversation_members sender ON sender.conversation_id=c.id AND sender.user_id=c.created_by JOIN users u ON u.id=sender.user_id WHERE c.status='pending' AND c.created_by<>$1 ORDER BY c.created_at DESC LIMIT 50",[req.vlUser.id]);res.json({requests:q.rows});}catch(e){console.error("requests",e);res.status(500).json({error:"Could not load requests."});}});
app.post("/api/dm/conversations",async(req,res)=>{const client=await pool.connect();try{const name=String(req.body.username||"").trim(),t=await client.query("SELECT id,username FROM users WHERE lower(username)=lower($1) AND status='active'",[name]);const target=t.rows[0];if(!target)return res.status(404).json({error:"No VideoLand user found with that username."});if(target.id===req.vlUser.id)return res.status(400).json({error:"You cannot message yourself."});const b=await client.query("SELECT 1 FROM blocks WHERE (blocker_id=$1 AND blocked_id=$2) OR (blocker_id=$2 AND blocked_id=$1)",[req.vlUser.id,target.id]);if(b.rowCount)return res.status(403).json({error:"This conversation is unavailable."});const ex=await client.query("SELECT c.id,c.status FROM conversations c JOIN conversation_members a ON a.conversation_id=c.id AND a.user_id=$1 JOIN conversation_members z ON z.conversation_id=c.id AND z.user_id=$2 LIMIT 1",[req.vlUser.id,target.id]);if(ex.rowCount)return res.json({conversation:ex.rows[0],existing:true});const cid=crypto.randomUUID();await client.query("BEGIN");await client.query("INSERT INTO conversations(id,created_by,status) VALUES($1,$2,'pending')",[cid,req.vlUser.id]);await client.query("INSERT INTO conversation_members(conversation_id,user_id) VALUES($1,$2),($1,$3)",[cid,req.vlUser.id,target.id]);await client.query("COMMIT");res.status(201).json({conversation:{id:cid,status:"pending",other_username:target.username},message:"Message request sent. They must accept before chatting."});}catch(e){await client.query("ROLLBACK");console.error("new conversation",e);res.status(500).json({error:"Could not create conversation."});}finally{client.release();}});
app.post("/api/dm/conversations/:id/accept",async(req,res)=>{try{const q=await pool.query("SELECT c.id,c.created_by FROM conversations c JOIN conversation_members m ON m.conversation_id=c.id WHERE c.id=$1 AND m.user_id=$2 AND c.status='pending'",[req.params.id,req.vlUser.id]);if(!q.rowCount||q.rows[0].created_by===req.vlUser.id)return res.status(404).json({error:"Request not found."});await pool.query("UPDATE conversations SET status='accepted' WHERE id=$1",[req.params.id]);res.json({ok:true});}catch(e){console.error("accept",e);res.status(500).json({error:"Could not accept request."});}});
app.get("/api/dm/conversations/:id/messages",async(req,res)=>{try{const c=await pool.query("SELECT c.id,c.status FROM conversations c JOIN conversation_members m ON m.conversation_id=c.id WHERE c.id=$1 AND m.user_id=$2",[req.params.id,req.vlUser.id]);if(!c.rowCount)return res.status(404).json({error:"Conversation not found."});if(c.rows[0].status!=="accepted")return res.status(403).json({error:"This message request must be accepted before messages can be viewed or sent."});const m=await pool.query("SELECT id,sender_id,body,created_at FROM messages WHERE conversation_id=$1 ORDER BY created_at DESC LIMIT 100",[req.params.id]);res.json({messages:m.rows.reverse()});}catch(e){console.error("messages get",e);res.status(500).json({error:"Could not load messages."});}});
app.post("/api/dm/conversations/:id/messages",async(req,res)=>{try{const c=await pool.query("SELECT c.id,c.status FROM conversations c JOIN conversation_members m ON m.conversation_id=c.id WHERE c.id=$1 AND m.user_id=$2",[req.params.id,req.vlUser.id]);if(!c.rowCount)return res.status(404).json({error:"Conversation not found."});if(c.rows[0].status!=="accepted")return res.status(403).json({error:"This message request must be accepted before messages can be viewed or sent."});const message=String(req.body.message||"").trim();if(!message||message.length>4000)return res.status(400).json({error:"Messages must be 1–4000 characters."});const id=crypto.randomUUID(),q=await pool.query("INSERT INTO messages(id,conversation_id,sender_id,body) VALUES($1,$2,$3,$4) RETURNING id,sender_id,body,created_at",[id,req.params.id,req.vlUser.id,message]);res.status(201).json({message:q.rows[0]});}catch(e){console.error("messages post",e);res.status(500).json({error:"Could not send message."});}});
app.post("/api/users/:username/block",async(req,res)=>{try{const t=await pool.query("SELECT id FROM users WHERE lower(username)=lower($1)",[req.params.username]);if(!t.rowCount||t.rows[0].id===req.vlUser.id)return res.status(404).json({error:"User not found."});await pool.query("INSERT INTO blocks(blocker_id,blocked_id) VALUES($1,$2) ON CONFLICT DO NOTHING",[req.vlUser.id,t.rows[0].id]);res.json({ok:true});}catch(e){console.error("block",e);res.status(500).json({error:"Could not block user."});}});

const MEDIA_BUCKET = process.env.VIDEOLAND_MEDIA_BUCKET || "videoland-media";
const mediaClient = () => {
  if (!process.env.AWS_ACCESS_KEY_ID || !process.env.AWS_SECRET_ACCESS_KEY) return null;
  return new S3Client({
    region: process.env.AWS_REGION || "eu-central-1",
    endpoint: process.env.AWS_ENDPOINT_URL_S3 || "https://br-red-darkness-bhchi59o.storage.c-10.eu-central-1.aws.neon.tech",
    forcePathStyle: true,
    credentials: { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY }
  });
};
const allowedMedia = new Set(["image/jpeg","image/png","image/webp","image/gif","video/mp4","video/webm","video/quicktime"]);
const maxMediaBytes = type => type.startsWith("image/") ? 8 * 1024 * 1024 : 30 * 1024 * 1024;
const durationLimit = kind => kind === "post" ? 20 : 60;
app.post("/api/media/upload-url", async (req,res) => {
  try {
    if(!mediaClient()) return res.status(503).json({error:"Media storage is not configured yet. Add the Neon storage credentials to the Render API environment."});
    const kind=String(req.body.kind||"post"), contentType=String(req.body.contentType||"").toLowerCase();
    const size=Number(req.body.size||0), duration=req.body.duration==null?null:Number(req.body.duration);
    if(!["post","story","reel"].includes(kind)) return res.status(400).json({error:"Invalid content type."});
    if(!allowedMedia.has(contentType)) return res.status(400).json({error:"Use a JPG, PNG, WebP, GIF, MP4, WebM, or MOV file."});
    if(!Number.isFinite(size)||size<=0||size>maxMediaBytes(contentType)) return res.status(400).json({error:contentType.startsWith("image/")?"Images must be 8 MB or smaller.":"Videos must be 30 MB or smaller."});
    if(contentType.startsWith("video/")&&(!Number.isFinite(duration)||duration<=0||duration>durationLimit(kind))) return res.status(400).json({error:"Video is too long. Maximum duration: "+durationLimit(kind)+" seconds."});
    if(contentType.startsWith("image/")&&duration!==null) return res.status(400).json({error:"Image duration must be empty."});
    const ext=({ "image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/gif":"gif","video/mp4":"mp4","video/webm":"webm","video/quicktime":"mov" })[contentType];
    const key=req.vlUser.id+"/"+kind+"/"+crypto.randomUUID()+"."+ext;
    res.json({key,maxBytes:maxMediaBytes(contentType)});
  } catch(e) { console.error("media upload-url",e); res.status(500).json({error:"Could not prepare media upload."}); }
});
app.put("/api/media/upload", express.raw({type:()=>true,limit:"30mb"}), async(req,res) => {
  try {
    const s3=mediaClient(), key=String(req.query.key||""), contentType=String(req.get("content-type")||"").toLowerCase();
    if(!s3) return res.status(503).json({error:"Media storage is not configured on the API."});
    if(!key.startsWith(req.vlUser.id+"/")||key.includes("..")||!allowedMedia.has(contentType)) return res.status(400).json({error:"Invalid upload target or media type."});
    if(!Buffer.isBuffer(req.body)||req.body.length===0||req.body.length>maxMediaBytes(contentType)) return res.status(400).json({error:"File is empty or exceeds the size limit."});
    await s3.send(new PutObjectCommand({Bucket:MEDIA_BUCKET,Key:key,Body:req.body,ContentType:contentType}));
    res.json({ok:true,key});
  } catch(e) { console.error("media upload",e); res.status(500).json({error:"Could not upload media to Neon storage."}); }
});
app.post("/api/social/posts", async (req,res) => {
  try {
    const s3=mediaClient();
    if(!s3) return res.status(503).json({error:"Media storage is not configured on the API."});
    const kind=String(req.body.kind||"post"), key=String(req.body.key||""), caption=String(req.body.caption||"").trim();
    const duration=req.body.duration==null?null:Number(req.body.duration);
    if(!["post","story","reel"].includes(kind)||!key.startsWith(req.vlUser.id+"/"+kind+"/")||key.includes("..")) return res.status(400).json({error:"Invalid media reference."});
    if(caption.length>1000) return res.status(400).json({error:"Caption must be 1000 characters or fewer."});
    const head=await s3.send(new HeadObjectCommand({Bucket:MEDIA_BUCKET,Key:key}));
    const mediaType=String(head.ContentType||"").toLowerCase(), size=Number(head.ContentLength||0);
    if(!allowedMedia.has(mediaType)||size<=0||size>maxMediaBytes(mediaType)) return res.status(400).json({error:"Uploaded media type or size is not allowed."});
    if(mediaType.startsWith("video/")&&(!Number.isFinite(duration)||duration<=0||duration>durationLimit(kind))) return res.status(400).json({error:"Video duration exceeds the allowed limit."});
    if(kind==="reel"&&!mediaType.startsWith("video/")) return res.status(400).json({error:"Short videos must be video files."});
    const id=crypto.randomUUID();
    const expires=kind==="story"?new Date(Date.now()+24*60*60*1000):null;
    const q=await pool.query("INSERT INTO social_posts(id,user_id,kind,caption,media_key,media_type,duration_seconds,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,kind,caption,media_type,duration_seconds,created_at,expires_at",[id,req.vlUser.id,kind,caption,key,mediaType,duration,expires]);
    res.status(201).json({post:q.rows[0]});
  } catch(e) { console.error("social create",e); res.status(500).json({error:"Could not publish this content. Make sure the upload completed."}); }
});
app.get("/api/social/feed", async (req,res) => {
  try {
    const s3=mediaClient();
    if(!s3) return res.status(503).json({error:"Media storage is not configured on the API."});
    const kind=String(req.query.kind||"post");
    if(!["post","story","reel"].includes(kind)) return res.status(400).json({error:"Invalid feed."});
    const q=await pool.query("SELECT p.id,p.user_id,u.username,p.kind,p.caption,p.media_key,p.media_type,p.duration_seconds,p.created_at,p.expires_at,(SELECT count(*)::int FROM social_likes l WHERE l.post_id=p.id) AS likes,(SELECT count(*)::int FROM social_comments c WHERE c.post_id=p.id) AS comments,EXISTS(SELECT 1 FROM social_likes l WHERE l.post_id=p.id AND l.user_id=$2) AS liked FROM social_posts p JOIN users u ON u.id=p.user_id WHERE p.kind=$1 AND (p.expires_at IS NULL OR p.expires_at>now()) ORDER BY p.created_at DESC LIMIT 60",[kind,req.vlUser.id]);
    const items=await Promise.all(q.rows.map(async p=>({...p,media_url:await getSignedUrl(s3,new GetObjectCommand({Bucket:MEDIA_BUCKET,Key:p.media_key}),{expiresIn:3600})})));
    res.json({items});
  } catch(e) { console.error("social feed",e); res.status(500).json({error:"Could not load this feed."}); }
});
app.post("/api/social/posts/:id/like", async(req,res) => {
  try {
    const exists=await pool.query("SELECT 1 FROM social_posts WHERE id=$1 AND (expires_at IS NULL OR expires_at>now())",[req.params.id]);
    if(!exists.rowCount) return res.status(404).json({error:"Post not found."});
    const removed=await pool.query("DELETE FROM social_likes WHERE post_id=$1 AND user_id=$2 RETURNING post_id",[req.params.id,req.vlUser.id]);
    if(!removed.rowCount) await pool.query("INSERT INTO social_likes(post_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING",[req.params.id,req.vlUser.id]);
    const count=await pool.query("SELECT count(*)::int AS likes FROM social_likes WHERE post_id=$1",[req.params.id]);
    res.json({liked:!removed.rowCount,likes:count.rows[0].likes});
  } catch(e) { console.error("social like",e); res.status(500).json({error:"Could not update like."}); }
});
app.get("/api/social/posts/:id/comments", async(req,res) => {
  try {
    const q=await pool.query("SELECT c.id,c.body,c.created_at,u.username FROM social_comments c JOIN users u ON u.id=c.user_id WHERE c.post_id=$1 ORDER BY c.created_at ASC LIMIT 100",[req.params.id]);
    res.json({comments:q.rows});
  } catch(e) { console.error("social comments",e); res.status(500).json({error:"Could not load comments."}); }
});
app.post("/api/social/posts/:id/comments", async(req,res) => {
  try {
    const body=String(req.body.body||"").trim();
    if(!body||body.length>1000) return res.status(400).json({error:"Comments must be 1–1000 characters."});
    const exists=await pool.query("SELECT 1 FROM social_posts WHERE id=$1 AND (expires_at IS NULL OR expires_at>now())",[req.params.id]);
    if(!exists.rowCount) return res.status(404).json({error:"Post not found."});
    const q=await pool.query("INSERT INTO social_comments(id,post_id,user_id,body) VALUES($1,$2,$3,$4) RETURNING id,body,created_at",[crypto.randomUUID(),req.params.id,req.vlUser.id,body]);
    res.status(201).json({comment:{...q.rows[0],username:req.vlUser.username}});
  } catch(e) { console.error("social comment create",e); res.status(500).json({error:"Could not add comment."}); }
});
app.delete("/api/social/posts/:id", async(req,res) => {
  try {
    const q=await pool.query("DELETE FROM social_posts WHERE id=$1 AND user_id=$2 RETURNING media_key",[req.params.id,req.vlUser.id]);
    if(!q.rowCount) return res.status(404).json({error:"Post not found."});
    const s3=mediaClient(); if(s3) await s3.send(new DeleteObjectCommand({Bucket:MEDIA_BUCKET,Key:q.rows[0].media_key})).catch(e=>console.error("media delete",e));
    res.json({ok:true});
  } catch(e) { console.error("social delete",e); res.status(500).json({error:"Could not delete this post."}); }
});

app.use((err,_req,res,_next)=>{console.error("unhandled",err);res.status(500).json({error:"The service could not complete that request."});});
const port=Number(process.env.PORT||3000);
app.listen(port,"0.0.0.0",()=>console.log("VideoLand Neon API listening on",port));
process.on("SIGTERM",async()=>{await pool.end();process.exit(0);});
