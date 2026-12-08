import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./supabase-config.js";

const guard = document.getElementById("connection-guard");
const favicon = document.getElementById("app-favicon");
const guardCard = guard?.querySelector(".connection-guard-card");
const normalFavicon = "/assets/favicon.svg";
const alertFavicon = "/assets/favicon-alert.svg";
const healthUrl = SUPABASE_URL ? `${SUPABASE_URL}/auth/v1/health` : "";
const probeIntervalMs = 8000;
const probeTimeoutMs = 4000;

let blocked = false;
let checking = false;

function setBlocked(next) {
  blocked = Boolean(next);
  window.__bnwConnectionBlocked = blocked;
  document.body.classList.toggle("connection-blocked", blocked);

  if (favicon) favicon.href = blocked ? alertFavicon : normalFavicon;
  if (!guard) return;

  if (blocked && !guard.open) {
    guard.showModal();
    guardCard?.focus({ preventScroll: true });
  } else if (!blocked && guard.open) {
    guard.close();
  }
}

guard?.addEventListener("cancel", (event) => event.preventDefault());

// Keep the offline notice above any application dialog opened by an in-flight
// action after connectivity has already been lost.
if (guard && document.body) {
  const dialogObserver = new MutationObserver((records) => {
    if (!blocked || !guard.open) return;
    const anotherDialogOpened = records.some(
      ({ target, attributeName }) =>
        attributeName === "open" &&
        target instanceof HTMLDialogElement &&
        target !== guard &&
        target.open,
    );
    if (!anotherDialogOpened) return;

    guard.close();
    guard.showModal();
    guardCard?.focus({ preventScroll: true });
  });
  dialogObserver.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ["open"],
  });
}

async function checkConnection() {
  if (checking) return;
  if (!navigator.onLine || !healthUrl || !SUPABASE_ANON_KEY) {
    setBlocked(true);
    return;
  }

  checking = true;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), probeTimeoutMs);

  try {
    const response = await fetch(healthUrl, {
      method: "GET",
      headers: { apikey: SUPABASE_ANON_KEY, accept: "application/json" },
      cache: "no-store",
      credentials: "omit",
      mode: "cors",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Backend health check failed (${response.status}).`);
    setBlocked(false);
  } catch {
    setBlocked(true);
  } finally {
    window.clearTimeout(timeout);
    checking = false;
  }
}

window.addEventListener("offline", () => setBlocked(true));
window.addEventListener("online", () => void checkConnection());
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void checkConnection();
});

if (!navigator.onLine) setBlocked(true);
else void checkConnection();

window.setInterval(() => {
  if (!document.hidden) void checkConnection();
}, probeIntervalMs);
