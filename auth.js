(() => {
  const dialog = document.getElementById("authDialog");
  if (!dialog) return;
  const status = document.getElementById("authStatus");
  const title = document.getElementById("authTitle");
  const subtitle = document.getElementById("authSubtitle");
  const form = document.getElementById("accountForm");
  const emailField = document.getElementById("emailField");
  const password = document.getElementById("accountPassword");
  const submit = document.getElementById("accountSubmit");
  let mode = "login";
  const setStatus = (message, kind = "info") => {
    status.textContent = message;
    status.className = "auth-status " + kind;
  };
  const setMode = next => {
    mode = next;
    const signup = mode === "signup";
    title.textContent = signup ? "Join VideoLand." : "Welcome back.";
    subtitle.textContent = signup ? "Create your own space to save and share." : "Choose how you want to continue.";
    document.getElementById("loginTab").classList.toggle("active", !signup);
    document.getElementById("signupTab").classList.toggle("active", signup);
    emailField.classList.toggle("hidden", !signup);
    document.getElementById("accountEmail").required = signup;
    password.autocomplete = signup ? "new-password" : "current-password";
    submit.textContent = signup ? "Create VideoLand account" : "Sign in";
    setStatus("The secure account backend is not connected yet. This preview will not send or save your credentials.");
  };
  document.getElementById("authClose").onclick = () => dialog.close();
  document.getElementById("loginTab").onclick = () => setMode("login");
  document.getElementById("signupTab").onclick = () => setMode("signup");
  document.getElementById("foxidAuth").onclick = () => setStatus("FoxID is detected, but its current v0.2 service exposes username/password API endpoints—not OpenID Connect. Secure single sign-on must be added to FoxID before this button can sign you in.", "info");
  document.getElementById("githubAuth").onclick = () => setStatus("GitHub sign-in needs a server-side OAuth app (Client ID and secret) and a callback endpoint. Those are not configured yet, so no fake sign-in will be attempted.", "info");
  form.addEventListener("submit", event => {
    event.preventDefault();
    setStatus(mode === "signup"
      ? "No account has been created. VideoLand's account API and database still need to be connected."
      : "You are not signed in. VideoLand's account API still needs to be connected.", "error");
  });
  setMode("login");
})();