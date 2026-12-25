(() => {
  const API = "https://videoland-neon-api.onrender.com";
  const $ = id => document.getElementById(id);
  const dialog = $("authDialog"), dmDialog = $("dmDialog");
  if (!dialog || !dmDialog) return;

  let mode = "login";
  let currentUser = null;
  let activeConversation = null;
  let authBusy = false;
  let authAttempt = 0;
  let token = sessionStorage.getItem("videoland_token") || "";

  const setStatus = (message, kind = "info") => {
    const node = $("authStatus");
    node.textContent = message;
    node.className = "auth-status " + kind;
  };

  async function api(path, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    const headers = { ...(options.headers || {}) };
    if (token) headers.authorization = "Bearer " + token;
    if (options.body && !headers["content-type"] && !headers["Content-Type"]) {
      headers["content-type"] = "application/json";
    }
    try {
      const response = await fetch(API + path, {
        ...options,
        headers,
        signal: controller.signal
      });
      const data = await response.json().catch(() => ({ error: "Unexpected server response." }));
      if (!response.ok) throw new Error(data.error || "Request failed (" + response.status + ").");
      return data;
    } catch (error) {
      if (error.name === "AbortError") throw new Error("The request timed out. Please try again.");
      if (error instanceof TypeError) throw new Error("Could not reach VideoLand. Check your connection and try again.");
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  function updateProfile() {
    $("profileButton").textContent = currentUser ? currentUser.username.slice(0, 1).toUpperCase() : "F";
    $("logoutButton").classList.toggle("hidden", !currentUser);
    $("logoutButton").textContent = "Switch account";
    if (currentUser) {
      $("authTitle").textContent = "You're signed in.";
      $("authSubtitle").textContent = "@" + currentUser.username;
      setStatus("Your VideoLand account is connected.", "info");
    } else {
      $("authTitle").textContent = mode === "signup" ? "Join VideoLand." : "Welcome back.";
      $("authSubtitle").textContent = mode === "signup"
        ? "Create your own space to save and share."
        : "Sign in to your VideoLand account.";
    }
  }

  function setMode(next) {
    if (authBusy) return;
    mode = next;
    const signup = mode === "signup";
    $("authTitle").textContent = signup ? "Join VideoLand." : "Welcome back.";
    $("authSubtitle").textContent = signup
      ? "Create your own space to save and share."
      : "Sign in to your VideoLand account.";
    $("loginTab").classList.toggle("active", !signup);
    $("signupTab").classList.toggle("active", signup);
    $("accountPassword").autocomplete = signup ? "new-password" : "current-password";
    $("accountSubmit").textContent = signup ? "Create VideoLand account" : "Sign in";
    if (!currentUser) setStatus("Enter your account details to continue.", "info");
  }

  function clearLocalSession() {
    token = "";
    currentUser = null;
    sessionStorage.removeItem("videoland_token");
    $("accountPassword").value = "";
    updateProfile();
  }

  $("authClose").onclick = () => dialog.close();
  $("loginTab").onclick = () => setMode("login");
  $("signupTab").onclick = () => setMode("signup");

  const accountForm = $("accountForm");
  accountForm.noValidate = true;
  accountForm.addEventListener("submit", async event => {
    event.preventDefault();
    if (authBusy) return;

    const username = $("accountUsername").value.trim();
    const password = $("accountPassword").value;
    if (!/^[A-Za-z0-9_]{3,24}$/.test(username)) {
      setStatus("Username must be 3–24 letters, numbers, or underscores.", "error");
      $("accountUsername").focus();
      return;
    }
    if (password.length < 10 || password.length > 128) {
      setStatus("Password must be 10–128 characters.", "error");
      $("accountPassword").focus();
      return;
    }

    const attempt = ++authAttempt;
    const submittedMode = mode;
    const button = $("accountSubmit");
    authBusy = true;
    button.disabled = true;
    $("loginTab").disabled = true;
    $("signupTab").disabled = true;
    setStatus(submittedMode === "signup" ? "Creating your account…" : "Signing you in…", "info");

    try {
      const data = await api(submittedMode === "signup" ? "/api/auth/register" : "/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username, password })
      });
      if (attempt !== authAttempt) return;
      if (!data.token || !data.user || !data.user.username) {
        throw new Error("VideoLand returned an incomplete sign-in response. Please try again.");
      }

      token = data.token;
      sessionStorage.setItem("videoland_token", token);
      currentUser = data.user;
      updateProfile();
      setStatus(
        submittedMode === "signup"
          ? "Your VideoLand account has been created."
          : "Welcome back, @" + currentUser.username + ".",
        "info"
      );
      $("accountPassword").value = "";
    } catch (error) {
      if (attempt === authAttempt) setStatus(error.message || "Could not sign in. Please try again.", "error");
    } finally {
      if (attempt === authAttempt) {
        authBusy = false;
        button.disabled = false;
        $("loginTab").disabled = false;
        $("signupTab").disabled = false;
      }
    }
  });

  $("logoutButton").onclick = () => {
    if (!currentUser && !token) return;
    const oldToken = token;
    ++authAttempt;
    authBusy = false;
    $("accountSubmit").disabled = false;
    $("loginTab").disabled = false;
    $("signupTab").disabled = false;
    clearLocalSession();
    setMode("login");
    $("accountUsername").value = "";
    setStatus("Signed out. You can now sign in to another account.", "info");
    // Revoke the old server session in the background; local account switching never waits for it.
    fetch(API + "/api/auth/logout", {
      method: "POST",
      headers: { authorization: "Bearer " + oldToken },
      signal: AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined
    }).catch(() => {});
  };

  async function requireLogin() {
    if (currentUser && token) return true;
    dialog.showModal();
    setMode("login");
    setStatus("Sign in to use direct messages.", "info");
    return false;
  }

  function dmStatus(message, error = false) {
    $("dmStatus").textContent = message;
    $("dmStatus").classList.toggle("error", error);
  }
  function safeText(value) {
    return String(value).replace(/[&<>"']/g, char => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[char]));
  }
  async function loadDM() {
    if (!currentUser) return;
    const [requests, conversations] = await Promise.all([
      api("/api/dm/requests"),
      api("/api/dm/conversations")
    ]);
    $("dmRequests").innerHTML = requests.requests.length
      ? requests.requests.map(request => '<button class="dm-item request-item" data-request="' + request.id + '"><b>@' + safeText(request.from_username) + '</b><small>Wants to message you · Accept</small></button>').join("")
      : '<p class="dm-muted">No requests yet.</p>';
    $("dmConversations").innerHTML = conversations.conversations.length
      ? conversations.conversations.map(conversation => '<button class="dm-item" data-conversation="' + conversation.id + '"><b>@' + safeText(conversation.other_username) + '</b><small>' + (conversation.status === "pending" ? "Request pending" : safeText(conversation.last_message || "No messages yet")) + '</small></button>').join("")
      : '<p class="dm-muted">No conversations yet.</p>';
  }
  async function openConversation(id, name, status) {
    activeConversation = { id, name, status };
    $("dmChatTitle").textContent = "@" + name;
    $("dmChatEmpty").classList.add("hidden");
    $("dmChatPanel").classList.remove("hidden");
    if (status !== "accepted") {
      $("dmMessages").innerHTML = '<p class="dm-muted">Message request pending. Chat becomes available after it is accepted.</p>';
      $("dmMessageForm").classList.add("hidden");
      return;
    }
    $("dmMessageForm").classList.remove("hidden");
    const data = await api("/api/dm/conversations/" + encodeURIComponent(id) + "/messages");
    $("dmMessages").innerHTML = data.messages.map(message =>
      '<div class="dm-message ' + (message.sender_id === currentUser.id ? "mine" : "") + '">' +
      safeText(message.body) + '<small>' + new Date(message.created_at).toLocaleString() + '</small></div>'
    ).join("") || '<p class="dm-muted">No messages yet. Say hello!</p>';
    $("dmMessages").scrollTop = $("dmMessages").scrollHeight;
  }

  $("dmRequests").addEventListener("click", async event => {
    const button = event.target.closest("[data-request]");
    if (!button) return;
    try {
      await api("/api/dm/conversations/" + encodeURIComponent(button.dataset.request) + "/accept", { method: "POST" });
      dmStatus("Request accepted. You can now chat.");
      await loadDM();
      const item = [...$("dmConversations").querySelectorAll("[data-conversation]")]
        .find(node => node.dataset.conversation === button.dataset.request);
      if (item) item.click();
    } catch (error) { dmStatus(error.message, true); }
  });
  $("dmConversations").addEventListener("click", async event => {
    const button = event.target.closest("[data-conversation]");
    if (!button) return;
    try {
      const data = await api("/api/dm/conversations");
      const conversation = data.conversations.find(item => item.id === button.dataset.conversation);
      if (conversation) await openConversation(conversation.id, conversation.other_username, conversation.status);
    } catch (error) { dmStatus(error.message, true); }
  });
  $("dmNewForm").addEventListener("submit", async event => {
    event.preventDefault();
    try {
      const data = await api("/api/dm/conversations", {
        method: "POST",
        body: JSON.stringify({ username: $("dmNewUsername").value.trim() })
      });
      $("dmNewUsername").value = "";
      dmStatus(data.message || "Conversation found.");
      await loadDM();
      if (data.conversation) await openConversation(
        data.conversation.id,
        data.conversation.other_username || "User",
        data.conversation.status
      );
    } catch (error) { dmStatus(error.message, true); }
  });
  $("dmMessageForm").addEventListener("submit", async event => {
    event.preventDefault();
    if (!activeConversation || activeConversation.status !== "accepted") return;
    const input = $("dmMessageInput");
    const message = input.value.trim();
    if (!message) return;
    try {
      await api("/api/dm/conversations/" + encodeURIComponent(activeConversation.id) + "/messages", {
        method: "POST", body: JSON.stringify({ message })
      });
      input.value = "";
      await openConversation(activeConversation.id, activeConversation.name, "accepted");
      await loadDM();
    } catch (error) { dmStatus(error.message, true); }
  });
  $("dmClose").onclick = () => dmDialog.close();
  $("directMessagesButton").onclick = async () => {
    if (!await requireLogin()) return;
    dmDialog.showModal();
    dmStatus("Message requests must be accepted before chatting.");
    try { await loadDM(); } catch (error) { dmStatus(error.message, true); }
  };

  async function restore() {
    const params = new URLSearchParams(window.location.search);
    const githubCode = params.get("github_code");
    const githubError = params.get("github_error");
    if (githubCode || githubError) {
      window.history.replaceState({}, document.title, window.location.pathname + window.location.hash);
      if (githubError) {
        const messages = {
          cancelled: "GitHub sign-in was cancelled.",
          invalid_callback: "GitHub returned an incomplete sign-in response.",
          expired_state: "The GitHub sign-in session expired. Please try again.",
          token_exchange_failed: "GitHub could not complete authorization. Please try again.",
          profile_failed: "Could not read your GitHub profile.",
          link_session_expired: "Your VideoLand session expired. Sign in again and link GitHub.",
          already_linked: "This GitHub account is already linked to another VideoLand account.",
          account_already_has_github: "This VideoLand account already has a different GitHub account linked.",
          username_unavailable: "Could not create a unique VideoLand username. Please try again."
        };
        if (token) {
          try {
            const existing = await api("/api/auth/me");
            currentUser = existing.user;
            updateProfile();
          } catch {
            clearLocalSession();
          }
        }
        dialog.showModal();
        setStatus(messages[githubError] || "GitHub sign-in could not be completed.", "error");
      } else {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 15000);
          let response;
          try {
            response = await fetch(API + "/api/auth/github/exchange", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ code: githubCode }),
              signal: controller.signal
            });
          } finally { clearTimeout(timer); }
          const data = await response.json().catch(() => ({ error: "Unexpected server response." }));
          if (!response.ok) throw new Error(data.error || "GitHub sign-in failed.");
          if (!data.token || !data.user) throw new Error("GitHub returned an incomplete sign-in response.");
          token = data.token;
          sessionStorage.setItem("videoland_token", token);
          currentUser = data.user;
          updateProfile();
          dialog.showModal();
          setStatus("Signed in with GitHub as @" + currentUser.username + ".", "info");
        } catch (error) {
          dialog.showModal();
          setStatus(error.name === "AbortError" ? "GitHub sign-in timed out. Please try again." : error.message, "error");
        }
      }
      return;
    }

    if (!token) { updateProfile(); return; }
    try {
      const data = await api("/api/auth/me");
      if (data.user) currentUser = data.user;
      else clearLocalSession();
      updateProfile();
    } catch {
      clearLocalSession();
      setStatus("Your previous sign-in could not be restored. Please sign in again.", "error");
    }
  }

  // Keep the profile in sync if this tab's session is changed in another tab.
  window.addEventListener("storage", event => {
    if (event.key !== "videoland_token") return;
    token = event.newValue || "";
    currentUser = null;
    if (token) restore();
    else updateProfile();
  });

  setMode("login");
  restore();
})();