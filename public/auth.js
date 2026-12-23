const q = (id) => document.getElementById(id);
const signup = location.pathname === "/signup";
const mode = signup ? "signup" : "login";
const label = signup ? "Create account" : "Log in";
const form = q("auth-form");
const hash = location.hash;
if (/^#group=[a-f0-9]{64}$/.test(hash))
  sessionStorage.setItem("twiggyGroup", hash);
q(mode + "-tab").setAttribute("aria-current", "page");
for (const key of ["login", "signup"]) q(key + "-tab").search = "?switch=1";
q("action").textContent = label;
if (signup) {
  q("auth-heading").textContent = "Create an account";
  q("subtitle").textContent = "Save your preferences and past orders.";
}
const password = q("auth-password");
const reveal = q("reveal");
reveal.onclick = () => {
  const visible = password.type === "password";
  password.type = visible ? "text" : "password";
  reveal.setAttribute(
    "aria-label",
    visible ? "Hide password" : "Show password",
  );
  reveal.innerHTML = visible
    ? '<i data-lucide="eye-off"></i>'
    : '<i data-lucide="eye"></i>';
  lucide.createIcons();
};
q("auth-password").autocomplete = signup ? "new-password" : "current-password";
q("password-hint").hidden = !signup;
document.title = label + " | Twiggy Genie";
const errors = {
  unavailable: "Google sign-in is not configured.",
  google_failed: "Google sign-in didn’t complete. Try again or use email.",
  email_exists:
    "That email already has a password account. Log in with your password.",
};
q("auth-error").textContent =
  errors[new URLSearchParams(location.search).get("error")] || "";
fetch("/api/web/options")
  .then((r) => r.json())
  .then(({ google }) => {
    q("google-login").hidden = !google;
  })
  .catch(() => {});
async function enter(path, body) {
  q("auth-submit").disabled = q("guest").disabled = true;
  q("auth-error").textContent = "";
  try {
    const r = await fetch("/api/web/" + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!r.ok) {
      const out = await r.json().catch(() => ({}));
      throw Error(out.error || "Couldn’t sign in. Try again.");
    }
    location.replace("/app");
  } catch (error) {
    q("auth-error").textContent = error.message;
    q("auth-submit").disabled = q("guest").disabled = false;
  }
}
form.onsubmit = (e) => {
  e.preventDefault();
  enter(mode, Object.fromEntries(new FormData(form)));
};
q("guest").onclick = () => enter("guest", {});
lucide.createIcons();
