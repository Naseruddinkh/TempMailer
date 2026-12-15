const $ = id => document.getElementById(id);
const form = $("credentials");
const fields = form.elements;
let mode;
let page = 1;
let revision = 0;
let timer;
let expires = 0;

function screen(name) {
  for (const id of ["auth", "backup", "dashboard"]) $(id).hidden = id !== name;
  $("logout").hidden = name !== "dashboard";
  $("notice").textContent = "";
  $("secret").textContent = "";
  form.reset();
  if (name !== "dashboard") {
    clearTimeout(timer);
    expires = 0;
    revision++;
    $("search").value = $("filter").value = "";
    $("list").replaceChildren();
    page = 1;
  }
}

function showForm(next) {
  screen("auth");
  mode = next;
  const login = mode === "login";
  const setup = mode === "setup";
  $("title").textContent = login ? "Admin sign in" : setup ? "Create admin account" : "Reset password";
  for (const [name, enabled] of Object.entries({ token: setup, answer: !login, code: mode === "reset", confirm: !login })) {
    const input = fields.namedItem(name);
    input.disabled = !enabled;
    input.required = enabled;
    input.parentElement.hidden = !enabled;
  }
  $("passwordLabel").textContent = login ? "Password" : "New password (at least 15 characters)";
  fields.password.autocomplete = login ? "current-password" : "new-password";
  fields.password.minLength = login ? 1 : 15;
  form.querySelector("button").textContent = login ? "Sign in" : setup ? "Create account" : "Reset password";
  $("switchMode").hidden = setup;
  $("switchMode").textContent = login ? "Forgot password?" : "Back to sign in";
}

async function api(action, body) {
  const response = await fetch("/api/admin/" + action, {
    cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {})
  });
  const result = await response.json();
  if (!response.ok) {
    if (response.status === 401 && !$("dashboard").hidden) showForm("login");
    throw new Error(result.error || "Request failed. Try again.");
  }
  return result;
}

function report(error) {
  $("notice").textContent = error.message || "Check your connection and try again.";
}

function dashboard(seconds) {
  screen("dashboard");
  expires = Date.now() + seconds * 1000;
  timer = setTimeout(() => showForm("login"), seconds * 1000);
  load();
}

form.onsubmit = async event => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  if (mode !== "login" && data.password !== data.confirm) {
    $("notice").textContent = "Passwords do not match.";
    return;
  }
  delete data.confirm;
  const button = form.querySelector("button");
  button.disabled = $("switchMode").disabled = true;
  try {
    const result = await api(mode, data);
    if (result.code) {
      screen("backup");
      $("secret").textContent = result.code;
    } else dashboard(result.seconds);
  } catch (error) { report(error); }
  finally { button.disabled = $("switchMode").disabled = false; }
};
$("switchMode").onclick = () => showForm(mode === "login" ? "reset" : "login");
$("saved").onclick = () => showForm("login");
$("logout").onclick = async () => {
  try { await api("logout", {}); showForm("login"); }
  catch (error) { report(error); }
};

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function record(item) {
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.append(element("strong", item.topic), element("time", new Date(item.receivedAt).toLocaleString()), element("span", item.status));
  const content = element("div", "", "record");
  const controls = element("div", "", "controls");
  content.append(element("p", "Reply address: " + (item.email || "None provided")),
    element("p", "Reference: " + item.id), element("p", item.message, "message"), controls);
  for (const status of ["Unread", "Read", "Resolved", "Delete"]) {
    if (status === item.status) continue;
    const button = element("button", status === "Delete" ? status : "Mark " + status.toLowerCase());
    button.onclick = async () => {
      if (status === "Delete" && !confirm("Permanently delete this submission? This cannot be undone.")) return;
      button.disabled = true;
      try {
        await api("update", { id: item.id, status });
        await load();
      } catch (error) { report(error); }
      finally { button.disabled = false; }
    };
    controls.append(button);
  }
  details.append(summary, content);
  return details;
}

async function load() {
  if ($("dashboard").hidden) return;
  const current = ++revision;
  try {
    const result = await api("messages", { page, search: $("search").value, status: $("filter").value });
    if (revision !== current) return;
    $("notice").textContent = "";
    $("count").textContent = result.total === 1 ? "1 submission" : result.total + " submissions";
    $("list").replaceChildren(...result.items.map(record));
    $("pager").hidden = result.pages <= 1;
    page = result.page;
    $("page").textContent = page + " / " + result.pages;
    $("previous").disabled = page === 1;
    $("next").disabled = page >= result.pages;
  } catch (error) { report(error); }
}
let debounce;
$("search").oninput = () => {
  clearTimeout(debounce);
  debounce = setTimeout(() => { page = 1; load(); }, 350);
};
$("filter").onchange = () => { page = 1; load(); };
$("refresh").onclick = load;
$("previous").onclick = () => { page--; load(); };
$("next").onclick = () => { page++; load(); };
window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && expires && Date.now() >= expires) showForm("login");
});
api("session").then(state => {
  if (state.seconds) dashboard(state.seconds);
  else showForm(state.setup ? "setup" : "login");
}).catch(report);
