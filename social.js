(() => {
  const API="https://videoland-neon-api.onrender.com";
  const $=id=>document.getElementById(id);
  const dialog=$("socialDialog");
  if(!dialog)return;
  let kind="post";
  const token=()=>sessionStorage.getItem("videoland_token")||"";
  const headers=()=>({authorization:"Bearer "+token(),"content-type":"application/json"});
  const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  async function api(path,options={}) {
    const response=await fetch(API+path,{...options,headers:{...headers(),...(options.headers||{})}});
    const data=await response.json().catch(()=>({error:"Unexpected server response."}));
    if(!response.ok)throw new Error(data.error||"Request failed.");
    return data;
  }
  function status(message,error=false){$("socialStatus").textContent=message;$("socialStatus").classList.toggle("error",error);}
  function requireLogin(){if(token())return true;$("authDialog").showModal();$("authStatus").textContent="Sign in to publish and view social content.";return false;}
  function showCreate(next=kind){
    kind=next;$("socialFeed").classList.add("hidden");$("socialCreateForm").classList.remove("hidden");
    $("socialCreateTitle").textContent=next==="post"?"Create a 20-second post":next==="story"?"Add a 24-hour story":"Create a short video";
    $("socialFileHint").textContent=next==="post"?"Videos: maximum 20 seconds.":next==="story"?"Stories disappear after 24 hours; videos: maximum 60 seconds.":"Vertical short videos: maximum 60 seconds.";
    $("socialFile").value="";$("socialCaption").value="";$("socialCreateStatus").textContent="";
  }
  function showFeed(){$("socialCreateForm").classList.add("hidden");$("socialFeed").classList.remove("hidden");loadFeed();}
  async function loadFeed(){
    if(!requireLogin())return;
    $("socialFeed").innerHTML='<p class="dm-muted">Loading…</p>';
    try{
      const data=await api("/api/social/feed?kind="+encodeURIComponent(kind));
      if(!data.items.length){$("socialFeed").innerHTML='<p class="dm-muted">Nothing here yet. Be the first to share something!</p>';return;}
      $("socialFeed").innerHTML=data.items.map(p=>'<article class="social-card" data-post="'+esc(p.id)+'"><div class="social-card-head"><b>@'+esc(p.username)+'</b><small>'+new Date(p.created_at).toLocaleString()+(p.kind==="story"?" · 24h story":"")+'</small></div>'+(p.media_type.startsWith("video/")?'<video class="social-media" controls playsinline preload="metadata" src="'+esc(p.media_url)+'"></video>':'<img class="social-media" loading="lazy" src="'+esc(p.media_url)+'" alt="Shared media">')+'<p class="social-caption">'+esc(p.caption)+'</p><div class="social-actions"><button type="button" data-like="'+esc(p.id)+'">'+(p.liked?"♥":"♡")+' '+p.likes+'</button><small>'+p.comments+' comments</small></div><div class="social-comments"><form data-comment="'+esc(p.id)+'"><input maxlength="1000" placeholder="Write a comment…" required><button>Send</button></form></div></article>').join("");
    }catch(e){$("socialFeed").innerHTML='<p class="dm-muted">'+esc(e.message)+'</p>';status(e.message,true);}
  }
  document.querySelectorAll("[data-social-kind]").forEach(b=>b.addEventListener("click",()=>{kind=b.dataset.socialKind;document.querySelectorAll("[data-social-kind]").forEach(x=>x.classList.toggle("selected",x===b));showFeed();}));
  $("socialCreateTab").onclick=()=>{if(requireLogin())showCreate(kind);};
  $("socialBack").onclick=showFeed;
  $("socialClose").onclick=()=>dialog.close();
  $("socialButton").onclick=()=>{if(!requireLogin())return;dialog.showModal();kind="post";document.querySelectorAll("[data-social-kind]").forEach(x=>x.classList.toggle("selected",x.dataset.socialKind===kind));showFeed();};
  $("uploadButton").onclick=()=>{if(!requireLogin())return;dialog.showModal();showCreate("post");};
  $("socialFeed").addEventListener("click",async e=>{
    const b=e.target.closest("[data-like]");if(!b)return;
    try{const r=await api("/api/social/posts/"+encodeURIComponent(b.dataset.like)+"/like",{method:"POST",body:"{}"});b.textContent=(r.liked?"♥ ":"♡ ")+r.likes;}catch(err){status(err.message,true);}
  });
  $("socialFeed").addEventListener("submit",async e=>{
    const form=e.target.closest("[data-comment]");if(!form)return;e.preventDefault();
    const input=form.querySelector("input");
    try{await api("/api/social/posts/"+encodeURIComponent(form.dataset.comment)+"/comments",{method:"POST",body:JSON.stringify({body:input.value})});input.value="";status("Comment added.");}catch(err){status(err.message,true);}
  });
  $("socialCreateForm").addEventListener("submit",async e=>{
    e.preventDefault();if(!requireLogin())return;
    const file=$("socialFile").files[0],caption=$("socialCaption").value.trim(),button=$("socialPublish");
    if(!file){$("socialCreateStatus").textContent="Choose a photo or video first.";return;}
    const isVideo=file.type.startsWith("video/");
    if(file.size>(isVideo?30:8)*1024*1024){$("socialCreateStatus").textContent=isVideo?"Video must be 30 MB or smaller.":"Image must be 8 MB or smaller.";return;}
    button.disabled=true;$("socialCreateStatus").textContent="Preparing upload…";
    try{
      let duration=null;
      if(isVideo)duration=await new Promise((resolve,reject)=>{const v=document.createElement("video");v.preload="metadata";v.onloadedmetadata=()=>{URL.revokeObjectURL(v.src);resolve(v.duration);};v.onerror=()=>reject(new Error("Could not read video duration."));v.src=URL.createObjectURL(file);});
      const limit=kind==="post"?20:60;
      if(isVideo&&(!Number.isFinite(duration)||duration<=0||duration>limit))throw new Error("This video must be "+limit+" seconds or shorter.");
      if(kind==="reel"&&!isVideo)throw new Error("Short videos must be a video file.");
      const signed=await api("/api/media/upload-url",{method:"POST",body:JSON.stringify({kind,contentType:file.type,size:file.size,duration})});
      $("socialCreateStatus").textContent="Uploading media…";
      await new Promise((resolve,reject)=>{
        const xhr=new XMLHttpRequest();
        xhr.open("PUT",API+"/api/media/upload?key="+encodeURIComponent(signed.key),true);
        xhr.setRequestHeader("Authorization","Bearer "+token());
        xhr.setRequestHeader("Content-Type",file.type);
        xhr.timeout=120000;
        xhr.upload.onprogress=event=>{
          if(event.lengthComputable){
            const percent=Math.round(event.loaded/event.total*100);
            $("socialCreateStatus").textContent="Uploading media… "+percent+"%";
          }
        };
        xhr.onload=()=>{
          if(xhr.status>=200&&xhr.status<300){resolve();return;}
          let message="Media upload failed ("+xhr.status+").";
          try{const data=JSON.parse(xhr.responseText);if(data.error)message=data.error;}catch{}
          reject(new Error(message));
        };
        xhr.onerror=()=>reject(new Error("Connection to VideoLand was interrupted during upload. Check the connection and try again."));
        xhr.ontimeout=()=>reject(new Error("Upload took too long. Try a smaller file or a steadier connection."));
        xhr.onabort=()=>reject(new Error("Upload was cancelled."));
        xhr.send(file);
      });
      $("socialCreateStatus").textContent="Publishing…";
      await api("/api/social/posts",{method:"POST",body:JSON.stringify({kind,key:signed.key,caption,duration})});
      $("socialCreateStatus").textContent="Published successfully!";
      setTimeout(()=>{dialog.close();showFeed();},650);
    }catch(err){$("socialCreateStatus").textContent=err.message||"Could not publish.";status(err.message,true);}
    finally{button.disabled=false;}
  });
})();