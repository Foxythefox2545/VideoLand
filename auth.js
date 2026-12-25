(() => {
  const API = "https://videoland-neon-api.onrender.com";
  const $ = id => document.getElementById(id);
  const dialog = $("authDialog"), dmDialog = $("dmDialog");
  if (!dialog || !dmDialog) return;
  let mode = "login", currentUser = null, activeConversation = null;
  let token = sessionStorage.getItem("videoland_token") || "";
  const setStatus = (message, kind="info") => { $("authStatus").textContent=message; $("authStatus").className="auth-status "+kind; };
  async function api(path, options={}) {
    const headers={"content-type":"application/json",...(options.headers||{})};
    if(token) headers.authorization="Bearer "+token;
    const response=await fetch(API+path,{...options,headers});
    const data=await response.json().catch(()=>({error:"Unexpected server response."}));
    if(!response.ok) throw new Error(data.error||"Request failed.");
    return data;
  }
  function updateProfile(){
    $("profileButton").textContent=currentUser?currentUser.username.slice(0,1).toUpperCase():"F";
    $("logoutButton").classList.toggle("hidden",!currentUser);
    if(currentUser){$("authTitle").textContent="You're signed in."; $("authSubtitle").textContent="@"+currentUser.username; setStatus("Your VideoLand account is connected.","info");}
  }
  function setMode(next){
    mode=next;const signup=mode==="signup";
    $("authTitle").textContent=signup?"Join VideoLand.":"Welcome back.";
    $("authSubtitle").textContent=signup?"Create your own space to save and share.":"Sign in to your VideoLand account.";
    $("loginTab").classList.toggle("active",!signup);$("signupTab").classList.toggle("active",signup);
    $("accountPassword").autocomplete=signup?"new-password":"current-password";
    $("accountSubmit").textContent=signup?"Create VideoLand account":"Sign in";
    if(!currentUser)setStatus("Your password is protected with a one-way password hash.","info");
  }
  $("authClose").onclick=()=>dialog.close();
  $("loginTab").onclick=()=>setMode("login");
  $("signupTab").onclick=()=>setMode("signup");
  const accountForm=$("accountForm");
  accountForm.noValidate=true;
  accountForm.addEventListener("submit",async e=>{
    e.preventDefault();
    const username=$("accountUsername").value.trim();
    const password=$("accountPassword").value;
    if(!/^[A-Za-z0-9_]{3,24}$/.test(username)){
      setStatus("Username must be 3–24 letters, numbers, or underscores.","error");
      $("accountUsername").focus();return;
    }
    if(password.length<10||password.length>128){
      setStatus("Password must be 10–128 characters.","error");
      $("accountPassword").focus();return;
    }
    const button=$("accountSubmit");
    button.disabled=true;
    setStatus(mode==="signup"?"Creating your account…":"Signing you in…","info");
    try{
      const data=await api(mode==="signup"?"/api/auth/register":"/api/auth/login",{
        method:"POST",body:JSON.stringify({username,password})
      });
      if(!data.token||!data.user)throw new Error("The server returned an incomplete sign-in response.");
      token=data.token;sessionStorage.setItem("videoland_token",token);
      currentUser=data.user;updateProfile();
      setStatus(mode==="signup"?"Your VideoLand account has been created.":"Welcome back, @"+currentUser.username+".","info");
      $("accountPassword").value="";
    }catch(err){
      setStatus(err.message||"Could not connect to VideoLand. Please try again.","error");
    }finally{button.disabled=false;}
  });
  $("logoutButton").onclick=async()=>{
    try{await api("/api/auth/logout",{method:"POST"});}catch{}
    token="";currentUser=null;sessionStorage.removeItem("videoland_token");updateProfile();setStatus("You have signed out.","info");
  };
  async function requireLogin(){
    if(currentUser)return true;
    dialog.showModal();setMode("login");setStatus("Sign in to use direct messages.","info");return false;
  }
  function dmStatus(message,error=false){$("dmStatus").textContent=message;$("dmStatus").classList.toggle("error",error);}
  function safeText(value){return String(value).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
  async function loadDM(){
    if(!currentUser)return;
    const [requests,conversations]=await Promise.all([api("/api/dm/requests"),api("/api/dm/conversations")]);
    $("dmRequests").innerHTML=requests.requests.length?requests.requests.map(r=>'<button class="dm-item request-item" data-request="'+r.id+'"><b>@'+safeText(r.from_username)+'</b><small>Wants to message you · Accept</small></button>').join(""):'<p class="dm-muted">No requests yet.</p>';
    $("dmConversations").innerHTML=conversations.conversations.length?conversations.conversations.map(c=>'<button class="dm-item" data-conversation="'+c.id+'"><b>@'+safeText(c.other_username)+'</b><small>'+(c.status==="pending"?"Request pending":safeText(c.last_message||"No messages yet"))+'</small></button>').join(""):'<p class="dm-muted">No conversations yet.</p>';
  }
  async function openConversation(id,name,status){
    activeConversation={id,name,status};
    $("dmChatTitle").textContent="@"+name;
    $("dmChatEmpty").classList.add("hidden");$("dmChatPanel").classList.remove("hidden");
    if(status!=="accepted"){$("dmMessages").innerHTML='<p class="dm-muted">Message request pending. Chat becomes available after it is accepted.</p>';$("dmMessageForm").classList.add("hidden");return;}
    $("dmMessageForm").classList.remove("hidden");
    const data=await api("/api/dm/conversations/"+id+"/messages");
    $("dmMessages").innerHTML=data.messages.map(m=>'<div class="dm-message '+(m.sender_id===currentUser.id?"mine":"")+'">'+safeText(m.body)+'<small>'+new Date(m.created_at).toLocaleString()+'</small></div>').join("")||'<p class="dm-muted">No messages yet. Say hello!</p>';
    $("dmMessages").scrollTop=$("dmMessages").scrollHeight;
  }
  $("dmRequests").addEventListener("click",async e=>{
    const b=e.target.closest("[data-request]");if(!b)return;
    try{await api("/api/dm/conversations/"+b.dataset.request+"/accept",{method:"POST"});dmStatus("Request accepted. You can now chat.");await loadDM();const item=[...$("dmConversations").querySelectorAll("[data-conversation]")].find(x=>x.dataset.conversation===b.dataset.request);if(item)item.click();}
    catch(err){dmStatus(err.message,true);}
  });
  $("dmConversations").addEventListener("click",async e=>{
    const b=e.target.closest("[data-conversation]");if(!b)return;
    const c=(await api("/api/dm/conversations")).conversations.find(x=>x.id===b.dataset.conversation);
    if(c)try{await openConversation(c.id,c.other_username,c.status);}catch(err){dmStatus(err.message,true);}
  });
  $("dmNewForm").addEventListener("submit",async e=>{
    e.preventDefault();try{const data=await api("/api/dm/conversations",{method:"POST",body:JSON.stringify({username:$("dmNewUsername").value.trim()})});$("dmNewUsername").value="";dmStatus(data.message||"Conversation found.");await loadDM();if(data.conversation)await openConversation(data.conversation.id,data.conversation.other_username||"User",data.conversation.status);}catch(err){dmStatus(err.message,true);}
  });
  $("dmMessageForm").addEventListener("submit",async e=>{
    e.preventDefault();if(!activeConversation||activeConversation.status!=="accepted")return;
    const input=$("dmMessageInput"),message=input.value.trim();if(!message)return;
    try{await api("/api/dm/conversations/"+activeConversation.id+"/messages",{method:"POST",body:JSON.stringify({message})});input.value="";await openConversation(activeConversation.id,activeConversation.name,"accepted");await loadDM();}catch(err){dmStatus(err.message,true);}
  });
  $("dmClose").onclick=()=>dmDialog.close();
  $("directMessagesButton").onclick=async()=>{
    if(!await requireLogin())return;
    dmDialog.showModal();dmStatus("Message requests must be accepted before chatting.");
    try{await loadDM();}catch(err){dmStatus(err.message,true);}
  };
  async function restore(){
    const params=new URLSearchParams(window.location.search);
    const githubCode=params.get("github_code"),githubError=params.get("github_error");
    if(githubCode||githubError){
      window.history.replaceState({},document.title,window.location.pathname+window.location.hash);
      if(githubError){
        const messages={cancelled:"GitHub sign-in was cancelled.",invalid_callback:"GitHub returned an incomplete sign-in response.",expired_state:"The GitHub sign-in session expired. Please try again.",token_exchange_failed:"GitHub could not complete authorization. Please try again.",profile_failed:"Could not read your GitHub profile.",link_session_expired:"Your VideoLand session expired. Sign in again and link GitHub.",already_linked:"This GitHub account is already linked to another VideoLand account.",account_already_has_github:"This VideoLand account already has a different GitHub account linked.",username_unavailable:"Could not create a unique VideoLand username. Please try again."};
        if(token){try{const existing=await api("/api/auth/me");currentUser=existing.user;updateProfile();}catch{token="";sessionStorage.removeItem("videoland_token");}}
        dialog.showModal();setStatus(messages[githubError]||"GitHub sign-in could not be completed.","error");
      }else{
        try{
          const response=await fetch(API+"/api/auth/github/exchange",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({code:githubCode})});
          const data=await response.json().catch(()=>({error:"Unexpected server response."}));
          if(!response.ok)throw new Error(data.error||"GitHub sign-in failed.");
          token=data.token;sessionStorage.setItem("videoland_token",token);currentUser=data.user;updateProfile();
          dialog.showModal();setStatus("Signed in with GitHub as @"+currentUser.username+".","info");
        }catch(err){dialog.showModal();setStatus(err.message,"error");}
      }
      return;
    }
    if(!token){updateProfile();return;}
    try{const data=await api("/api/auth/me");currentUser=data.user;updateProfile();}
    catch{token="";sessionStorage.removeItem("videoland_token");updateProfile();}
  }
  setMode("login");restore();
})();