//Sección de imports de las librerías y las funciones

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import "./sound-effects.js?v=20261219-audio-storage-v1";
if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", (event) => {
  if (event.data?.type !== "bnw-push-event") return;
  if (["attendance.turn_started", "attendance.turn_completed"].includes(event.data.event_key))
    void window.playBnwNotificationSound?.();
});
import {
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  AUTH_EMAIL_BASE,
} from "./supabase-config.js";
import createOrderFlow from "./order-flow.js?v=20270102-delivery-cash-share-v1";
import createStatistics from "./statistics.js?v=20261224-cash-ops-cards-v1";
import createCashier from "./cashier.js?v=20270102-delivery-cash-share-v1";
import createRestaurantSettings from "./restaurant-settings.js?v=20270101-shift-workspace-clear-v1";
import createRestaurantWorkspaces from "./restaurant-workspaces.js?v=20270102-delivery-cash-share-v1";
import createAppearance from "./appearance.js?v=20261113-appearance-builder";
import createPrintingRuntime from "./printing-runtime.js?v=20261127-flow-editor-v5";

//Sección de inicialización de las cuentas, función propuesta por la documentación que leí en Supabase
const supabase =
  SUPABASE_URL && SUPABASE_ANON_KEY
    ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        storage: window.localStorage,
      },
    })
    : null;

//BAse de datos de prueba para mi prototipo:
const products = [
  {
    id: "espresso",
    name: "Espresso",
    category: "Café",
    price: 7,
    tag: "Clásico",
  },
  {
    id: "americano",
    name: "Americano",
    category: "Café",
    price: 8,
    tag: "Caliente",
  },
  { id: "latte", name: "Latte", category: "Café", price: 12, tag: "Favorito" },
  {
    id: "capuccino",
    name: "Capuccino",
    category: "Café",
    price: 12,
    tag: "Caliente",
  },
  {
    id: "coldbrew",
    name: "Cold brew",
    category: "Café",
    price: 13,
    tag: "Frío",
  },
  {
    id: "chocolate",
    name: "Chocolate",
    category: "Bebidas",
    price: 11,
    tag: "Caliente",
  },
  {
    id: "limonada",
    name: "Limonada",
    category: "Bebidas",
    price: 9,
    tag: "Fría",
  },
  {
    id: "croissant",
    name: "Croissant",
    category: "Panadería",
    price: 8,
    tag: "Horneado",
  },
  {
    id: "brownie",
    name: "Brownie",
    category: "Postres",
    price: 9,
    tag: "Favorito",
  },
  {
    id: "ingreso",
    name: "Ingreso",
    category: "Movimientos",
    tag: "Entrada de dinero",
    special: "in",
  },
  {
    id: "egreso",
    name: "Egreso",
    category: "Movimientos",
    tag: "Salida de dinero",
    special: "out",
  },
];
const categories = [
  "Todos",
  "Café",
  "Bebidas",
  "Panadería",
  "Postres",
  "Movimientos",
];
const sales = [
  {
    id: "V-084",
    site: "Centro",
    time: "10:42",
    total: 24,
    items: ["Latte", "Brownie"],
  },
  {
    id: "V-083",
    site: "Centro",
    time: "10:31",
    total: 16,
    items: ["Americano", "Croissant"],
  },
  {
    id: "V-082",
    site: "Miraflores",
    time: "10:22",
    total: 32,
    items: ["2 × Latte", "Egreso"],
  },
  {
    id: "V-081",
    site: "Centro",
    time: "10:04",
    total: 13,
    items: ["Cold brew"],
  },
  {
    id: "V-080",
    site: "Miraflores",
    time: "09:48",
    total: 19,
    items: ["Chocolate", "Croissant"],
  },
];
const s = {
  user: null,
  sidebarCollapsed: (() => {
    try { return localStorage.getItem("bw.sidebar.collapsed.v1") === "true"; }
    catch { return false; }
  })(),
  username: "",
  role: "Administrador",
  roleLabel: "Administrador",
  restaurantId: null,
  restaurantName: "",
  restaurantLogoPath: null,
  restaurantLogoUrl: null,
  restaurantLogoEnabled: true,
  userAvatarUrl: null,
  site: "Centro",
  page: "orders",
  category: "Todos",
  query: "",
  current: null,
  draft: { items: [], note: "" },
  orders: [],
  sales: sales.slice(),
  filter: "Todos",
  timer: null,
  accounts: [],
  locations: [],
  accountsLoading: false,
  accountsError: "",
  accountsLoadedKey: null,
  accountDate: "",
  accountDataDates: [],
  attendanceStatuses: [],
  ownAttendance: null,
  attendanceStatusLoaded: false,
  restaurantSuspended: false,
  roleKey: "employee",
  roleId: null,
  roleIds: [],
  roleKeys: [],
  availableRoleIds: [],
  availableRoles: [],
  attendanceRecords: [],
  restaurantSettings: null,
  restaurantNeeds: [],
  orderTableId: null,
  orderTableLabel: "",
  settingRoles: [],
  paymentSettings: {},
  roleSettings: {},
  settingsLoading: false,
  settingsError: "",
  printingDeviceStatuses: [],
  cashSession: null,
};
let accountsStaticSnapshot = null;
let offShiftNoticeDialog = null;
let accountsLoadSequence = 0;
let pushSetupPromise = null;
let pushCleanupPromise = null;
let attendanceStatusesLoadedAt = 0;
let attendanceStatusesLoadedFor = "";
let attendancePollTimer = null,
  attendanceGuardDialog = null,
  attendanceTouchQueued = false,
  attendanceActivityListenersInstalled = false;

//Función de formateo de textos: Fuente W3WSchools
const $ = (x) => document.querySelector(x),
  money = (n) => "S/ " + Number(n).toFixed(2),
  esc = (x) =>
    String(x).replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );

let newOrderResizeFrame = 0;
let deviceFormFactors = null;
const TABLET_RESOLUTION_FALLBACK = [
  [1032, 1376],
  [1376, 1032],
  [1032, 1244],
  [1032, 1319],
  [1376, 946],
  [1376, 975],
  [768, 1024],
  [1024, 768],
  [744, 1133],
  [1133, 744],
  [810, 1080],
  [1080, 810],
  [820, 1180],
  [1180, 820],
  [834, 1112],
  [1112, 834],
  [834, 1194],
  [1194, 834],
  [1024, 1366],
  [1366, 1024],
  [800, 1280],
  [1280, 800],
  [753, 1205],
  [1205, 753],
  [800, 1340],
  [1340, 800],
  [962, 601],
  [601, 962],
  [600, 960],
  [960, 600],
  [600, 1024],
  [1024, 600],
  [800, 1232],
  [1232, 800],
  [853, 1280],
  [1280, 853],
  [800, 1216],
  [1216, 800],
];
window.addEventListener("resize", () => {
  cancelAnimationFrame(newOrderResizeFrame);
  newOrderResizeFrame = requestAnimationFrame(() => {
    applyDeviceClasses();
    adaptNewOrderButton();
  });
});

//Sección de formateos
//Formateo de Flujo de pedidos
let orderFlow;
const workspaces = createRestaurantWorkspaces({
  supabase,
  state: s,
  render: () => render(),
  toast,
  money,
  esc,
  refreshCatalog: () => orderFlow?.reloadCatalog(),
  hasActiveOrder: () => orderFlow?.hasActiveOrder() || false,
  payDeliveryOrder: (id, taskId, onPaid) => orderFlow?.payDeliveryOrder(id, taskId, onPaid),
  registerDeliveryMovement: (locationId, onRecorded) => cashier.manualTransactionDialog({ locationId, fromDelivery: true, onRecorded }),
  prepareCashLocation: () => cashier.prepareLocation(),
  printTicket: (event, options) => orderFlow?.printTicket(event, options),
  navigate: (page) => {
    s.page = page;
    render();
    orderFlow?.enter(page);
    workspaces.enter(page);
  },
});
orderFlow = createOrderFlow({
  supabase,
  state: s,
  render: () => render(),
  toast,
  money,
  esc,
  workspaces,
  ensureCashOpen: (locationId) => cashier.ensureOpen(locationId),
});
const cashier = createCashier({
  state: s,
  supabase,
  render: () => render(),
  esc,
  money,
  toast,
  getLocations: () => orderFlow.getLocations(),
  getSelectedLocationId: () => orderFlow.currentLocationId(),
  onCashClosed: () => orderFlow.refreshOpenOrders(),
  verifyPassword: async (password) => {
    if (!supabase || !s.username) throw new Error("No hay una sesión autenticada.");
    const { error } = await supabase.auth.signInWithPassword({
      email: authEmailForUsername(s.username),
      password,
    });
    if (error) throw new Error("La contraseña no es correcta.");
  },
});

//Formateo de las estadísticas
// Obtiene la fecha actual usando la zona horaria de Lima.
function limaToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

// Formatea una fecha en una versión corta para mostrarla en la interfaz.
function formatDateShort(value) {
  const [y, m, d] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("es-PE", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date(y, m - 1, d));
}

// Formatea una fecha con el día de la semana y el nombre del mes.
function formatDateLong(value) {
  const [y, m, d] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("es-PE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(y, m - 1, d));
}

function limaDateOf(value) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Lima",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(value));
  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );
  return `${values.year}-${values.month}-${values.day}`;
}

async function refreshOwnAttendanceStatus() {
  if (!supabase || !s.authUserId || !s.user) return;
  const wasOffShift = employeeIsOffShift();
  const { data, error } = await supabase.rpc("attendance_account_statuses", { p_work_date: limaToday() });
  if (error) return;
  s.attendanceStatusLoaded = true;
  attendanceStatusesLoadedAt = Date.now();
  attendanceStatusesLoadedFor = limaToday();
  s.attendanceStatuses = data || [];
  s.ownAttendance = s.attendanceStatuses.find((row) => row.auth_user_id === s.authUserId) || null;
  for (const row of s.attendanceStatuses) {
    const account = s.accounts.find((item) => item.auth_user_id === row.auth_user_id);
    if (account) Object.assign(account, {
      attendance_status: row.status || "Sin turno",
      attendance: row.status === "Trabajando",
      attendance_ever: row.status === "Trabajando" || row.status === "Turno completado",
      attendance_can_check_in: Boolean(row.can_check_in),
      attendance_can_check_out: Boolean(row.can_check_out),
      attendance_occurrence_id: row.occurrence_id || null,
      attendance_prompt_at: row.prompt_at || null,
    });
  }
  if (s.page === "account" || (!wasOffShift && employeeIsOffShift())) render();
  synchronizeAttendanceGuard();
}

function synchronizeAttendanceGuard() {
  if (!s.user || s.role !== "Empleado") {
    if (attendanceGuardDialog?.open) attendanceGuardDialog.close();
    attendanceGuardDialog?.remove(); attendanceGuardDialog = null;
    return;
  }
  if (!s.attendanceStatusLoaded) {
    if (!attendanceGuardDialog) { attendanceGuardDialog = document.createElement("dialog"); attendanceGuardDialog.className = "attendance-guard-dialog"; document.body.appendChild(attendanceGuardDialog); }
    attendanceGuardDialog.dataset.kind = "loading";
    attendanceGuardDialog.innerHTML = '<div class="attendance-guard-content"><span class="attendance-guard-icon">…</span><h2>Verificando tu turno</h2><p>La aplicación estará disponible cuando confirmemos tu estado de asistencia.</p></div>';
    if (!attendanceGuardDialog.open) attendanceGuardDialog.showModal();
    return;
  }
  if (!s.ownAttendance) {
    if (!attendanceGuardDialog) { attendanceGuardDialog = document.createElement("dialog"); attendanceGuardDialog.className = "attendance-guard-dialog"; document.body.appendChild(attendanceGuardDialog); }
    attendanceGuardDialog.dataset.kind = "error";
    attendanceGuardDialog.innerHTML = '<div class="attendance-guard-content"><span class="attendance-guard-icon">!</span><h2>No pudimos validar tu turno</h2><p>Por seguridad, no puedes usar la aplicación hasta que podamos confirmar tu asistencia.</p><button class="btn primary" data-retry-attendance>Reintentar</button></div>';
    attendanceGuardDialog.querySelector("[data-retry-attendance]").onclick = refreshOwnAttendanceStatus;
    if (!attendanceGuardDialog.open) attendanceGuardDialog.showModal();
    return;
  }
  const state = s.ownAttendance,
    status = state.status || "Sin turno",
    prompt = state.prompt_at,
    guardKind = prompt ? "prompt" : status === "Pendiente" ? "pending" : status === "Turno desasignado" ? "unassigned" : ["Sin turno", "Turno completado"].includes(status) ? "off-shift" : "none";
  if (guardKind === "off-shift") {
    if (attendanceGuardDialog?.open) attendanceGuardDialog.close();
    attendanceGuardDialog?.remove(); attendanceGuardDialog = null;
    return;
  }
  if (guardKind === "none") {
    if (attendanceGuardDialog?.open) attendanceGuardDialog.close();
    attendanceGuardDialog?.remove(); attendanceGuardDialog = null;
    return;
  }
  if (!attendanceGuardDialog) {
    attendanceGuardDialog = document.createElement("dialog");
    attendanceGuardDialog.className = "attendance-guard-dialog";
    document.body.appendChild(attendanceGuardDialog);
    attendanceGuardDialog.addEventListener("cancel", (event) => event.preventDefault());
  }
  if (attendanceGuardDialog.dataset.kind !== guardKind || attendanceGuardDialog.dataset.occurrence !== String(state.occurrence_id || "") || attendanceGuardDialog.dataset.notice !== String(state.notice || "")) {
    attendanceGuardDialog.dataset.kind = guardKind;
    attendanceGuardDialog.dataset.occurrence = state.occurrence_id || "";
    attendanceGuardDialog.dataset.notice = state.notice || "";
    if (guardKind === "unassigned") {
      attendanceGuardDialog.innerHTML = '<div class="attendance-guard-content"><span class="attendance-guard-icon">i</span><h2>Te desasignaron de este turno</h2><p>Tu acceso a los espacios operativos se desactivó. Se conservan las marcas registradas; la app no registra una salida ni marca el turno como completado.</p><button class="btn primary" type="button" data-unassigned-accept>Aceptar</button></div>';
      attendanceGuardDialog.querySelector("[data-unassigned-accept]").onclick = () => attendanceGuardDialog.close();
    } else if (guardKind === "pending") {
      attendanceGuardDialog.innerHTML = `<div class="attendance-guard-content"><span class="attendance-guard-icon">!</span><h2>Marca tu asistencia para poder empezar a trabajar</h2><p>La entrada de este turno todavía no aparece registrada.</p><button class="btn primary" type="button" data-attendance-guard-accept>Aceptar</button></div>`;
      attendanceGuardDialog.querySelector("[data-attendance-guard-accept]").onclick = () => {
        if (s.restaurantSettings?.attendance_check_in_self) {
          const self = s.accounts.find((item) => item.auth_user_id === s.authUserId);
          if (self) markAttendanceDialog(self, "check_in");
        } else toast("Pide a un compañero autorizado que marque tu entrada.");
      };
    } else {
      attendanceGuardDialog.innerHTML = `<div class="attendance-guard-content"><span class="attendance-guard-icon">⏱</span><h2>El tiempo considerado para este turno para ti ha acabado</h2><p>Marcaremos salida en <strong data-attendance-countdown>60</strong> s. Refresca tu tiempo o marca salida. El tiempo extra que trabajes se contará en la app, pero no asegura que se te pague más; conversa con tu empleador para declarar la decisión que has tomado.</p><div class="dialog-actions"><button class="btn secondary" type="button" data-refresh-stay>Refrescar estadía</button><button class="btn primary" type="button" data-mark-own-checkout>Marcar salida</button></div></div>`;
      attendanceGuardDialog.querySelector("[data-refresh-stay]").onclick = async () => {
        const { data, error } = await supabase.functions.invoke("attendance-action", { body: { action: "refresh_stay" } });
        if (error || data?.error) { let failure = data?.error; if (!failure && error?.context?.json) try { failure = (await error.context.json())?.error; } catch { } return toast(attendanceMessage(failure || error?.message)); }
        await refreshOwnAttendanceStatus();
      };
      attendanceGuardDialog.querySelector("[data-mark-own-checkout]").onclick = () => {
        const self = s.accounts.find((item) => item.auth_user_id === s.authUserId);
        if (self) markAttendanceDialog(self, "check_out");
      };
    }
  }
  if (!attendanceGuardDialog.open) attendanceGuardDialog.showModal();
  if (guardKind === "prompt") {
    const label = attendanceGuardDialog.querySelector("[data-attendance-countdown]"),
      elapsed = Math.max(0, (Date.now() - new Date(prompt).getTime()) / 1000);
    if (label) label.textContent = String(Math.max(0, Math.ceil(60 - elapsed)));
  }
}

function employeeIsOffShift() {
  return s.role === "Empleado" && s.attendanceStatusLoaded &&
    ["Sin turno", "Turno completado", "Turno desasignado"].includes(s.ownAttendance?.status || "Sin turno");
}

function applyBnwScroll(root = document.body) {
  if (!root) return;
  const elements = [root, ...root.querySelectorAll("*")];
  for (const element of elements) {
    const style = getComputedStyle(element);
    const scrolls = [style.overflowX, style.overflowY].some((value) => value === "auto" || value === "scroll");
    if (scrolls && (element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1))
      element.classList.add("bnwScroll");
  }
}

let bnwScrollObserver = null;
function observeBnwScrolls() {
  if (!document.body || bnwScrollObserver) return;
  applyBnwScroll();
  bnwScrollObserver = new MutationObserver(() => {
    if (bnwScrollObserver.queued) return;
    bnwScrollObserver.queued = true;
    requestAnimationFrame(() => {
      bnwScrollObserver.queued = false;
      applyBnwScroll();
    });
  });
  bnwScrollObserver.observe(document.body, { childList: true, subtree: true });
}

function showOffShiftWorkspaceNotice() {
  if (offShiftNoticeDialog?.open) return;
  const dialog = document.createElement("dialog");
  offShiftNoticeDialog = dialog;
  dialog.className = "attendance-guard-dialog attendance-guard-notice-dialog";
  dialog.innerHTML = '<div class="attendance-guard-content"><span class="attendance-guard-icon">i</span><h2>No puedes interactuar puesto que no estás en turno</h2><p>Podrás usar este espacio cuando comience un turno que tengas asignado.</p><button class="btn primary" type="button" data-off-shift-accept>Aceptar</button></div>';
  dialog.querySelector("[data-off-shift-accept]").onclick = () => dialog.close();
  dialog.addEventListener("close", () => { dialog.remove(); if (offShiftNoticeDialog === dialog) offShiftNoticeDialog = null; });
  document.body.appendChild(dialog);
  dialog.showModal();
}

function startAttendanceWatchers() {
  if (attendancePollTimer) clearInterval(attendancePollTimer);
  if (!s.user) return;
  const today = limaToday();
  if (s.role === "Empleado") {
    if (attendanceStatusesLoadedFor !== today || Date.now() - attendanceStatusesLoadedAt >= 15000)
      refreshOwnAttendanceStatus();
  } else if (s.page === "account" && Date.now() - attendanceStatusesLoadedAt >= 15000) {
    loadAccounts({ refreshData: false });
  }
  attendancePollTimer = setInterval(() => {
    if (s.role === "Empleado") refreshOwnAttendanceStatus();
    else if (s.page === "account") loadAccounts({ refreshData: false });
  }, s.role === "Empleado" ? 5000 : 15000);
  if (s.role !== "Empleado") return;
  let lastSent = 0, queued = false;
  const noteActivity = () => {
    if (!s.user || queued || Date.now() - lastSent < 30000) return;
    queued = true;
    setTimeout(async () => {
      queued = false; lastSent = Date.now();
      if (s.authUserId) await supabase.rpc("attendance_touch", { p_actor_id: s.authUserId });
    }, 800);
  };
  if (!attendanceActivityListenersInstalled) {
    ["pointerdown", "keydown", "touchstart", "wheel"].forEach((name) => document.addEventListener(name, noteActivity, { passive: true }));
    attendanceActivityListenersInstalled = true;
  }
}

const statistics = createStatistics({
  supabase,
  state: s,
  render: () => render(),
  printTicket: (event, options) => orderFlow.printTicket(event, options),
  money,
  esc,
  limaToday,
  formatDateShort,
  formatDateLong,
  canSeeCashOperations: () => hasWorkspaceAccess("orders"),
});
const appearance = createAppearance({ state: s, supabase });
const restaurantSettings = createRestaurantSettings({
  supabase,
  state: s,
  esc,
  toast,
  render: () => render(),
});
const printingRuntime = createPrintingRuntime({ supabase, state: s, esc });

// Devuelve el pedido activo o el borrador actual.
function active() {
  return s.current ? s.orders.find((o) => o.id === s.current) : s.draft;
}

// Calcula el total de los productos y movimientos de un pedido.
function total(o) {
  return o.items.reduce(
    (a, i) => a + (i.special === "out" ? -1 : 1) * i.unit * i.qty,
    0,
  );
}

// Muestra un mensaje temporal de confirmación al usuario.
function toast(t) {
  if (window.__bnwConnectionBlocked) return;
  let e = $("#toast");
  if (!e) return;
  e.textContent = t;
  e.classList.add("show");
  // Keep notifications in the browser top layer so open dialogs and panels
  // cannot cover them. Reopen the popover after later dialogs enter that layer.
  if (typeof e.showPopover === "function") {
    try {
      if (e.matches(":popover-open")) e.hidePopover();
      e.showPopover();
      if (!s.toastLayerObserver) {
        s.toastLayerObserver = new MutationObserver(() => {
          const current = $("#toast");
          if (!current || typeof current.showPopover !== "function") return;
          try {
            if (current.matches(":popover-open")) {
              current.hidePopover();
              current.showPopover();
            }
          } catch { }
        });
        s.toastLayerObserver.observe(document.body, {
          subtree: true,
          attributes: true,
          attributeFilter: ["open"],
        });
      }
    } catch { }
  }
  clearTimeout(s.timer);
  s.timer = setTimeout(() => {
    e.classList.remove("show");
    setTimeout(() => {
      try {
        if (e.matches(":popover-open")) e.hidePopover();
      } catch { }
    }, 220);
  }, 2000);
}

// Muestra un diálogo interno y devuelve si el usuario confirmó la acción.
function confirmInApp(title, message, action = "Confirmar") {
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.className = "password-dialog entity-dialog confirm-dialog";
    d.innerHTML = `<div class="panel-title">${esc(title)}</div><p>${esc(message)}</p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel>Volver</button><button type="button" class="btn danger-button" data-confirm>${esc(action)}</button></div>`;
    let confirmed = false;
    d.querySelector("[data-cancel]").onclick = () => d.close();
    d.querySelector("[data-confirm]").onclick = () => {
      confirmed = true;
      d.close();
    };
    d.addEventListener(
      "close",
      () => {
        d.remove();
        resolve(confirmed);
      },
      { once: true },
    );
    document.body.appendChild(d);
    d.showModal();
  });
}

// Normaliza el nombre de usuario para validarlo y usarlo en autenticación.
function normalizeUsername(value) {
  return value
    .trim()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}
const passwordAllowedSymbols = "!@#$%&*_-+.";
function validAccountPassword(value) {
  const password = String(value ?? "");
  return password.length >= 6 && password.length <= 20 &&
    [...password].every((character) => /^[A-Za-z0-9]$/.test(character) || passwordAllowedSymbols.includes(character));
}
const accountPasswordRequirements = "Usa de 6 a 20 caracteres, sin espacios. Se permiten letras, números y solo estos símbolos comunes: ! @ # $ % & * _ - + .";
function accountPasswordRequirementsMarkup(id) {
  return `<div class="account-password-rules" id="${esc(id)}"><strong>La contraseña debe cumplir:</strong><ul><li>Entre 6 y 20 caracteres</li><li>Sin espacios</li><li>Letras y números, más estos símbolos opcionales: <code>! @ # $ % &amp; * _ - + .</code></li></ul><small data-password-validation aria-live="polite">Aún no cumple los requisitos.</small></div>`;
}
function passwordVisibilityButton(inputId) {
  return `<button type="button" class="password-visibility-toggle" data-password-toggle="${esc(inputId)}" aria-label="Mostrar contraseña" title="Mostrar contraseña"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg></button>`;
}
function bindPasswordVisibility(root) {
  root.querySelectorAll("[data-password-toggle]").forEach((button) => button.addEventListener("click", () => {
    const input = root.querySelector(`#${CSS.escape(button.dataset.passwordToggle)}`);
    if (!input) return;
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    button.setAttribute("aria-label", show ? "Ocultar contraseña" : "Mostrar contraseña");
    button.title = show ? "Ocultar contraseña" : "Mostrar contraseña";
  }));
}
// Construye el correo interno de autenticación a partir del nombre de usuario.
function authEmailForUsername(username) {
  const normalized = normalizeUsername(username);
  if (!/^[a-z0-9._-]{1,49}$/.test(normalized))
    throw new Error(
      "El usuario debe tener hasta 49 caracteres: letras, números, punto, guion o guion bajo.",
    );
  if (!AUTH_EMAIL_BASE || !AUTH_EMAIL_BASE.includes("@"))
    throw new Error("Falta configurar el Gmail base de autenticación.");
  const [local, domain] = AUTH_EMAIL_BASE.toLowerCase().split("@");
  return `${local}+k-${normalized}@${domain}`;
}
function supportsWebPush() {
  return Boolean(window.isSecureContext && "serviceWorker" in navigator && "PushManager" in window &&
    "Notification" in window && typeof Notification.requestPermission === "function");
}
function base64UrlToBytes(value) {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
}
function bytesToBase64Url(value) {
  let binary = "";
  for (const byte of new Uint8Array(value)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function updatePushDeviceAccount(authUserId) {
  if (!("indexedDB" in window)) return Promise.resolve();
  return new Promise((resolve) => {
    const request = indexedDB.open("bnw-push-device", 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains("device-state")) request.result.createObjectStore("device-state");
    };
    request.onerror = () => resolve();
    request.onsuccess = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains("device-state")) {
        database.close();
        resolve();
        return;
      }
      const transaction = database.transaction("device-state", "readwrite");
      const store = transaction.objectStore("device-state");
      if (authUserId) store.put(String(authUserId), "active-account-id");
      else store.delete("active-account-id");
      transaction.oncomplete = () => { database.close(); resolve(); };
      transaction.onerror = () => { database.close(); resolve(); };
      transaction.onabort = () => { database.close(); resolve(); };
    };
  });
}
async function syncWebPushSubscription() {
  if (!supportsWebPush() || Notification.permission !== "granted" || !supabase || !s.user || !s.authUserId) return false;
  if (pushSetupPromise) return pushSetupPromise;
  pushSetupPromise = (async () => {
    const registration = await navigator.serviceWorker.register("/service-worker.js", { scope: "/", updateViaCache: "none" });
    await navigator.serviceWorker.ready;
    const { data: config, error: configError } = await supabase.functions.invoke("push-notifications", {
      body: { action: "public_key" },
    });
    if (configError || !config?.public_key) throw configError || new Error("push_public_key_unavailable");
    const applicationServerKey = base64UrlToBytes(config.public_key);
    let subscription = await registration.pushManager.getSubscription();
    if (subscription?.options?.applicationServerKey &&
      bytesToBase64Url(subscription.options.applicationServerKey) !== config.public_key) {
      await subscription.unsubscribe();
      subscription = null;
    }
    if (!subscription) subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey,
    });
    const { error: saveError } = await supabase.functions.invoke("push-notifications", {
      body: { action: "register", subscription: subscription.toJSON() },
    });
    if (saveError) throw saveError;
    return true;
  })().catch((error) => {
    console.error("No se pudo registrar este dispositivo para notificaciones", error?.message || error);
    return false;
  }).finally(() => { pushSetupPromise = null; });
  return pushSetupPromise;
}
async function unregisterWebPushDevice() {
  if (pushCleanupPromise) return pushCleanupPromise;
  pushCleanupPromise = (async () => {
    try {
      if (!supportsWebPush()) return;
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();
      if (!subscription) return;
      if (supabase && s.user) {
        await supabase.functions.invoke("push-notifications", {
          body: { action: "unregister", endpoint: subscription.endpoint },
        });
      }
      await subscription.unsubscribe();
    } catch (error) {
      console.warn("No se pudo desvincular este dispositivo para notificaciones", error?.message || error);
    }
  })().finally(() => { pushCleanupPromise = null; });
  return pushCleanupPromise;
}
function synchronizeWebPushPermission() {
  if (document.visibilityState === "hidden" || !s.user) return;
  if (!supportsWebPush()) return;
  if (Notification.permission === "granted") void syncWebPushSubscription();
  else if (Notification.permission === "denied") void unregisterWebPushDevice();
}
async function requestWebPushFromLogin(button) {
  const status = $("#login-notification-status");
  if (!supportsWebPush()) {
    if (status) status.textContent = "Este navegador no admite notificaciones en segundo plano.";
    return;
  }
  if (Notification.permission === "denied") {
    if (status) status.textContent = "Las notificaciones están bloqueadas. Puedes permitirlas desde los ajustes del navegador o del dispositivo.";
    return;
  }
  button.disabled = true;
  try {
    const permission = Notification.permission === "granted"
      ? "granted"
      : await Notification.requestPermission();
    if (permission === "granted") {
      if (s.user) {
        const registered = await syncWebPushSubscription();
        if (!registered) {
          if (status) status.textContent = "El permiso está activo, pero no se pudo registrar este dispositivo. Revisa tu conexión e inténtalo otra vez.";
          return;
        }
        if (status) status.textContent = "Notificaciones activas para este dispositivo.";
      } else if (status) status.textContent = "Permiso activado para este dispositivo. Se registrará al iniciar sesión.";
    } else if (status) {
      status.textContent = "No se activaron las notificaciones. Puedes cambiarlo desde los ajustes del navegador o del dispositivo.";
    }
  } catch (error) {
    if (status) status.textContent = "No se pudo activar el permiso de notificaciones. Inténtalo desde los ajustes del navegador.";
    console.warn("El navegador no pudo solicitar permiso para notificaciones", error?.message || error);
  } finally {
    button.disabled = false;
  }
}
// Carga el perfil y la sede asociados a la cuenta autenticada.
async function loadAuthenticatedProfile(user) {
  s.restaurantSuspended = false;
  const { data: profile, error } = await supabase
    .from("accounts")
    .select(
      "auth_user_id,restaurant_id,role_ids,assistance_id,username,display_name,avatar_path,location_id,is_active",
    )
    .eq("auth_user_id", user.id)
    .single();
  if (error || !profile)
    throw new Error("La cuenta no está vinculada a un restaurante activo.");
  if (!profile.is_active)
    throw new Error(
      "Esta cuenta está desactivada. Contacta al administrador del restaurante.",
    );

  const { data: restaurant, error: restaurantError } = await supabase
    .from("restaurants")
    .select("id,name,status,logo_path,needs,available_role_ids")
    .eq("id", profile.restaurant_id)
    .maybeSingle();
  if (restaurantError)
    throw new Error("No se pudo validar el restaurante. Intenta de nuevo.");
  if (!restaurant || restaurant.status !== "active") {
    s.restaurantSuspended = true;
    return;
  }

  const roleIds = Array.isArray(profile.role_ids) ? profile.role_ids : [];
  const { data: roles, error: roleError } = await supabase
    .from("roles")
    .select("id,key,name,permissions")
    .in("id", roleIds);
  if (roleError || !roles?.length)
    throw new Error("No se pudo cargar el rol de esta cuenta.");
  const roleKeys = roles.map((role) => role.key);
  const isAdmin = roleKeys.includes("admin");

  s.restaurantId = restaurant.id;
  s.restaurantName = restaurant.name || "";
  s.attendanceStatusLoaded = false;
  s.ownAttendance = null;
  s.restaurantNeeds = restaurant.needs || [];
  s.availableRoleIds = restaurant.available_role_ids || [];
  s.availableRoles = [];
  s.restaurantLogoPath = restaurant.logo_path || null;
  // Keep session validation independent from optional UI migrations. The
  // settings loader reads logo_enabled when that migration is available.
  s.restaurantLogoEnabled = true;
  let site = "Todas las sedes";
  if (profile.location_id) {
    const { data: location, error: locationError } = await supabase
      .from("locations")
      .select("name")
      .eq("id", profile.location_id)
      .single();
    if (locationError || !location)
      throw new Error("No se pudo cargar la sede asignada a esta cuenta.");
    site = location.name;
  }
  s.username = profile.username;
  s.user = profile.display_name;
  s.userAvatarUrl = null;
  const ownAvatarPath = profile.avatar_path;
  if (typeof ownAvatarPath === "string" && ownAvatarPath.startsWith(`${restaurant.id}/accounts/${profile.auth_user_id}/`)) {
    const { data: avatar } = await supabase.storage.from("restaurant-assets").createSignedUrl(ownAvatarPath, 86400);
    s.userAvatarUrl = avatar?.signedUrl || null;
  }
  s.role = isAdmin ? "Administrador" : "Empleado";
  s.roleKey = isAdmin
    ? "admin"
    : roleKeys.includes("employee")
      ? "employee"
      : roleKeys[0] || "employee";
  s.roleIds = roleIds;
  s.roleKeys = roleKeys;
  s.roleId = roleIds[0] || null;
  s.roleLabel = roles.map((role) => role.name).join(" · ") || s.role;
  s.site = site;
  s.authUserId = profile.auth_user_id;
  await updatePushDeviceAccount(s.authUserId);
  s.locationId = profile.location_id;
  await restaurantSettings.load();
  appearance.apply();
  printingRuntime.start();
}
// Valida las credenciales e inicia la sesión del usuario.
async function submitLogin() {
  const button = $("#login"),
    message = $("#login-error"),
    username = $("#username").value,
    password = $("#password").value;
  message.textContent = "";
  if (!username.trim() || !password) {
    message.textContent = "Escribe tu usuario y contraseña.";
    return;
  }
  if (!supabase) {
    message.textContent = "Falta configurar la conexión con Supabase.";
    return;
  }
  button.disabled = true;
  button.textContent = "Validando…";
  try {
    const email = authEmailForUsername(username);
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });
    if (error) throw new Error("Usuario o contraseña incorrectos.");
    await loadAuthenticatedProfile(data.user);
    if (s.restaurantSuspended) {
      await supabase.auth.signOut();
      render();
      return;
    }
    s.page = "orders";
    await loadAccounts();
    render();
    orderFlow.enter("orders");
    startAttendanceWatchers();
    if (supportsWebPush() && Notification.permission === "granted") void syncWebPushSubscription();
  } catch (error) {
    message.textContent = error.message || "No se pudo iniciar sesión.";
    if (supabase) await supabase.auth.signOut();
  } finally {
    if ($("#login")) {
      $("#login").disabled = false;
      $("#login").textContent = "Iniciar sesión";
    }
  }
}
// Genera la vista del formulario de inicio de sesión.
function login() {
  return '<main class="login"><section class="login-card"><header class="login-header"><div class="login-brand"><img src="/assets/black-white-logo.svg" alt="Black&White POS"></div><button class="circularOnHeader" id="login-push-notifications" type="button" aria-label="Activar notificaciones" title="Activar notificaciones"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg></button></header><p id="login-notification-status" class="login-notification-status" role="status" aria-live="polite"></p><h1>Qué bueno verte</h1><p>Inicia sesión con tu nombre de usuario.</p><form id="login-form"><div class="field"><label for="username">Nombre de usuario</label><input id="username" autocomplete="username" placeholder="Tu nombre de usuario" required></div><div class="field"><label for="password">Contraseña</label><input id="password" type="password" autocomplete="current-password" placeholder="Tu contraseña" required></div><button class="btn primary full" id="login" type="submit">Iniciar sesión</button><p id="login-error" class="login-error" role="alert"></p></form></section></main>';
}
// Inicializa la sesión, los datos iniciales y los listeners de autenticación.
async function initializeApp() {
  observeBnwScrolls();
  if (!supabase) {
    render();
    return;
  }
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (session) {
    try {
      await loadAuthenticatedProfile(session.user);
      if (s.restaurantSuspended) await supabase.auth.signOut();
    } catch {
      await supabase.auth.signOut();
    }
  }
  if (s.user && !s.restaurantSuspended) await loadAccounts();
  render();
  if (s.user) {
    orderFlow.enter(s.page);
    startAttendanceWatchers();
    if (supportsWebPush() && Notification.permission === "granted") void syncWebPushSubscription();
  }
  window.addEventListener("focus", synchronizeWebPushPermission);
  document.addEventListener("visibilitychange", synchronizeWebPushPermission);
  supabase.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") {
      void updatePushDeviceAccount(null);
      if (!s.user) return;
      printingRuntime.stop();
      orderFlow.cleanup();
      workspaces.cleanup();
      cashier.reset();
      if (attendancePollTimer) clearInterval(attendancePollTimer);
      attendanceGuardDialog?.close(); attendanceGuardDialog?.remove(); attendanceGuardDialog = null;
      accountsStaticSnapshot = null;
      accountsLoadSequence += 1;
      s.accountsLoadedKey = null;
      attendanceStatusesLoadedAt = 0;
      attendanceStatusesLoadedFor = "";
      s.user = null;
      s.authUserId = null;
      s.locationId = null;
      s.current = null;
      s.orders = [];
      s.draft = { items: [], note: "" };
      s.orderTableId = null;
      s.orderTableLabel = "";
      render();
    }
  });
}
function hasWorkspaceAccess(workspace) {
  const keys = new Set(s.roleKeys || []);
  if (keys.has("admin")) return true;
  const rolesByWorkspace = {
    orders: ["cashier"],
    kitchen: ["cook"],
    bar: ["barista", "bartender"],
    salon: ["waiter", "host"],
    crm: ["social_manager"],
    delivery: ["courier"],
    catalog: ["cook"],
  };
  // El rol especial Empleado representa la unión de los roles operativos
  // habilitados para el restaurante; no concede Configuración.
  if (keys.has("employee")) {
    const available = new Set((s.availableRoleIds || []).map(String));
    const enabledKeys = new Set((s.availableRoles || [])
      .filter((role) => available.has(String(role.id)))
      .map((role) => role.key));
    const mappedRoleKeys = new Set(Object.values(rolesByWorkspace).flat());
    if (![...enabledKeys].some((key) => mappedRoleKeys.has(key))) enabledKeys.add("cashier");
    if (workspace === "delivery") return enabledKeys.has("courier");
    return (rolesByWorkspace[workspace] || []).some((key) => enabledKeys.has(key));
  }
  return (rolesByWorkspace[workspace] || []).some((key) => keys.has(key));
}

function defaultWorkspaceForAccount() {
  for (const workspace of [
    "orders",
    "crm",
    "delivery",
    "kitchen",
    "bar",
    "salon",
    "account",
  ]) {
    if (workspace === "account" || hasWorkspaceAccess(workspace))
      return workspace;
  }
  return "account";
}

function canOpenWorkspace(page) {
  if (page === "settings") return s.role === "Administrador";
  if (page === "catalog")
    return s.role === "Administrador" || ((s.restaurantNeeds || []).includes("kitchen") && hasWorkspaceAccess("catalog"));
  const requiredNeed = {
    crm: "crm",
    delivery: "delivery",
    kitchen: "kitchen",
    bar: "kitchen",
    salon: "salon",
  }[page];
  if (requiredNeed && !(s.restaurantNeeds || []).includes(requiredNeed))
    return false;
  return ["orders", "cash", "crm", "delivery", "kitchen", "bar", "salon"].includes(page)
    ? hasWorkspaceAccess(page === "cash" ? "orders" : page)
    : true;
}

// Genera los botones de navegación según los permisos de los roles asignados.
function nav(m) {
  const needs = s.restaurantNeeds || [];
  const offShift = employeeIsOffShift();
  const socialManager = (s.roleKeys || []).includes("social_manager");
  const list = [["account", "", "Cuenta"]];
  if (socialManager) list.push(["stats", "", "Estadísticas"]);
  if (needs.includes("crm") && hasWorkspaceAccess("crm")) list.push(["crm", "", "CRM"]);
  if (!socialManager) list.push(["stats", "", "Estadísticas"]);
  if (needs.includes("delivery") && hasWorkspaceAccess("delivery"))
    list.push(["delivery", "", "Servicio de Delivery"]);
  if (hasWorkspaceAccess("orders"))
    list.push(["orders", "", m ? "Pedidos" : "Flujo de pedidos"]);
  if (needs.includes("kitchen") && hasWorkspaceAccess("kitchen")) {
    list.push(["kitchen", "", "Cocina"]);
  }
  if (
    needs.includes("kitchen") &&
    s.restaurantSettings?.kitchen_has_separate_bar &&
    hasWorkspaceAccess("bar")
  ) {
    list.push(["bar", "", "Barra"]);
  }
  if (needs.includes("salon") && hasWorkspaceAccess("salon"))
    list.push(["salon", "", "Salón"]);
  if (needs.includes("kitchen") && hasWorkspaceAccess("catalog"))
    list.push(["catalog", "", "Catálogo"]);
  if (s.role === "Administrador") {
    list.push(["settings", "", "Configuración"]);
  }
  const icons = {
    account: '<circle cx="9" cy="8" r="3.2"/><path d="M2.7 20v-1.5a6.3 6.3 0 0 1 12.6 0V20M16 5.2a3.2 3.2 0 0 1 0 6.2m2.1 2.5a5.2 5.2 0 0 1 3.2 4.8V20"/>',
    crm: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2.2"/><path d="M5.5 16a3.5 3.5 0 0 1 7 0m2-5h3.5m-3.5 3h3.5"/>',
    stats: '<path d="M3 20.5h18"/><rect x="5" y="12" width="2.8" height="7" rx=".8"/><rect x="10.5" y="8.5" width="2.8" height="10.5" rx=".8"/><rect x="16" y="4" width="2.8" height="15" rx=".8"/>',
    delivery: '<circle cx="6.5" cy="18" r="2.2"/><circle cx="18" cy="18" r="2.2"/><path d="M8.7 18h5.1l2.2-5.5h3l1.3 2.7M4.3 18H3m6-8h5.1l2.3 2.5M10.5 7.5h5.1v3h-5.1zM3.5 13h4.2"/>',
    orders: '<path d="M12 5v14M5 12h14"/>',
    kitchen: '<path d="M5 10h14l-1 10H6L5 10Zm-1 0h16M8 6c0-1.4 1.1-1.6 1.1-3m3.1 3c0-1.4 1.1-1.6 1.1-3m3.1 3c0-1.4 1.1-1.6 1.1-3M8 14h8"/>',
    bar: '<path d="M5 4h14l-5.5 7v8.5h-3V11L5 4Zm4.4 3h5.2m-3.1 4h3.1M8 21h8"/>',
    salon: '<path d="M4 8h16v2H4zM6 10v9m12-9v9M3 19h18"/><circle cx="12" cy="9" r="1.25"/>',
    catalog: '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><rect x="13" y="13" width="8" height="8" rx="1.5"/>',
    settings: '<path d="M10 2h4l.5 2.5c.6.15 1.2.4 1.7.7l2.2-1.2 2.8 2.8-1.2 2.2c.3.5.55 1.1.7 1.7l2.5.5v4l-2.5.5c-.15.6-.4 1.2-.7 1.7l1.2 2.2-2.8 2.8-2.2-1.2c-.5.3-1.1.55-1.7.7L14 22h-4l-.5-2.5c-.6-.15-1.2-.4-1.7-.7l-2.2 1.2-2.8-2.8 1.2-2.2c-.3-.5-.55-1.1-.7-1.7L.8 12.8v-4l2.5-.5c.15-.6.4-1.2.7-1.7L2.8 4.4l2.8-2.8 2.2 1.2c.5-.3 1.1-.55 1.7-.7z"/><circle cx="12" cy="12" r="3.1"/>',
  };
  const icon = (key) => `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[key] || icons.orders}</svg>`;
  return list
    .map(
      (x) =>
        '<button data-page="' +
        x[0] +
        '" class="' +
        [s.page === x[0] ? "active" : "", offShift && !["account", "stats"].includes(x[0]) ? "off-shift-locked" : ""].filter(Boolean).join(" ") +
        '"><span class="nav-icon ' +
        "nav-icon-art" +
        '">' +
        icon(x[0], x[1]) +
        "</span>" +
        x[2] +
        "</button>",
    )
    .join("");
}
// Devuelve el título correspondiente a la página activa.
function title() {
  return {
    orders: "Flujo de pedidos",
    stats: "Estadísticas",
    account: "Cuenta",
    catalog: "Catálogo",
    settings: "Configuración",
    crm: "CRM",
    kitchen: "Cocina",
    bar: "Barra",
    salon: "Salón",
    delivery: "Servicio de Delivery",
    cash: "Caja",
  }[s.page];
}
// Presenta la marca del restaurante después de autenticar la cuenta.
function restaurantBrandMarkup(placement) {
  const name = (s.restaurantName || "Restaurante").trim();
  const initials = name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0] || "")
    .join("")
    .toLocaleUpperCase("es");
  const mark = s.restaurantLogoEnabled !== false && s.restaurantLogoUrl
    ? `<img class="restaurant-brand-mark" src="${esc(s.restaurantLogoUrl)}" alt="Logo de ${esc(name)}">`
    : `<span class="restaurant-brand-mark restaurant-brand-fallback" aria-hidden="true">${esc(initials || "R")}</span>`;
  return `<div class="restaurant-brand ${placement}" title="${esc(name)}">${mark}<span class="restaurant-brand-name">${esc(name)}</span></div>`;
}
// Genera la estructura principal de la aplicación.
function shell() {
  const today = limaToday(),
    shownDate =
      s.page === "account" && s.role === "Administrador"
        ? s.accountDate || today
        : today,
    shownLabel =
      s.page === "stats" ? statistics.headerLabel() : s.page === "salon" ? workspaces.headerLabel() : formatDateLong(shownDate);
  return (
    `<div class="shell${s.sidebarCollapsed ? " sidebar-collapsed" : ""}"><aside class="sidebar">` +
    `<button type="button" class="sidebar-brand sidebar-collapse-toggle" data-sidebar-toggle aria-label="${s.sidebarCollapsed ? "Expandir menú" : "Colapsar menú"}" title="${s.sidebarCollapsed ? "Expandir menú" : "Colapsar menú"}" aria-expanded="${!s.sidebarCollapsed}">` +
    (s.sidebarCollapsed
      ? '<svg class="sidebar-list-toggle" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r=".8"/><circle cx="4" cy="12" r=".8"/><circle cx="4" cy="18" r=".8"/></svg>'
      : restaurantBrandMarkup("sidebar-brand-content")) +
    '</button>' +
    `<div><button type="button" class="nav-label sidebar-workspace-toggle sidebar-collapse-toggle" data-sidebar-toggle aria-label="${s.sidebarCollapsed ? "Expandir menú desde Espacio de trabajo" : "Colapsar menú desde Espacio de trabajo"}" title="${s.sidebarCollapsed ? "Expandir menú" : "Colapsar menú"}" aria-expanded="${!s.sidebarCollapsed}"><span>Espacio de trabajo</span></button><nav class="nav">` +
    nav(false) +
    '</nav></div><div class="profile"><div class="avatar">' +
    (s.userAvatarUrl ? `<img src="${esc(s.userAvatarUrl)}" alt="Foto de ${esc(s.user)}">` :
      esc(
        (s.user || "")
          .split(" ")
          .map((x) => x[0])
          .join("")
          .slice(0, 2)
          .toUpperCase(),
      )) +
    '</div><div><div class="person">' +
    esc(s.user) +
    '</div><div class="meta">' +
    esc(s.roleLabel || s.role) +
    " · " +
    (s.role === "Administrador" ? "Todas las sedes" : s.site) +
    '</div></div></div></aside><main class="work"><header class="topbar">' +
    restaurantBrandMarkup("mobile-brand") +
    '<div><div class="top-title">' +
    title() +
    '</div><div class="top-sub"><span>' +
    shownLabel +
    '</span></div></div><div class="top-right">' +
    (s.page === "account" ? appearance.buttonMarkup() : "") +
    (s.page === "crm" ? workspaces.crmHeaderButton() : s.page === "salon" ? workspaces.headerButton() : s.page === "delivery" ? workspaces.deliveryHeaderButton() : "") +
    (["orders", "cash"].includes(s.page) ? cashier.headerButton() : "") +
    '<button class="btn secondary" id="logout" style="padding:8px 10px;font-size:10px">Salir</button></div></header><div class="content">' +
    page() +
    '</div></main><nav class="mobile-nav ' +
    (s.role === "Administrador" ? "admin-nav" : "") +
    '">' +
    nav(true) +
    '</nav></div><div class="toast" id="toast" popover="manual" role="status" aria-live="polite"></div>'
  );
}
// Selecciona y renderiza el contenido de la página activa.
function page() {
  return s.page === "cash"
    ? cashier.render()
    : s.page === "orders"
      ? orderFlow.renderOrders()
      : s.page === "catalog"
        ? orderFlow.renderCatalog()
        : s.page === "stats"
          ? statistics.render()
          : s.page === "settings" && s.role === "Administrador"
            ? restaurantSettings.render()
            : ["crm", "kitchen", "bar", "salon", "delivery"].includes(s.page)
              ? workspaces.render(s.page)
              : account();
}
// Genera la vista del flujo de pedidos y sus productos disponibles.
function orders() {
  let o = active(),
    p = products.filter(
      (x) =>
        (s.category === "Todos" || x.category === s.category) &&
        (x.name.toLowerCase().includes(s.query.toLowerCase()) ||
          x.tag.toLowerCase().includes(s.query.toLowerCase())),
    );
  let cats = categories
    .map(
      (c) =>
        '<button class="chip ' +
        (s.category === c ? "active" : "") +
        '" data-cat="' +
        c +
        '">' +
        c +
        "</button>",
    )
    .join("");
  let cards = p
    .map(
      (x) =>
        '<button class="product ' +
        (x.special ? "special " + x.special : "") +
        '" data-product="' +
        x.id +
        '"><span><span class="pname">' +
        x.name +
        '</span><span class="tag">' +
        x.tag +
        '</span></span><span class="price">' +
        (x.special ? "Agregar monto" : money(x.price)) +
        "</span></button>",
    )
    .join("");
  let lines = o.items.length
    ? o.items
      .map(
        (i, n) =>
          '<div class="line"><div><div class="lname">' +
          esc(i.name) +
          (i.special === "in"
            ? " · ingreso"
            : i.special === "out"
              ? " · egreso"
              : "") +
          '</div><div class="caption">' +
          money(i.unit) +
          " " +
          (i.special ? "movimiento" : "c/u") +
          '</div><div class="controls"><button data-line="dec" data-index="' +
          n +
          '">−</button><span>' +
          i.qty +
          '</span><button data-line="inc" data-index="' +
          n +
          '">+</button></div></div><div><div class="ltotal">' +
          money(i.unit * i.qty * (i.special === "out" ? -1 : 1)) +
          '</div><button class="remove" data-line="remove" data-index="' +
          n +
          '">Quitar</button></div></div>',
      )
      .join("")
    : '<div class="empty"><span>☕</span>Agrega productos para empezar</div>';
  let opens = s.orders.length
    ? s.orders
      .map(
        (a) =>
          '<article class="open-card" data-open="' +
          a.id +
          '"><div class="open-row"><span class="open-id">' +
          a.id +
          '</span><span class="badge">Sin pagar</span></div><div class="open-meta"><span>' +
          a.items.reduce((n, i) => n + i.qty, 0) +
          " productos</span><strong>" +
          money(total(a)) +
          "</strong></div></article>",
      )
      .join("")
    : '<div class="empty" style="padding:10px 0">Aquí aparecerán los pedidos que dejes sin pagar.</div>';
  return (
    '<section class="page-head"><div><div class="eyebrow">Punto de venta</div><h1>Toma un pedido</h1><p class="desc">' +
    (s.role === "Administrador"
      ? "Sede seleccionada: " + s.site
      : "Registrando ventas para " + s.site) +
    '</p></div><button class="btn primary" id="new">＋ Nuevo pedido</button></section><div class="layout"><section class="panel"><div class="panel-head"><div class="panel-title">Menú</div><input class="search" id="search" placeholder="⌕  Buscar producto" value="' +
    esc(s.query) +
    '"></div><div class="chips">' +
    cats +
    '</div><div class="products">' +
    (cards || '<div class="empty">No hay coincidencias</div>') +
    '</div></section><aside class="panel order"><div class="order-head"><div><div class="order-title">' +
    (s.current ? "Pedido " + s.current : "Pedido nuevo") +
    '</div><div class="order-sub">' +
    (s.current ? "Sin pagar" : "Temporal") +
    " · " +
    s.site +
    '</div></div><div class="tools"><button class="icon" id="new-icon">＋</button><button class="icon" id="delete">×</button></div></div><div class="lines">' +
    lines +
    '</div><div class="notes"><textarea id="note" placeholder="Nota para este pedido…">' +
    esc(o.note || "") +
    '</textarea></div><div class="sum"><div class="sumrow"><span>Saldo del pedido</span><span>' +
    money(total(o)) +
    '</span></div><div class="sumrow total"><span>Total</span><span>' +
    money(total(o)) +
    '</span></div><button class="pay" id="pay" ' +
    (o.items.length ? "" : "disabled") +
    '>Registrar pago</button></div></aside></div><section class="open-section"><div class="open-heading"><h2>Pedidos abiertos</h2><span>' +
    s.orders.length +
    ' sin pagar</span></div><div class="open-grid">' +
    opens +
    "</div></section>"
  );
}
// Carga las cuentas, sedes y datos de asistencia desde Supabase.
async function loadAccounts({ refreshData = true } = {}) {
  if (!supabase || !s.restaurantId) return;
  const requestId = ++accountsLoadSequence;
  const loadErrorMessage = "No se pudo cargar información sobre las cuentas registradas. Por favor, intenta recargar la página.";
  const today = limaToday();
  if (s.role === "Administrador" && !s.accountDate) s.accountDate = today;
  const statusDate = s.role === "Administrador" ? (s.accountDate || today) : today;
  const cacheKey = `${s.restaurantId}:${s.authUserId}:${s.role}:${s.locationId || "all"}:fees-${s.restaurantSettings?.employee_fee_calculation_enabled ? "on" : "off"}`;
  const staticSnapshot = accountsStaticSnapshot;
  const cached = staticSnapshot?.key === cacheKey &&
    Date.now() - staticSnapshot.savedAt < 300000;
  if (!refreshData && cached) {
    const shouldRestoreCachedAccounts = s.accountsLoadedKey === cacheKey && Boolean(s.accountsError);
    s.accountsError = "";
    if (shouldRestoreCachedAccounts) render();
    let data, error;
    try {
      ({ data, error } = await supabase.rpc("attendance_account_statuses", { p_work_date: statusDate }));
    } catch {
      if (requestId !== accountsLoadSequence) return;
      s.accountsError = loadErrorMessage;
      render();
      return;
    }
    if (requestId !== accountsLoadSequence) return;
    if (accountsStaticSnapshot !== staticSnapshot) {
      await loadAccounts({ refreshData: true });
      return;
    }
    if (error) {
      s.accountsError = loadErrorMessage;
      render();
      return;
    }
    const nextAttendanceStatuses = data || [];
    const statuses = new Map(nextAttendanceStatuses.map((item) => [item.auth_user_id, item]));
    const nextAccounts = staticSnapshot.accounts.map((account) => {
      const status = statuses.get(account.auth_user_id) || {};
      return {
        ...account,
        attendance: status.status === "Trabajando",
        attendance_ever: status.status === "Trabajando" || status.status === "Turno completado",
        attendance_status: status.status || "Sin turno",
        attendance_can_check_in: Boolean(status.can_check_in),
        attendance_can_check_out: Boolean(status.can_check_out),
        attendance_occurrence_id: status.occurrence_id || null,
        attendance_prompt_at: status.prompt_at || null,
        attendance_location: staticSnapshot.locations.find((location) => location.id === status.location_id)?.name || "",
      };
    });
    s.accounts = nextAccounts;
    s.locations = staticSnapshot.locations;
    s.availableRoles = staticSnapshot.availableRoles;
    s.accountDataDates = staticSnapshot.accountDataDates;
    s.attendanceStatuses = nextAttendanceStatuses;
    s.ownAttendance = nextAttendanceStatuses.find((item) => item.auth_user_id === s.authUserId) || null;
    s.accountsError = "";
    s.attendanceStatusLoaded = true;
    attendanceStatusesLoadedAt = Date.now();
    attendanceStatusesLoadedFor = statusDate;
    render();
    synchronizeAttendanceGuard();
    return;
  }
  const hasCurrentAccounts = s.accountsLoadedKey === cacheKey;
  const shouldRestoreCurrentAccounts = hasCurrentAccounts && Boolean(s.accountsError);
  s.accountsLoading = !hasCurrentAccounts;
  s.accountsError = "";
  if (!hasCurrentAccounts || shouldRestoreCurrentAccounts) render();
  let queryResults;
  try {
    queryResults = await Promise.all([
      supabase
        .from("accounts")
        .select(
          "auth_user_id,restaurant_id,username,display_name,avatar_path,role_ids,schedule_ids,assistance_id,location_id,is_active,created_at,locations(name)",
        )
        .eq("restaurant_id", s.restaurantId)
        .order("display_name"),
      // Platform operators can read across restaurants through RLS; keep this UI query tenant-scoped.
      supabase
        .from("locations")
        .select(
          "id,name,address,location_hours(id,weekday,period_order,opens_at,closes_at,closed,ends_next_day)",
        )
        .eq("restaurant_id", s.restaurantId)
        .eq("is_active", true)
        .order("name"),
      supabase
        .from("account_shift_assignments")
        .select("id,restaurant_id,auth_user_id,location_id,location_hour_id,work_start_minute,work_minutes,location_hours(id,weekday,period_order,opens_at,closes_at,ends_next_day,closed)")
        .eq("restaurant_id", s.restaurantId),
      supabase
        .from("roles")
        .select("id,key,name,permissions,sort_order")
        .order("sort_order"),
      supabase.rpc("attendance_account_statuses", {
        p_work_date: statusDate,
      }),
      s.restaurantSettings?.employee_fee_calculation_enabled
        ? supabase.from("employee_hourly_rates").select("auth_user_id,rate").eq("restaurant_id", s.restaurantId)
        : Promise.resolve({ data: [], error: null }),
    ]);
  } catch {
    if (requestId !== accountsLoadSequence) return;
    s.accountsLoading = false;
    accountsStaticSnapshot = null;
    s.accountsError = loadErrorMessage;
    render();
    return;
  }
  if (requestId !== accountsLoadSequence) return;
  const [accountsResult, locationsResult, shiftAssignmentsResult, rolesResult, attendanceResult, ratesResult] = queryResults;
  const loadError = [
    accountsResult,
    locationsResult,
    shiftAssignmentsResult,
    rolesResult,
    attendanceResult,
    ratesResult,
  ].find((result) => result.error)?.error;
  if (loadError) {
    s.accountsLoading = false;
    accountsStaticSnapshot = null;
    s.accountsError = loadErrorMessage;
    render();
    return;
  }
  const shiftsByAccount = new Map();
  for (const assignment of shiftAssignmentsResult.data || []) {
    const list = shiftsByAccount.get(assignment.auth_user_id) || [];
    if (assignment.location_hours && !assignment.location_hours.closed) list.push({
      ...assignment.location_hours,
      location_hour_id: assignment.location_hour_id,
      work_start_minute: assignment.work_start_minute,
      work_minutes: assignment.work_minutes,
    });
    shiftsByAccount.set(assignment.auth_user_id, list);
  }
  for (const shifts of shiftsByAccount.values())
    shifts.sort((a, b) => Number(a.weekday) - Number(b.weekday) || Number(a.period_order) - Number(b.period_order));
  const roleById = new Map(
    (rolesResult.data || []).map((item) => [item.id, item]),
  );
  const ratesByAccount = new Map((ratesResult.data || []).map((item) => [item.auth_user_id, Number(item.rate)]));
  const statusesByAccount = new Map((attendanceResult.data || []).map((row) => [row.auth_user_id, row]));
  const allowedRoles = new Set(s.availableRoleIds || []);
  const nextLocations = locationsResult.data || [];
  const nextAvailableRoles = (rolesResult.data || []).filter((role) =>
    allowedRoles.has(role.id),
  );
  const accountRows = (accountsResult.data || []).filter(
    (item) => item.is_active,
  );
  const avatarPaths = accountRows
    .filter((account) => typeof account.avatar_path === "string" && account.avatar_path.startsWith(`${s.restaurantId}/accounts/${account.auth_user_id}/`))
    .map((account) => account.avatar_path);
  const avatarUrlsByPath = new Map();
  if (avatarPaths.length) {
    try {
      const { data: signedAvatars, error: avatarError } = await supabase.storage
        .from("restaurant-assets")
        .createSignedUrls([...new Set(avatarPaths)], 86400);
      if (avatarError) console.warn("No se pudieron mostrar las fotos de las cuentas", avatarError);
      for (const avatar of signedAvatars || []) if (avatar.path && avatar.signedUrl) avatarUrlsByPath.set(avatar.path, avatar.signedUrl);
    } catch (error) {
      console.warn("No se pudieron mostrar las fotos de las cuentas", error);
    }
  }
  if (requestId !== accountsLoadSequence) return;
  const nextAccounts = accountRows.map((a) => {
    const roleIds = Array.isArray(a.role_ids) ? a.role_ids : [];
    const accountRoles = roleIds.map((id) => roleById.get(id)).filter(Boolean);
    const attendance = statusesByAccount.get(a.auth_user_id) || {};
    const assignedShifts = shiftsByAccount.get(a.auth_user_id) || [];
    return {
      auth_user_id: a.auth_user_id,
      username: a.username,
      display_name: a.display_name,
      avatar_path: a.avatar_path || null,
      avatar_url: avatarUrlsByPath.get(a.avatar_path) || "",
      role_ids: roleIds,
      role_keys: accountRoles.map((role) => role.key),
      role_names: accountRoles.map((role) => role.name),
      role: accountRoles.some((role) => role.key === "admin")
        ? "admin"
        : accountRoles.some((role) => role.key === "employee")
          ? "employee"
          : accountRoles[0]?.key || "employee",
      role_name:
        accountRoles.map((role) => role.name).join(" · ") || "Empleado",
      location_id: a.location_id,
      site: a.locations?.name || "Todas las sedes",
      is_active: a.is_active,
      created_at: a.created_at,
      assistance_id: a.assistance_id,
      attendance: attendance.status === "Trabajando",
      attendance_ever: attendance.status === "Trabajando" || attendance.status === "Turno completado",
      attendance_status: attendance.status || "Sin turno",
      attendance_can_check_in: Boolean(attendance.can_check_in),
      attendance_can_check_out: Boolean(attendance.can_check_out),
      attendance_occurrence_id: attendance.occurrence_id || null,
      attendance_prompt_at: attendance.prompt_at || null,
      attendance_location:
        nextLocations.find((location) => location.id === attendance.location_id)?.name || "",
      schedules: assignedShifts,
      weekly_minutes: assignedShifts.reduce((sum, shift) => sum + accountShiftWorkMinutes(shift), 0),
      hourly_rate: ratesByAccount.has(a.auth_user_id) ? ratesByAccount.get(a.auth_user_id) : null,
    };
  });
  const nextAttendanceStatuses = attendanceResult.data || [];
  const createdDates = (accountsResult.data || []).map((item) => item.created_at).filter(Boolean).map(limaDateOf).sort();
  const nextAccountDataDates = [createdDates[0] || today, today];
  // Commit the new snapshot together only after every query and avatar URL has settled.
  s.accounts = nextAccounts;
  s.locations = nextLocations;
  s.availableRoles = nextAvailableRoles;
  s.attendanceRecords = [];
  s.attendanceStatuses = nextAttendanceStatuses;
  s.ownAttendance = nextAttendanceStatuses.find((item) => item.auth_user_id === s.authUserId) || null;
  s.accountDataDates = nextAccountDataDates;
  s.accountsLoadedKey = cacheKey;
  s.accountsLoading = false;
  s.accountsError = "";
  s.attendanceStatusLoaded = true;
  attendanceStatusesLoadedAt = Date.now();
  attendanceStatusesLoadedFor = statusDate;
  accountsStaticSnapshot = {
    key: cacheKey,
    savedAt: Date.now(),
    accounts: nextAccounts,
    locations: nextLocations,
    availableRoles: nextAvailableRoles,
    accountDataDates: nextAccountDataDates,
  };
  render();
  synchronizeAttendanceGuard();
}
// Genera la vista de administración de cuentas y asistencia.
function account() {
  const emp = s.role === "Empleado",
    list = emp
      ? s.accounts.filter((account) => account.auth_user_id === s.authUserId || Boolean(s.locationId && account.location_id === s.locationId))
      : s.accounts,
    adminCount = list.filter((a) => a.role === "admin" && a.is_active).length,
    today = limaToday(),
    accountDate = s.accountDate || today,
    isHistorical = s.role === "Administrador" && accountDate !== today,
    presentLabel = isHistorical ? "Turnos completados" : "En turno";
  const rows = list
    .map((a) => {
      const self = a.auth_user_id === s.authUserId,
        role =
          a.role_name || (a.role === "admin" ? "Administrador" : "Empleado"),
        roleBadges = (a.role_names?.length ? a.role_names : [role]).map((name, index) => {
          const roleKey = a.role_keys?.[index] || (a.role === "admin" ? "admin" : "employee"),
            colorKey = ["admin", "employee", "cashier", "cook", "waiter", "host", "social_manager", "courier", "barista", "bartender"].includes(roleKey)
              ? roleKey
              : "default";
          return `<span class="roletag role-${colorKey}">${esc(name)}</span>`;
        }).join(""),
        sameLocation = Boolean(s.locationId && a.location_id === s.locationId),
        canViewSchedule = !s.roleKeys?.includes("admin") && a.role !== "admin" &&
          (self || ((s.roleKeys?.includes("cashier") || s.roleKeys?.includes("employee")) && sameLocation)),
        attendanceEvent = a.attendance_status === "Trabajando" ? "check_out" : "check_in",
        attendanceEnabled = attendanceEvent === "check_in"
          ? (self ? s.restaurantSettings?.attendance_check_in_self : s.restaurantSettings?.attendance_check_in_peer_at_location)
          : (self ? s.restaurantSettings?.attendance_check_out_self : s.restaurantSettings?.attendance_check_out_peer_at_location),
        canMarkAttendance = a.role !== "admin" && a.is_active && !isHistorical &&
          (attendanceEvent === "check_in" ? a.attendance_status === "Pendiente" && a.attendance_can_check_in
            : a.attendance_status === "Trabajando" && a.attendance_can_check_out) &&
          Boolean(s.role === "Administrador"
            ? (attendanceEvent === "check_in"
              ? s.restaurantSettings?.attendance_check_in_self || s.restaurantSettings?.attendance_check_in_peer_at_location
              : s.restaurantSettings?.attendance_check_out_self || s.restaurantSettings?.attendance_check_out_peer_at_location)
            : attendanceEnabled && (self || sameLocation)),
        canDelete =
          !isHistorical &&
          a.is_active &&
          s.role === "Administrador" &&
          (a.role !== "admin" || self),
        deleteDisabled = self && adminCount < 2,
        attendanceAction = canMarkAttendance
          ? '<button class="rowaction" data-mark-attendance="' +
          a.auth_user_id +
          '" data-attendance-event="' +
          attendanceEvent +
          '">' +
          (attendanceEvent === "check_in"
            ? "Marcar entrada"
            : "Marcar salida") +
          "</button>"
          : "",
        editAction =
          !isHistorical && s.role === "Administrador" && a.is_active &&
            (a.role !== "admin" || self)
            ? '<button class="rowaction" data-edit-account="' +
            a.auth_user_id +
            '">Editar</button>'
            : "",
        deleteAction = canDelete
          ? '<button class="rowaction danger-action" data-delete-account="' +
          a.auth_user_id +
          '" ' +
          (deleteDisabled
            ? 'disabled title="Debe quedar otro administrador"'
            : "") +
          ">Eliminar</button>"
          : "",
        heatmapAction = a.role !== "admin" && (s.role === "Administrador" || self)
          ? '<button class="rowaction" data-attendance-heatmap="' + a.auth_user_id + '">Seguimiento</button>' : "",
        scheduleAction = canViewSchedule
          ? '<button class="rowaction" data-account-schedule="' + a.auth_user_id + '">Horarios</button>'
          : "",
        initials = a.display_name
          .split(" ")
          .filter(Boolean)
          .map((x) => x[0] || "")
          .join("")
          .slice(0, 2)
          .toUpperCase(),
        attendanceText = a.attendance_status || "Sin turno",
        weeklyWarning = s.role === "Administrador" && a.weekly_minutes > 48 * 60
          ? '<small class="account-hours-warning">Este trabajador está trabajando más de 48 horas.</small>' : "",
        attendanceCell = a.role === "admin"
          ? '<td class="account-attendance-not-applicable"></td>'
          : '<td><span class="badge ' + ((isHistorical ? a.attendance_ever : a.attendance) ? "present-badge" : "") + '">' + esc(attendanceText) + weeklyWarning + '</span></td>';
      return (
        '<tr><td><div class="personcell">' +
        (a.avatar_url
          ? '<img class="mini account-avatar-photo" src="' + esc(a.avatar_url) + '" alt="Foto de ' + esc(a.display_name) + '">'
          : '<span class="mini">' + esc(initials) + '</span>') +
        "<span><strong>" +
        esc(a.display_name) +
        (!a.is_active ? ' <span class="meta">(desactivada)</span>' : "") +
        (self ? ' <span class="meta">(tú)</span>' : "") +
        '</strong><br><span class="meta">@' +
        esc(a.username) +
        '</span></span></div></td><td><div class="account-role-tags">' +
        roleBadges +
        "</div></td>" +
        (s.role === "Administrador" ? '<td>' + esc(a.site) + "</td>" : "") +
        attendanceCell + '<td><div class="account-row-actions">' +
        attendanceAction +
        scheduleAction +
        heatmapAction +
        editAction +
        deleteAction +
        "</div></td></tr>"
      );
    })
    .join("");
  const body = s.accountsLoading
    ? '<div class="empty">Cargando cuentas…</div>'
    : s.accountsError
      ? '<div class="empty">' + esc(s.accountsError) + "</div>"
      : rows
        ? '<div class="tablewrap account-table-scroll account-table-scroll-' + (s.role === "Administrador" ? "admin" : "employee") + ' bnwCssSCroll"><table class="table account-table"><thead><tr><th>PERSONA</th><th>ROL</th>' +
        (s.role === "Administrador" ? "<th>SEDE</th>" : "") +
        '<th>' +
        presentLabel.toUpperCase() +
        "</th><th>ACCIONES</th></tr></thead><tbody>" +
        rows +
        "</tbody></table></div>"
        : '<div class="empty">No había cuentas registradas para esta fecha.</div>';
  const actionIcon = (paths) => `<svg class="account-action-icon" viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
  const dateAction = s.role === "Administrador"
    ? `<button class="btn secondary account-quick-action" id="edit-account-date" type="button" aria-label="Elegir fecha" title="Elegir fecha">${actionIcon('<rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M7.5 3.5v3M16.5 3.5v3M3.5 9.5h17M7.5 13h2m3 0h2m-7 4h2"/>')}<span>Elegir fecha</span></button>`
    : "";
  const accountActions = s.role === "Administrador"
    ? `${dateAction}<button class="btn secondary account-quick-action" id="manage-sites" type="button" aria-label="Gestionar sedes" title="Gestionar sedes">${actionIcon('<path d="M20 10.1c0 5.1-8 11.2-8 11.2S4 15.2 4 10.1a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.6"/>')}<span>Gestionar sedes</span></button><button class="btn secondary account-quick-action" id="create-account" type="button" aria-label="Crear cuenta" title="Crear cuenta">${actionIcon('<path d="M12 5v14M5 12h14"/>')}<span>Crear cuenta</span></button><button class="btn secondary account-quick-action" id="change-password" type="button" aria-label="Cambiar contraseña" title="Cambiar contraseña">${actionIcon('<rect x="4" y="10" width="16" height="11" rx="2.2"/><path d="M8 10V7a4 4 0 1 1 8 0v3m-4 4v3"/>')}<span>Cambiar contraseña</span></button>`
    : `<button class="btn secondary account-quick-action" id="change-password" type="button" aria-label="Cambiar contraseña" title="Cambiar contraseña">${actionIcon('<rect x="4" y="10" width="16" height="11" rx="2.2"/><path d="M8 10V7a4 4 0 1 1 8 0v3m-4 4v3"/>')}<span>Cambiar contraseña</span></button>`;
  const employeeCountForLocation = (locationId) => list.filter((a) => a.is_active && a.role !== "admin" && a.location_id === locationId).length;
  const attendanceMetric = emp
    ? `<article class="metric"><div class="metric-label">${presentLabel}</div><div class="metric-value">${list.filter((a) => (isHistorical ? a.attendance_status === "Turno completado" : a.attendance_status === "Trabajando")).length}/${list.length}</div></article>`
    : `<article class="metric account-location-count-metric"><div class="metric-label">Empleados activos por sede</div><div class="account-location-count-list">${s.locations.length ? s.locations.map((location) => `<div><span>${esc(location.name)}</span><strong>${employeeCountForLocation(location.id)}</strong></div>`).join("") : '<span class="meta">No hay sedes activas.</span>'}</div></article>`;
  return (
    '<section class="page-head account-page-head"><div><div class="eyebrow">Perfil y equipo</div><h1>' +
    (emp ? "Tu cuenta y equipo" : "Cuentas y equipo") +
    `</h1></div><div class="account-actions account-quick-actions">${accountActions}</div></section><div class="metrics account-metrics"><article class="metric"><div class="metric-label">Mi perfil</div><div class="metric-value" style="font-size:17px">` +
    esc(s.user) +
    '</div><div class="metric-foot neutral">' +
    esc(s.roleLabel || s.role) +
    '</div></article><article class="metric"><div class="metric-label">Mi sede</div><div class="metric-value" style="font-size:17px">' +
    esc(s.site) +
    '</div></article><article class="metric"><div class="metric-label">Cuentas visibles</div><div class="metric-value">' +
    list.length +
    '</div></article>' +
    attendanceMetric +
    '</div><section class="panel"><div class="panel-head"><div><div class="panel-title">' +
    (emp ? "Mis compañeros de sede" : "Personal y permisos") +
    "</div>" +
    (emp
      ? '<div class="meta">La asistencia la marca un compañero o administrador.</div>'
      : "") +
    "</div></div>" +
    body +
    `</section>`
  );
}


async function openAccountScheduleDialog(authUserId) {
  const target = s.accounts.find((account) => account.auth_user_id === authUserId),
    self = authUserId === s.authUserId,
    sameLocation = Boolean(target && s.locationId && target.location_id === s.locationId);
  const canViewCoworkerSchedule = !s.roleKeys?.includes("admin") &&
    (s.roleKeys?.includes("cashier") || s.roleKeys?.includes("employee")) && sameLocation;
  if (!target || target.role === "admin" || !(self || canViewCoworkerSchedule)) return;
  const dialog = document.createElement("dialog");
  dialog.className = "password-dialog account-schedule-dialog";
  dialog.innerHTML = `<div class="account-schedule-head"><div><div class="panel-title">Horarios · ${esc(target.display_name)}</div><p class="meta">Turnos asignados</p></div><button type="button" class="location-editor-icon-close" data-close-schedules aria-label="Cerrar horarios" title="Cerrar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div><div class="account-schedule-content"><div class="empty">Cargando horarios…</div></div>`;
  document.body.appendChild(dialog);
  dialog.querySelector("[data-close-schedules]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove());
  dialog.showModal();
  const { data, error } = await supabase.rpc("read_account_work_schedule", {
    p_target_auth_user_id: authUserId,
  });
  if (!dialog.isConnected) return;
  const content = dialog.querySelector(".account-schedule-content");
  if (error) {
    content.innerHTML = '<div class="empty">No se pudieron cargar los horarios. Cierra e inténtalo de nuevo.</div>';
    return;
  }
  const shifts = (data || []).slice().sort((a, b) => Number(a.weekday) - Number(b.weekday) || Number(a.period_order) - Number(b.period_order));
  const locationPeriods = (s.locations || []).flatMap((location) => location.location_hours || []);
  const cards = shifts.map((shift) => {
    // The location schedule is the source of truth for the turn's bounds.
    // Read the same location_hours row used by Gestionar sedes and Configurar
    // flujo, keyed by the exact assignment id. Do not pair by weekday/order:
    // those values can collide across schedule rows and show another turn's
    // bounds. The RPC bounds remain a fallback if this location is not visible.
    const locationPeriod = locationPeriods.find((item) => item.id === shift.location_hour_id);
    const parseMinute = (value) => {
      const match = String(value || "").match(/^(\d{2}):(\d{2})/);
      return match ? Number(match[1]) * 60 + Number(match[2]) : null;
    };
    const dayName = (accountWeekdayNames.get(Number(shift.weekday)) || "Día").toLowerCase(),
      weekday = ["sábado", "domingo"].includes(dayName) ? `${dayName}s` : dayName,
      start = Number(shift.work_start_minute), end = start + Number(shift.work_minutes),
      sourceStart = parseMinute(locationPeriod?.opens_at),
      periodStart = sourceStart ?? Number(shift.shift_start_minute),
      sourceEnd = locationPeriod && sourceStart !== null
        ? sourceStart + locationShiftMinutes(locationPeriod)
        : null,
      periodEnd = sourceEnd ?? Number(shift.shift_end_minute);
    return { shift, weekday, start, end, periodStart, periodEnd };
  });
  content.innerHTML = shifts.length
    ? `<div class="account-schedule-layout"><ul class="account-schedule-list">${cards.map(({ shift, weekday, start, end, periodStart, periodEnd }) => `<li data-schedule-key="${Number(shift.weekday)}-${Number(shift.period_order)}"><strong>Los ${esc(weekday)}, turno ${Number(shift.period_order)} · ${esc(accountClockValue(periodStart))} hasta ${esc(accountClockValue(periodEnd))}${periodEnd >= 1440 ? " del día siguiente" : ""}</strong><span>Tu lapso de trabajo es ${esc(accountClockValue(start))} hasta ${esc(accountClockValue(end))}${end >= 1440 ? " del día siguiente" : ""}</span></li>`).join("")}</ul><aside class="account-schedule-week-panel"><strong>Vista semanal</strong><div class="account-schedule-week">${[...accountWeekdayNames].map(([day, label]) => `<section><strong>${esc(label.slice(0, 3))}</strong>${cards.filter((item) => Number(item.shift.weekday) === Number(day)).map((item) => `<button type="button" class="account-schedule-week-shift" data-schedule-jump="${Number(item.shift.weekday)}-${Number(item.shift.period_order)}">Turno ${Number(item.shift.period_order)}</button>`).join("")}</section>`).join("")}</div></aside></div>`
    : '<div class="account-schedule-empty">No tiene horarios asignados.</div>';
  content.querySelectorAll("[data-schedule-jump]").forEach((button) => button.addEventListener("click", () => {
    const row = content.querySelector(`[data-schedule-key="${button.dataset.scheduleJump}"]`);
    if (!row) return;
    content.querySelectorAll(".account-schedule-list li.is-highlighted").forEach((item) => item.classList.remove("is-highlighted"));
    row.classList.add("is-highlighted");
    row.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }));
}
// Abre el diálogo para seleccionar la fecha de asistencia.
function accountDateDialog() {
  const startDate = s.accountDataDates?.[0] || limaToday(),
    startMonth = startDate.slice(0, 7),
    currentMonth = limaToday().slice(0, 7),
    months = (() => {
      const result = [], [sy, sm] = startMonth.split("-").map(Number), [ey, em] = currentMonth.split("-").map(Number);
      for (let y = sy, m = sm; y < ey || (y === ey && m <= em);) {
        result.push(`${y}-${String(m).padStart(2, "0")}`);
        if (++m > 12) { m = 1; y++; }
      }
      return result;
    })(),
    d = document.createElement("dialog");
  d.className = "password-dialog account-calendar";
  const nextIsoDay = (date) => { const value = new Date(`${date}T12:00:00Z`); value.setUTCDate(value.getUTCDate() + 1); return value.toISOString().slice(0, 10); };
  let month =
    s.accountDate && months.includes(s.accountDate.slice(0, 7))
      ? s.accountDate.slice(0, 7)
      : months[months.length - 1] || limaToday().slice(0, 7),
    selected = s.accountDate || limaToday(),
    availableDates = new Set(), availableMonth = "", availabilityError = "";
  const loadAvailableDates = async (requestedMonth) => {
    availableMonth = requestedMonth;
    availableDates = new Set();
    availabilityError = "";
    draw();
    const [year, monthNum] = requestedMonth.split("-").map(Number);
    const today = limaToday();
    const nextMonth = monthNum === 12 ? `${year + 1}-01` : `${year}-${String(monthNum + 1).padStart(2, "0")}`;
    const from = new Date(`${requestedMonth}-01T05:00:00.000Z`).toISOString();
    const to = new Date(`${nextMonth}-01T05:00:00.000Z`).toISOString();
    const [occurrencesResult, legacyResult, restaurantResult, accountsResult] = await Promise.all([
      supabase.from("attendance_shift_occurrences").select("work_date")
        .eq("restaurant_id", s.restaurantId).gte("work_date", `${requestedMonth}-01`)
        .lt("work_date", `${nextMonth}-01`).is("cancelled_at", null)
        .or("checked_in_at.not.is.null,checked_out_at.not.is.null"),
      supabase.from("attendance_records").select("occurred_at")
        .eq("restaurant_id", s.restaurantId).gte("occurred_at", from).lt("occurred_at", to),
      supabase.from("restaurants").select("original_account_auth_user_id").eq("id", s.restaurantId).maybeSingle(),
      supabase.from("accounts").select("auth_user_id,created_at").eq("restaurant_id", s.restaurantId),
    ]);
    if (month !== requestedMonth) return;
    if (occurrencesResult.error || legacyResult.error || restaurantResult.error || accountsResult.error) {
      availabilityError = "No se pudieron consultar las fechas disponibles.";
    } else {
      // Only completed/current calendar days can be selected. Do not trust a
      // future-dated occurrence or legacy mark to make a date look populated.
      for (const row of occurrencesResult.data || [])
        if (row.work_date && row.work_date <= today) availableDates.add(row.work_date);
      for (const row of legacyResult.data || []) {
        if (!row.occurred_at) continue;
        const workDate = limaDateOf(row.occurred_at);
        if (workDate <= today) availableDates.add(workDate);
      }
      const accountRows = accountsResult.data || [];
      const firstAccount = [...accountRows].filter((account) => account.auth_user_id && account.created_at).sort((a, b) => a.created_at.localeCompare(b.created_at))[0];
      const originalAccountId = restaurantResult.data?.original_account_auth_user_id || firstAccount?.auth_user_id;
      if (!originalAccountId) {
        availabilityError = "No se pudo identificar la cuenta original del restaurante.";
      } else {
        for (const account of accountRows) {
          if (!account.auth_user_id || account.auth_user_id === originalAccountId || !account.created_at) continue;
          const firstDate = limaDateOf(account.created_at);
          for (let day = firstDate > `${requestedMonth}-01` ? firstDate : `${requestedMonth}-01`; day < `${nextMonth}-01` && day <= today; day = nextIsoDay(day)) availableDates.add(day);
        }
      }
    }
    draw();
  };
  const draw = () => {
    const [year, monthNum] = month.split("-").map(Number),
      first = new Date(year, monthNum - 1, 1),
      offset = (first.getDay() + 6) % 7,
      days = new Date(year, monthNum, 0).getDate(),
      monthIndex = months.indexOf(month),
      title = new Intl.DateTimeFormat("es-PE", {
        month: "long",
        year: "numeric",
      }).format(new Date(year, monthNum - 1, 15)),
      cells = Array.from(
        { length: offset },
        () => '<span class="calendar-blank"></span>',
      );
    for (let day = 1; day <= days; day++) {
      const date = month + "-" + String(day).padStart(2, "0"),
        enabled = date >= startDate && date <= limaToday(),
        dateAvailable = enabled && availableDates.has(date);
      cells.push(
        '<button type="button" class="calendar-day ' +
        (selected === date && dateAvailable ? "selected" : "") +
        (dateAvailable ? " is-available" : " is-unavailable") +
        '" data-calendar-date="' +
        (dateAvailable ? date : "") +
        '" ' +
        (dateAvailable ? "" : "disabled") +
        ">" +
        day +
        "</button>",
      );
    }
    d.innerHTML =
      '<div class="calendar-head"><button type="button" class="calendar-nav" id="calendar-prev" ' +
      (monthIndex <= 0 ? "disabled" : "") +
      ' aria-label="Mes anterior">‹</button><div class="panel-title">' +
      title +
      '</div><button type="button" class="calendar-nav" id="calendar-next" ' +
      (monthIndex < 0 || monthIndex >= months.length - 1 ? "disabled" : "") +
      ' aria-label="Mes siguiente">›</button></div><div class="calendar-grid calendar-weekdays"><span>Lun</span><span>Mar</span><span>Mié</span><span>Jue</span><span>Vie</span><span>Sáb</span><span>Dom</span></div><div class="calendar-grid">' +
      cells.join("") +
      '</div><p class="calendar-data-error" ' + (availabilityError ? "" : "hidden") + '>' +
      (availabilityError || "") +
      '</p><div class="dialog-actions calendar-actions"><button type="button" class="btn secondary" id="close-calendar">Cerrar</button><button type="button" class="btn secondary" id="show-today" ' +
      (availableDates.has(limaToday()) && availableMonth === month ? "" : "disabled") +
      '>Ver hoy</button><button type="button" class="btn primary" id="show-date" ' +
      (availableDates.has(selected) && availableMonth === month ? "" : "disabled") +
      ">Ver fecha</button></div>";
    d.querySelector("#close-calendar").onclick = () => d.close();
    d.querySelector("#show-today").onclick = () => {
      s.accountDate = limaToday();
      d.close();
      loadAccounts({ refreshData: false });
    };
    d.querySelector("#show-date").onclick = () => {
      if (!selected || selected < startDate || selected > limaToday() || !availableDates.has(selected)) return;
      s.accountDate = selected;
      d.close();
      loadAccounts({ refreshData: false });
    };
    d.querySelector("#calendar-prev").onclick = () => {
      if (monthIndex > 0) {
        month = months[monthIndex - 1];
        loadAvailableDates(month);
      }
    };
    d.querySelector("#calendar-next").onclick = () => {
      if (monthIndex >= 0 && monthIndex < months.length - 1) {
        month = months[monthIndex + 1];
        loadAvailableDates(month);
      }
    };
    d.querySelectorAll("[data-calendar-date]").forEach(
      (b) =>
      (b.onclick = () => {
        selected = b.dataset.calendarDate;
        draw();
      }),
    );
  };
  draw();
  document.body.appendChild(d);
  d.showModal();
  loadAvailableDates(month);
  d.addEventListener("close", () => d.remove());
}

function attendanceRealMinutes(item, now = Date.now()) {
  if (Array.isArray(item.segments))
    return item.segments.reduce((total, segment) => total + attendanceRealMinutes(segment, now), 0);
  const start = item.checked_in_at ? new Date(item.checked_in_at).getTime() : item.entry_required ? null : new Date(item.scheduled_start).getTime();
  if (start === null || now < new Date(item.scheduled_start).getTime()) return 0;
  const end = item.cancelled_at ? new Date(item.cancelled_at).getTime()
    : item.checked_out_at ? new Date(item.checked_out_at).getTime()
    : item.exit_required ? Math.min(now, item.status === "working" ? now : new Date(item.planned_end).getTime())
      : new Date(item.planned_end).getTime();
  return Math.max(0, (end - start) / 60000);
}
function attendanceSegmentMinutes(item, now = Date.now()) {
  return Array.isArray(item.segments)
    ? item.segments.reduce((total, segment) => total + attendanceRealMinutes(segment, now), 0)
    : attendanceRealMinutes(item, now);
}
function groupAttendanceShiftSegments(occurrences) {
  const grouped = new Map();
  for (const occurrence of occurrences) {
    const key = String(occurrence.work_date) + ":" + Number(occurrence.turn_number);
    const segments = grouped.get(key) || [];
    segments.push(occurrence);
    grouped.set(key, segments);
  }
  return [...grouped.values()].map((segments) => {
    segments.sort((a, b) => new Date(a.checked_in_at || a.cancelled_at || a.scheduled_start) - new Date(b.checked_in_at || b.cancelled_at || b.scheduled_start));
    return {
      ...segments[0],
      segments,
      segment_count: segments.length,
      planned_minutes: Math.max(...segments.map((item) => Number(item.planned_minutes) || 0)),
      entry_required: segments.some((item) => item.entry_required),
      exit_required: segments.some((item) => item.exit_required),
      status: segments.some((item) => item.status === "working") ? "working" : segments.at(-1)?.status,
      note: segments.map((item) => String(item.note || "").trim()).filter(Boolean).join("\n\n"),
    };
  });
}
function attendanceMonthColor(item, now = Date.now()) {
  if (!item.entry_required && !item.exit_required) return item.status !== "working" && String(item.note || "").trim() ? "#7044a0" : "#596575";
  const ratio = Math.max(0, Math.min(1, attendanceSegmentMinutes(item, now) / Math.max(1, Number(item.planned_minutes))));
  return `hsl(${Math.round(ratio * 120)} 48% 34%)`;
}
async function openAttendanceHeatmap(authUserId) {
  const target = s.accounts.find((item) => item.auth_user_id === authUserId);
  if (!target || target.role === "admin" || (s.role !== "Administrador" && authUserId !== s.authUserId)) return;
  const dialog = document.createElement("dialog");
  dialog.className = "password-dialog attendance-heatmap-dialog attendance-followup-dialog";
  dialog.dataset.mobileSection = "attendance";
  const employeeView = s.role === "Empleado" && authUserId === s.authUserId;
  const adminView = s.role === "Administrador";
  const selectedAccountDate = adminView ? (s.accountDate || limaToday()) : limaToday();
  const currentMonth = selectedAccountDate.slice(0, 7);
  const monthLabel = new Intl.DateTimeFormat("es-PE", { month: "long", year: "numeric" }).format(new Date(`${currentMonth}-01T12:00:00`));
  dialog.innerHTML = `<header class="attendance-followup-header"><div class="attendance-followup-title"><div class="panel-title">Seguimiento · ${esc(target.display_name)}</div><p class="meta">Horas reales comparadas con las horas planificadas.</p></div><div class="attendance-followup-header-actions"><button type="button" class="location-editor-icon-close" data-close-map aria-label="Cerrar seguimiento" title="Cerrar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div></header><nav class="attendance-followup-mobile-tabs" aria-label="Secciones del seguimiento"><button type="button" class="is-active" data-followup-tab="attendance">Asistencias</button><button type="button" data-followup-tab="communication">Comunicación</button></nav><div class="attendance-followup-layout"><section class="attendance-followup-pane attendance-followup-attendance" data-followup-panel="attendance"><div class="attendance-map-head"><div><strong>Asistencias</strong><p class="meta">Mapa de calor y resumen del periodo.</p></div><div class="attendance-period-label" aria-label="Mes del día elegido en Cuentas"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.2"/><path d="M7.5 3.5v3M16.5 3.5v3M3.5 9.5h17"/></svg><span>${esc(monthLabel)}</span></div></div><div data-attendance-content><div class="empty">Cargando historial…</div></div></section><section class="attendance-followup-pane attendance-followup-communication" data-followup-panel="communication"><div data-communication-content><div class="empty">Cargando notas…</div></div></section></div><p class="password-error attendance-followup-error" role="alert"></p>`;
  document.body.appendChild(dialog);
  const tooltip = document.createElement("div");
  tooltip.className = "attendance-heatmap-tooltip";
  tooltip.hidden = true;
  dialog.appendChild(tooltip);
  let noteSnapshot = null, noteCurrentOccurrence = null, noteData = null, noteViewingOccurrence = null;
  const noteFields = () => ({
    monthly: dialog.querySelector("[data-month-note]")?.value ?? "",
    shift: noteViewingOccurrence === "current" ? (dialog.querySelector("[data-shift-note]")?.value ?? "") : (noteSnapshot?.shift ?? ""),
  });
  const notesDirty = (kind = "all") => employeeView && noteSnapshot !== null &&
    (((kind === "all" || kind === "monthly") && noteFields().monthly !== noteSnapshot.monthly) ||
      ((kind === "all" || kind === "shift") && noteFields().shift !== noteSnapshot.shift));
  const updateSaveState = () => {
    dialog.querySelectorAll("[data-notes-save]").forEach((button) => {
      const dirty = notesDirty(button.dataset.notesSave || "all");
      button.disabled = !dirty;
      button.classList.toggle("is-dirty", dirty);
    });
  };
  const restoreNotes = () => {
    if (!noteSnapshot) return;
    const monthly = dialog.querySelector("[data-month-note]"), shift = dialog.querySelector("[data-shift-note]");
    if (monthly) monthly.value = noteSnapshot.monthly;
    if (shift) shift.value = noteSnapshot.shift;
    const notice = dialog.querySelector("[data-month-note-reset-notice]");
    if (notice) notice.hidden = !noteData?.monthly_note_reset_at;
    updateSaveState();
  };
  const requestClose = async () => {
    if (notesDirty() && !(await confirmInApp("Cambios sin guardar", "Hay notas modificadas. Si cierras ahora, se perderán.", "Descartar cambios"))) return;
    dialog.close();
  };
  dialog.querySelector("[data-close-map]").onclick = requestClose;
  dialog.addEventListener("cancel", (event) => { event.preventDefault(); requestClose(); });
  const mobileTabs = [...dialog.querySelectorAll("[data-followup-tab]")];
  mobileTabs.forEach((button) => button.addEventListener("click", async () => {
    if (button.classList.contains("is-active")) return;
    mobileTabs.forEach((item) => item.classList.toggle("is-active", item === button));
    dialog.dataset.mobileSection = button.dataset.followupTab;
  }));
  const renderCommunication = (data, occurrences) => {
    const panel = dialog.querySelector("[data-communication-content]");
    noteData = data;
    const segmentNumbers = new Map();
    for (const group of groupAttendanceShiftSegments(occurrences)) {
      group.segments.forEach((item, index) => segmentNumbers.set(item.id, { index: index + 1, total: group.segments.length }));
    }
    const segmentLabel = (item) => {
      const segment = segmentNumbers.get(item.id);
      return segment?.total > 1 ? ` · Tramo ${segment.index}/${segment.total}` : "";
    };
    const current = employeeView && s.ownAttendance?.status === "Trabajando"
      ? occurrences.find((item) => item.id === s.ownAttendance.occurrence_id && item.status === "working") || null
      : null;
    noteCurrentOccurrence = current;
    const historyItems = occurrences.filter((item) => String(item.note || "").trim() && item.status !== "working" && item.id !== current?.id)
      .sort((a, b) => b.work_date.localeCompare(a.work_date) || b.turn_number - a.turn_number
        || new Date(b.checked_in_at || b.cancelled_at || b.scheduled_start) - new Date(a.checked_in_at || a.cancelled_at || a.scheduled_start));
    const shiftItems = [...historyItems, ...(current ? [current] : [])];
    const shiftButtons = shiftItems.map((item) => {
      const isCurrent = current?.id === item.id;
      return `<button type="button" class="attendance-note-history-square${isCurrent ? " is-active" : ""}" data-select-shift-note="${item.id}" aria-label="${isCurrent ? "Volver al turno actual" : `Ver día ${Number(item.work_date.slice(-2))}, turno ${item.turn_number}`}"><strong>${isCurrent ? "Turno actual" : `Día ${Number(item.work_date.slice(-2))}`}</strong>${isCurrent ? "" : `<span>Turno ${item.turn_number}${segmentLabel(item)}</span>`}</button>`;
    }).join("") || '<div class="meta">Aún no hay notas de turno.</div>';
    const resetNotice = employeeView && data.monthly_note_reset_at
      ? '<div class="attendance-note-reset-notice" data-month-note-reset-notice>El administrador auditó tu nota mensual y la reinició.</div>'
      : "";
    {
      const autoReset = s.restaurantSettings?.employee_note_reset_mode === "automatic";
      const cadence = Number(s.restaurantSettings?.employee_note_reset_days) === 7 ? "cada fin de semana" : Number(s.restaurantSettings?.employee_note_reset_days) === 15 ? "cada fin de quincena" : "cada fin de mes";
      const resetButton = adminView && !autoReset
        ? `<button type="button" class="btn secondary attendance-note-reset-button" data-reset-monthly-note ${String(data.monthly_note || "").trim() ? "" : "disabled"}>Reiniciar nota mensual</button>`
        : "";
      const monthlyContent = employeeView
        ? `<label class="dialog-label">Nota mensual<textarea data-month-note maxlength="5000" rows="7">${esc(data.monthly_note || "")}</textarea></label>`
        : `<div class="attendance-note-read">${String(data.monthly_note || "").trim() ? esc(data.monthly_note) : "La nota mensual está vacía."}</div>`;
      const initialShift = current?.note || "";
       panel.innerHTML = `${resetNotice}<div class="attendance-note-toolbar"><strong>Comunicación</strong><div class="attendance-note-tabs" role="tablist" aria-label="Tipo de nota"><button type="button" class="is-active" data-note-tab="month" role="tab" aria-selected="true">Nota mensual</button><button type="button" data-note-tab="shift" role="tab" aria-selected="false">Nota de turno</button></div></div><section class="attendance-note-edit-panel attendance-note-month-panel" data-note-panel="month"><h3 class="attendance-note-section-title">Nota mensual</h3>${autoReset && adminView ? `<p class="meta attendance-note-cadence">Reinicio automático configurado: ${cadence}.</p>` : ""}${monthlyContent}${employeeView ? '<button type="button" class="attendance-note-inline-save" data-notes-save="monthly" disabled>Guardar</button>' : ""}${resetButton ? `<div class="attendance-note-reset-row">${resetButton}</div>` : ""}</section><section class="attendance-note-edit-panel attendance-note-shift-panel" data-note-panel="shift" hidden><h3 class="attendance-note-section-title">Notas de turno</h3><p class="meta" data-shift-note-context ${current ? "" : "hidden"}>${current ? `Turno actual · Día ${Number(current.work_date.slice(-2))} · turno ${current.turn_number}${segmentLabel(current)}` : ""}</p><label class="dialog-label"><textarea data-shift-note maxlength="5000" rows="7" ${employeeView && current ? "" : "readonly"} placeholder="${current && employeeView ? "Escribe una nota para este turno…" : "Selecciona una nota de la lista."}">${esc(initialShift)}</textarea></label><div class="attendance-note-shift-footer">${employeeView ? '<button type="button" class="attendance-note-inline-save" data-notes-save="shift" disabled>Guardar</button>' : ""}<div class="attendance-note-history-list" aria-label="Notas de turno">${shiftButtons}</div></div></section>`;
      noteSnapshot = { monthly: data.monthly_note || "", shift: initialShift };
      noteViewingOccurrence = current ? "current" : null;
      panel.querySelectorAll("[data-note-tab]").forEach((button) => button.addEventListener("click", async () => {
        if (button.classList.contains("is-active")) return;
        panel.querySelectorAll("[data-note-tab]").forEach((item) => { item.classList.toggle("is-active", item === button); item.setAttribute("aria-selected", String(item === button)); });
        panel.querySelectorAll("[data-note-panel]").forEach((item) => item.hidden = item.dataset.notePanel !== button.dataset.noteTab);
      }));
      panel.querySelectorAll("[data-month-note], [data-shift-note]").forEach((input) => input.addEventListener("input", () => {
        const notice = panel.querySelector("[data-month-note-reset-notice]");
        if (notice && input.matches("[data-month-note]") && input.value !== noteSnapshot.monthly) notice.hidden = true;
        updateSaveState();
      }));
      panel.querySelector("[data-reset-monthly-note]")?.addEventListener("click", async (event) => {
        if (!String(data.monthly_note || "").trim()) return;
        if (!(await confirmInApp("Reiniciar nota mensual", `Se borrará la nota mensual de ${target.display_name}. El empleado verá que fue reiniciada por el administrador.`, "Reiniciar nota"))) return;
        const button = event.currentTarget;
        button.disabled = true;
        const { error } = await supabase.rpc("attendance_reset_monthly_note", { p_auth_user_id: authUserId });
        if (error) {
          dialog.querySelector(".attendance-followup-error").textContent = attendanceMessage(error.message);
          button.disabled = false;
          return;
        }
        toast("Nota mensual reiniciada.");
        await loadMonth();
      });
    }
    panel.querySelectorAll("[data-select-shift-note]").forEach((button) => button.addEventListener("click", async () => {
      const item = shiftItems.find((row) => row.id === button.dataset.selectShiftNote);
      if (!item) return;
      const isCurrent = employeeView && current?.id === item.id;
      const shiftDirty = employeeView && noteViewingOccurrence === "current" && (panel.querySelector("[data-shift-note]")?.value ?? "") !== noteSnapshot.shift;
      if (shiftDirty && !isCurrent) {
        if (!(await confirmInApp("Cambios sin guardar", "Hay notas modificadas. Si cambias de nota, se perderán.", "Descartar cambios"))) return;
        panel.querySelector("[data-shift-note]").value = noteSnapshot.shift;
      }
      noteViewingOccurrence = isCurrent ? "current" : item.id;
      const textarea = panel.querySelector("[data-shift-note]");
      textarea.value = String(item.note || "");
      textarea.readOnly = !isCurrent;
      panel.querySelector("[data-shift-note-context]").textContent = `${isCurrent ? "Turno actual" : formatDateShort(item.work_date)} · turno ${item.turn_number}${segmentLabel(item)}`;
      panel.querySelector("[data-shift-note-context]").hidden = false;
      panel.querySelectorAll("[data-select-shift-note]").forEach((entry) => entry.classList.toggle("is-active", entry === button));
      updateSaveState();
    }));
    updateSaveState();
  };
  const loadMonth = async () => {
    const month = currentMonth + "-01";
    const { data, error } = await supabase.rpc("attendance_month", { p_auth_user_id: authUserId, p_month: month });
    const content = dialog.querySelector("[data-attendance-content]");
    if (error || !data) { content.innerHTML = '<div class="empty">No se pudo cargar este periodo. Revisa tus permisos e inténtalo de nuevo.</div>'; dialog.querySelector("[data-communication-content]").innerHTML = '<div class="empty">No se pudieron cargar las notas.</div>'; return; }
    const allOccurrences = data.occurrences || [], today = limaToday(), now = Date.now(),
      occurrences = allOccurrences.filter((item) => item.work_date <= today && new Date(item.scheduled_start).getTime() <= now),
      shiftGroups = groupAttendanceShiftSegments(occurrences),
      byDate = new Map();
    renderCommunication(data, occurrences);
    const legacyByDate = new Map();
    for (const mark of data.legacy_marks || []) { const date = limaDateOf(mark.occurred_at); if (date > today) continue; const items = legacyByDate.get(date) || []; items.push(mark); legacyByDate.set(date, items); }
    for (const item of shiftGroups) { const items = byDate.get(item.work_date) || []; items.push(item); byDate.set(item.work_date, items); }
    for (const items of byDate.values()) items.sort((a, b) => a.turn_number - b.turn_number || a.scheduled_start.localeCompare(b.scheduled_start));
    const [year, monthNum] = currentMonth.split("-").map(Number), days = new Date(year, monthNum, 0).getDate(), offset = (new Date(year, monthNum - 1, 1).getDay() + 6) % 7;
    const cells = Array.from({ length: offset }, () => '<span class="attendance-map-blank"></span>');
    const indices = new Map();
    for (let day = 1; day <= days; day++) {
      const date = `${currentMonth}-${String(day).padStart(2, "0")}`, shifts = byDate.get(date) || [], selected = 0, current = shifts[selected];
      if (!current) { cells.push(legacyByDate.has(date) ? `<button type="button" class="attendance-map-day is-legacy" data-legacy-date="${date}" title="${date} · marca antigua sin turno vinculado">${day}<b>!</b></button>` : `<span class="attendance-map-day is-empty" aria-label="${date}: sin turno">${day}</span>`); continue; }
      const next = shifts.length > 1 ? attendanceMonthColor(shifts[1]) : "";
      cells.push(`<button type="button" class="attendance-map-day" data-map-date="${date}" style="--shift-color:${attendanceMonthColor(current)}" title="${date} · turno ${current.turn_number}">${day}${next ? `<i style="--next-shift-color:${next}"></i>` : ""}</button>`);
      indices.set(date, 0);
    }
    const dailyTotals = new Map();
    for (const item of occurrences) {
      dailyTotals.set(item.work_date, (dailyTotals.get(item.work_date) || 0) + attendanceRealMinutes(item));
    }
    const totalMinutes = [...dailyTotals.values()].reduce((sum, minutes) => sum + minutes, 0);
    const rate = Number(data.hourly_rate || 0), rateConfigured = data.hourly_rate !== null && typeof data.hourly_rate !== "undefined", weekTotals = new Map();
    for (const item of occurrences) { const start = new Date(item.work_date + "T12:00:00"), week = Math.ceil((start.getDate() + ((new Date(start.getFullYear(), start.getMonth(), 1).getDay() + 6) % 7)) / 7), key = `Semana ${week}`; const real = attendanceRealMinutes(item); weekTotals.set(key, (weekTotals.get(key) || 0) + real); }
    const feeSummary = s.restaurantSettings?.employee_fee_calculation_enabled
      ? `<span><strong>${rateConfigured ? money(totalMinutes / 60 * rate) : "Sin tarifa"}</strong><small>Progreso estimado</small></span>`
      : "";
    content.innerHTML = `<div class="attendance-map-weekdays"><span>L</span><span>M</span><span>X</span><span>J</span><span>V</span><span>S</span><span>D</span></div><div class="attendance-heatmap-grid">${cells.join("")}</div><div class="attendance-map-summary"><span><strong>${(totalMinutes / 60).toFixed(1)} h</strong><small>Horas reales del mes</small></span><span><strong>${dailyTotals.size ? (totalMinutes / dailyTotals.size / 60).toFixed(1) : "0.0"} h</strong><small>Promedio diario</small></span>${feeSummary}</div><div class="attendance-week-totals">${[...weekTotals].map(([week, mins]) => `<span>${week}<strong>${(mins / 60).toFixed(1)} h</strong></span>`).join("")}</div>`;
    content.querySelectorAll("[data-map-date]").forEach((button) => {
      const date = button.dataset.mapDate, items = byDate.get(date);
      const showTip = (event) => { const index = indices.get(date) || 0, item = items[index], real = attendanceRealMinutes(item) / 60, single = !item.entry_required && !item.exit_required, segmentHint = item.segment_count > 1 ? ` · ${item.segment_count} tramos` : ""; tooltip.classList.toggle("is-single", single); tooltip.textContent = single ? `${(Number(item.planned_minutes) / 60).toFixed(1)}${segmentHint}` : `${real.toFixed(1)}/${(Number(item.planned_minutes) / 60).toFixed(1)}${segmentHint}`; tooltip.hidden = false; tooltip.style.left = `${Math.max(0, Math.min(event.clientX + 12, innerWidth - (single ? 18 : 36)))}px`; tooltip.style.top = `${Math.max(0, Math.min(event.clientY - 22, innerHeight - 18))}px`; };
      button.addEventListener("pointermove", showTip); button.addEventListener("pointerleave", () => tooltip.hidden = true);
      button.title = `${date} · turno ${items[0].turn_number}${items[0].segment_count > 1 ? ` · ${items[0].segment_count} tramos` : ""}`;
      button.addEventListener("click", () => { if (items.length < 2) return; const index = ((indices.get(date) || 0) + 1) % items.length; indices.set(date, index); const item = items[index], next = items.length > 1 ? attendanceMonthColor(items[(index + 1) % items.length]) : ""; button.style.setProperty("--shift-color", attendanceMonthColor(item)); button.innerHTML = `${Number(date.slice(-2))}${next ? `<i style="--next-shift-color:${next}"></i>` : ""}`; button.title = `${date} · turno ${item.turn_number}${item.segment_count > 1 ? ` · ${item.segment_count} tramos` : ""}`; });
    });
    content.querySelectorAll("[data-legacy-date]").forEach((button) => button.addEventListener("click", () => { const date = button.dataset.legacyDate, marks = legacyByDate.get(date) || [], list = marks.map((mark) => `${mark.event_type === "check_in" ? "Entrada" : "Salida"} · ${new Intl.DateTimeFormat("es-PE", { hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" }).format(new Date(mark.occurred_at))}`).join("\n"); const info = document.createElement("dialog"); info.className = "password-dialog attendance-note-dialog"; info.innerHTML = `<div class="panel-title">Marcas históricas sin turno asociado</div><p class="meta">${formatDateLong(date)} · No se puede comparar con un horario que no quedó vinculado.</p><div class="attendance-note-read">${esc(list)}</div><div class="dialog-actions"><button class="btn secondary" data-close-legacy>Cerrar</button></div>`; document.body.appendChild(info); info.querySelector("[data-close-legacy]").onclick = () => info.close(); info.addEventListener("close", () => info.remove()); info.showModal(); }));
  };
  dialog.querySelectorAll("[data-notes-save]").forEach((saveButton) => saveButton.addEventListener("click", async (event) => {
    const button = event.currentTarget, errorNode = dialog.querySelector(".attendance-followup-error");
    const kind = button.dataset.notesSave;
    if (!notesDirty(kind)) return;
    button.disabled = true;
    errorNode.textContent = "";
    const { error } = await supabase.rpc("attendance_save_notes", {
      p_monthly_note: kind === "monthly" ? noteFields().monthly : null,
      p_occurrence_id: kind === "shift" ? noteCurrentOccurrence?.id || null : null,
      p_shift_note: kind === "shift" && noteCurrentOccurrence ? noteFields().shift : null,
    });
    if (error) {
      errorNode.textContent = attendanceMessage(error.message);
      updateSaveState();
      return;
    }
    if (kind === "monthly") {
      noteSnapshot.monthly = noteFields().monthly;
      noteData.monthly_note = noteSnapshot.monthly;
      noteData.monthly_note_reset_at = null;
      noteData.monthly_note_reset_by = null;
      const notice = dialog.querySelector("[data-month-note-reset-notice]");
      if (notice) notice.hidden = true;
      s.accounts = s.accounts.map((account) => account.auth_user_id === authUserId ? { ...account, monthly_note_reset_at: null } : account);
    } else {
      noteSnapshot.shift = noteFields().shift;
      if (noteCurrentOccurrence) noteCurrentOccurrence.note = noteSnapshot.shift;
    }
    toast(kind === "monthly" ? "Nota mensual guardada." : "Nota del turno guardada.");
    updateSaveState();
  }));
  dialog.addEventListener("close", () => { tooltip.remove(); dialog.remove(); });
  dialog.showModal();
  await loadMonth();
}
function accountRoleSelectorMarkup(selectedIds = [], includeAdminToggle = true) {
  const selected = new Set(selectedIds),
    selectedRoles = (s.availableRoles || []).filter((role) =>
      selected.has(role.id),
    ),
    adminSelected = selectedRoles.some((role) => role.key === "admin"),
    employeeSelected = selectedRoles.some((role) => role.key === "employee"),
    specificRoles = (s.availableRoles || []).filter((item) => !["admin", "employee"].includes(item.key)),
    customRoles = specificRoles
      .map(
        (item) =>
          `<label class="account-role-option"><input type="checkbox" name="custom_role_ids" value="${esc(item.id)}" ${employeeSelected || selected.has(item.id) ? "checked" : ""}><span>${esc(item.name)}</span></label>`,
      )
      .join("");
  return `${includeAdminToggle ? `<label class="account-admin-toggle"><span><strong>Administrador</strong><small>Acceso administrativo del restaurante</small></span><input type="checkbox" name="role_admin" ${adminSelected ? "checked" : ""}><i aria-hidden="true"></i></label>` : ""}<div class="account-custom-roles" ${adminSelected ? "hidden" : ""}><p class="meta">Elige los roles que necesita esta persona. Puedes combinar varios. Si marcas todos, se asignará el rol Empleado.</p>${customRoles ? `<div class="account-role-options">${customRoles}</div>` : '<p class="account-roles-empty">No hay roles específicos disponibles. Esta cuenta recibirá el rol Empleado, que conserva los permisos base del restaurante.</p>'}<p class="account-role-all-hint" data-role-all-hint hidden>Todos los roles están seleccionados: al guardar se asignará Empleado.</p></div>`;
}

function accountWorkflowFieldsMarkup({ roleIds = [], locationId = "", schedules = [], hourlyRate = null } = {}) {
  return `<fieldset class="dialog-label account-role-section"><legend>Roles y permisos</legend>${accountRoleSelectorMarkup(roleIds, false)}</fieldset><input type="hidden" name="location_id" data-account-workflow-location value="${esc(locationId)}"><div data-account-shift-options class="account-shift-options bnwCssSCroll"></div><small class="account-hours-warning" data-weekly-warning hidden>Este trabajador está trabajando más de 48 horas.</small>${!s.locations.length ? '<p class="meta account-no-locations">No hay sedes activas disponibles. Crea o activa una sede en “Gestionar sedes”.</p>' : ""}${s.restaurantSettings?.employee_fee_calculation_enabled ? `<label class="dialog-label" data-account-workflow-hourly-rate-wrap>Honorario por hora (S/)<input name="hourly_rate" type="number" min="0" max="100000" step="0.01" value="${hourlyRate ?? ""}" placeholder="Sin tarifa definida"><span class="meta">Déjalo vacío para guardar “Sin tarifa definida”. Solo tú y esta persona pueden consultar la tarifa.</span></label>` : ""}`;
}

function accountWorkflowWeekMarkup(locationId, root, targetAccount) {
  const location = (s.locations || []).find((item) => item.id === locationId),
    days = [...accountWeekdayNames].map(([weekday, label]) => ({ weekday, label, periods: [] }));
  if (!location) return '<div class="account-workflow-week-empty">Selecciona una sede para ver sus turnos.</div>';
  const byWeekday = new Map(days.map((day) => [day.weekday, day]));
  const selected = new Map(collectAccountShiftAssignments(root).assignments.map((item) => [item.location_hour_id, item]));
  for (const period of (location.location_hours || []).filter((item) => !item.closed && item.opens_at && item.closes_at)) {
    const weekday = Number(period.weekday), day = byWeekday.get(weekday);
    if (!day) continue;
    const start = Number(String(period.opens_at).slice(0, 2)) * 60 + Number(String(period.opens_at).slice(3, 5)),
      duration = locationShiftMinutes(period),
      end = start + duration,
      assigned = (s.accounts || []).filter((account) =>
        account.is_active && account.role !== "admin" && account.location_id === locationId &&
        account.auth_user_id !== targetAccount?.auth_user_id &&
        (account.schedules || []).some((shift) => shift.location_hour_id === period.id)
      ).map((account) => ({ name: account.display_name, avatar: account.avatar_url || "" }));
    if (selected.has(period.id)) assigned.push({ name: targetAccount?.display_name || "Este colaborador", avatar: targetAccount?.avatar_url || "", current: true });
    day.periods.push({ id: period.id, start, end, overnight: Boolean(period.ends_next_day), assigned, selected: selected.has(period.id), order: Number(period.period_order) });
  }
  const periods = days.flatMap((day) => day.periods);
  if (!periods.length) return '<div class="account-workflow-week-empty">Esta sede todavía no tiene turnos configurados.</div>';
  const first = Math.floor(Math.min(...periods.map((period) => period.start)) / 60) * 60,
    last = Math.ceil(Math.max(...periods.map((period) => period.end)) / 60) * 60,
    pixelsPerHour = 54,
    height = Math.max(108, (last - first) / 60 * pixelsPerHour),
    axis = [];
  for (let minute = first; minute <= last; minute += 60) {
    const hour = String(Math.floor(minute / 60) % 24).padStart(2, "0");
    axis.push(`<span style="top:${(minute - first) / 60 * pixelsPerHour}px">${hour}:00${minute >= 1440 ? " +1" : ""}</span>`);
  }
  const columns = days.map((day) => {
    const bars = day.periods.map((period) => {
      const top = (period.start - first) / 60 * pixelsPerHour,
        start = `${String(Math.floor(period.start / 60) % 24).padStart(2, "0")}:${String(period.start % 60).padStart(2, "0")}`,
        end = `${String(Math.floor(period.end / 60) % 24).padStart(2, "0")}:${String(period.end % 60).padStart(2, "0")}${period.overnight ? " +1" : ""}`,
        people = period.assigned.map((person) => person.avatar
          ? `<img class="location-week-avatar ${person.current ? "is-current" : ""}" src="${esc(person.avatar)}" alt="" title="${esc(person.name)}">`
          : `<span class="location-week-avatar-fallback ${person.current ? "is-current" : ""}" title="${esc(person.name)}">${esc(String(person.name || "?").trim().slice(0, 1).toUpperCase())}</span>`).join(""),
        avatarRows = Math.ceil(period.assigned.length / 3),
        barHeight = Math.max(38, (period.end - period.start) / 60 * pixelsPerHour, avatarRows ? 26 + avatarRows * 24 : 0);
      return `<button type="button" class="location-week-event account-workflow-week-event ${period.assigned.length ? "has-assignees" : ""} ${period.selected ? "is-selected" : ""}" data-workflow-period="${esc(period.id)}" style="top:${top}px;height:${barHeight}px" title="${period.selected ? "Edita el horario de este colaborador" : "Asignar este turno a este colaborador"}"><strong>${start}–${end}</strong><div class="location-week-avatars">${people}</div></button>`;
    }).join("");
    return `<section class="location-week-day"><header><strong>${esc(day.label.slice(0, 3))}</strong><small>${day.periods.length || "—"}</small></header><div class="location-week-timeline" style="height:${height}px">${bars}</div></section>`;
  }).join("");
  return `<div class="location-week-scroll bnwCssSCroll"><div class="location-week-grid" style="--location-timeline-height:${height}px;--location-hour-height:${pixelsPerHour}px"><div class="location-week-time"><strong>Hora</strong><div>${axis.join("")}</div></div>${columns}</div></div>`;
}

function accountWorkflowComparable(config, includeHourlyRate = true) {
  if (!config) return null;
  const assignments = (Array.isArray(config.shift_assignments) ? config.shift_assignments : [])
    .map((item) => ({
      location_hour_id: String(item.location_hour_id || ""),
      work_start_minute: Number(item.work_start_minute),
      work_minutes: Number(item.work_minutes),
    }))
    .sort((a, b) => a.location_hour_id.localeCompare(b.location_hour_id));
  const rawRate = config.hourly_rate;
  return JSON.stringify({
    role_ids: (Array.isArray(config.role_ids) ? config.role_ids : []).map(String).sort(),
    location_id: String(config.location_id || ""),
    shift_assignments: assignments,
    hourly_rate: includeHourlyRate && rawRate != null && rawRate !== "" ? Number(rawRate) : null,
  });
}

function accountWorkflowDialog({ roleIds = [], locationId = "", assignments = [], hourlyRate = null, targetAccount = null, baselineConfig = null } = {}) {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "password-dialog account-workflow-dialog bnwCssSCroll";
    dialog.innerHTML = `<form method="dialog" novalidate><header class="account-workflow-header"><div><div class="eyebrow">Flujo de trabajo</div><h2>Configurar colaborador</h2><p class="meta">Define los permisos, la sede y los turnos. Después pulsa «Guardar cambios» en la cuenta para aplicarlos.</p></div><div class="account-workflow-header-actions"><button type="submit" class="account-workflow-icon-button" id="save-account-workflow" aria-label="Guardar en el formulario de cuenta" title="Guardar en el formulario de cuenta" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3.5h13l3.5 3.5v13.5H3.5V3.5Z"/><path d="M7 3.5v6h10v-6M7 20v-7h10v7"/><path d="M9 16h6"/></svg></button><button type="button" class="account-workflow-icon-button" data-workflow-close aria-label="Cerrar configuración" title="Cerrar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div></header><div class="account-workflow-layout"><section class="account-workflow-controls">${accountWorkflowFieldsMarkup({ roleIds, locationId, hourlyRate })}</section><aside class="account-workflow-week-panel"><div class="location-week-heading"><strong>Horarios y equipo</strong><span>Vista semanal</span></div><div data-account-workflow-week></div></aside></div></form>`;
    document.body.appendChild(dialog);
    const form = dialog.querySelector("form"),
      locationInput = form.querySelector("[data-account-workflow-location]"),
      save = form.querySelector("#save-account-workflow"),
      target = { ...targetAccount };
    let finished = false;
    const finish = (value) => {
      if (finished) return;
      finished = true;
      resolve(value);
      if (dialog.open) dialog.close();
    };
    const updatePreview = () => {
      const preview = form.querySelector("[data-account-workflow-week]");
      if (preview) preview.innerHTML = accountWorkflowWeekMarkup(locationInput.value, form, target);
    };
    const syncWorkflow = () => {
      const roles = selectedAccountRoleIds(form),
        shiftResult = collectAccountShiftAssignments(form),
        hasLocation = Boolean(locationInput.value),
        complete = Boolean(roles.length && hasLocation && !shiftResult.error),
        rate = form.querySelector('[name="hourly_rate"]'),
        rateValid = !rate || rate.value === "" || (Number.isFinite(Number(rate.value)) && Number(rate.value) >= 0 && Number(rate.value) <= 100000),
        currentConfig = {
          role_ids: roles,
          location_id: locationInput.value,
          shift_assignments: shiftResult.assignments,
          hourly_rate: rate?.value === "" || !rate ? null : Number(rate.value),
        },
        changed = baselineConfig == null || accountWorkflowComparable(currentConfig, Boolean(rate)) !== accountWorkflowComparable(baselineConfig, Boolean(rate));
      save.disabled = !complete || !rateValid || !changed;
      const weeklyMinutes = shiftResult.assignments.reduce((sum, assignment) => sum + assignment.work_minutes, 0),
        warning = form.querySelector("[data-weekly-warning]");
      if (warning) warning.hidden = !hasLocation || !shiftResult.assignments.length || weeklyMinutes <= 48 * 60;
      renderAssignedShiftList(form);
      updatePreview();
    };
    bindAccountRoleSelector(form, syncWorkflow);
    bindAccountShiftPicker(form, syncWorkflow);
    renderAccountShiftPicker(form, locationId, assignments);
    form.querySelector('[data-assigned-list]')?.addEventListener('click', (event) => {
      const remove = event.target.closest('[data-unassign-shift]');
      if (!remove) return;
      const checkbox = [...form.querySelectorAll('[data-account-shift-select]')]
        .find((input) => input.value === remove.dataset.unassignShift);
      const card = checkbox?.closest('[data-account-shift-card]');
      if (!checkbox || !card) return;
      checkbox.checked = false;
      card.classList.remove('is-selected');
      const choice = card.querySelector('[data-edit-shift]');
      choice?.classList.remove('is-assigned');
      const checkmark = choice?.querySelector('.account-shift-checkbox');
      if (checkmark) checkmark.textContent = '';
      syncWorkflow();
    });
    form.querySelectorAll('[name="custom_role_ids"], [name="hourly_rate"]').forEach((input) => input.addEventListener("input", syncWorkflow));
    const list = form.querySelector("[data-account-shift-options]");
    const focusAssignment = (periodId) => {
      const checkbox = [...form.querySelectorAll("[data-account-shift-select]")].find((input) => input.value === periodId);
      if (!checkbox) return;
      openAccountShiftEditor(form, checkbox.closest("[data-account-shift-card]"), syncWorkflow);
    };
    form.querySelector("[data-account-workflow-week]").addEventListener("click", (event) => {
      const eventButton = event.target.closest("[data-workflow-period]");
      if (eventButton) focusAssignment(eventButton.dataset.workflowPeriod);
    });
    form.querySelector("[data-account-workflow-week]").addEventListener("keydown", (event) => {
      const eventButton = event.target.closest("[data-workflow-period]");
      if (eventButton && (event.key === "Enter" || event.key === " ")) {
        event.preventDefault();
        focusAssignment(eventButton.dataset.workflowPeriod);
      }
    });
    form.querySelectorAll("[data-workflow-close]").forEach((button) => button.addEventListener("click", () => finish(null)));
    form.addEventListener("submit", (event) => {
      if (event.submitter?.id !== "save-account-workflow") return;
      event.preventDefault();
      const roleIds = selectedAccountRoleIds(form),
        shiftResult = collectAccountShiftAssignments(form),
        rate = form.querySelector('[name="hourly_rate"]');
      if (!roleIds.length || !locationInput.value || shiftResult.error) {
        syncWorkflow();
        return;
      }
      finish({ role_ids: roleIds, location_id: locationInput.value, shift_assignments: shiftResult.assignments, hourly_rate: rate?.value === "" || !rate ? null : Number(rate.value) });
    });
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(null); });
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    syncWorkflow();
    dialog.showModal();
  });
}

function selectedAccountRoleIds(form) {
  const findRoleId = (key) => (s.availableRoles || []).find((role) => role.key === key)?.id;
  if (form.querySelector('[name="role_admin"]')?.checked) {
    const adminId = findRoleId("admin");
    return adminId ? [adminId] : [];
  }
  const checkboxes = [...form.querySelectorAll('[name="custom_role_ids"]')],
    selected = checkboxes.filter((input) => input.checked);
  if (!checkboxes.length || selected.length === checkboxes.length) {
    const employeeId = findRoleId("employee");
    return employeeId ? [employeeId] : [];
  }
  return selected.map((input) => input.value);
}

function accountWorkflowIsComplete(config) {
  if (!config || !Array.isArray(config.role_ids) || !config.role_ids.length ||
    config.role_ids.some((id) => !(s.availableRoles || []).some((role) => role.id === id)) ||
    !Array.isArray(config.shift_assignments) || !config.shift_assignments.length) return false;
  const location = (s.locations || []).find((item) => item.id === config.location_id && item.is_active !== false);
  if (!location) return false;
  let weeklyMinutes = 0;
  for (const assignment of config.shift_assignments) {
    const period = (location.location_hours || []).find((item) => item.id === assignment.location_hour_id && !item.closed);
    const start = Number(assignment.work_start_minute), duration = Number(assignment.work_minutes);
    if (!period || !period.opens_at || !period.closes_at || !Number.isFinite(start) || !Number.isFinite(duration) || duration < 10) return false;
    const open = Number(String(period.opens_at).slice(0, 2)) * 60 + Number(String(period.opens_at).slice(3, 5));
    const close = open + locationShiftMinutes(period);
    if (start < open || start + duration > close || close - open < 20) return false;
    weeklyMinutes += duration;
  }
  const rate = config.hourly_rate;
  if (s.restaurantSettings?.employee_fee_calculation_enabled && rate != null &&
    (!Number.isFinite(Number(rate)) || Number(rate) < 0 || Number(rate) > 100000)) return false;
  return weeklyMinutes <= 96 * 60;
}

function bindAccountRoleSelector(form, onChange = () => { }) {
  const adminSwitch = form.querySelector('[name="role_admin"]'),
    options = form.querySelector(".account-custom-roles");
  const update = () => {
    if (options) options.hidden = Boolean(adminSwitch?.checked);
    const checkboxes = [...form.querySelectorAll('[name="custom_role_ids"]')],
      allSelected = checkboxes.length > 0 && checkboxes.every((input) => input.checked),
      allHint = form.querySelector("[data-role-all-hint]");
    if (allHint) allHint.hidden = !allSelected;
    onChange();
  };
  adminSwitch?.addEventListener("change", update);
  form
    .querySelectorAll('[name="custom_role_ids"]')
    .forEach((input) => input.addEventListener("change", update));
  update();
}

const accountWeekdayNames = new Map([[0, "Domingo"], [1, "Lunes"], [2, "Martes"], [3, "Miércoles"], [4, "Jueves"], [5, "Viernes"], [6, "Sábado"]]);
function locationShiftMinutes(period) {
  const minute = (value) => Number(String(value || "00:00").slice(0, 2)) * 60 + Number(String(value || "00:00").slice(3, 5));
  const start = minute(period.opens_at), end = minute(period.closes_at);
  return period.ends_next_day ? 1440 - start + end : end - start;
}
function accountClockValue(minute) {
  const time = Number(minute) % 1440;
  return `${String(Math.floor(time / 60)).padStart(2, "0")}:${String(time % 60).padStart(2, "0")}`;
}
function accountShiftAbsoluteMinute(period, timeValue) {
  if (!/^\d{2}:\d{2}$/.test(String(timeValue || ""))) return null;
  const minute = (value) => Number(String(value || "00:00").slice(0, 2)) * 60 + Number(String(value || "00:00").slice(3, 5));
  const start = minute(period.opens_at);
  let selected = minute(timeValue);
  if (period.ends_next_day && selected < start) selected += 1440;
  return Number.isInteger(selected) ? selected : null;
}
function accountShiftWorkMinutes(shift) { return Number(shift.work_minutes || 0); }
function accountLocationPickerDialog(selectedId = "") {
  return new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = "password-dialog account-location-picker bnwCssSCroll";
    const locations = s.locations || [];
    dialog.innerHTML = `<form method="dialog"><header><div><div class="eyebrow">Sede de trabajo</div><h3>Elige una sede</h3></div><button type="button" class="account-workflow-icon-button" data-location-picker-close aria-label="Cerrar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></header><div class="account-location-options">${locations.length ? locations.map((location) => `<button type="button" class="account-location-option ${location.id === selectedId ? "is-selected" : ""}" data-location-option="${esc(location.id)}"><strong>${esc(location.name)}</strong>${location.address ? `<small>${esc(location.address)}</small>` : ""}</button>`).join("") : '<p class="meta">No hay sedes activas disponibles.</p>'}</div></form>`;
    document.body.append(dialog);
    let settled = false;
    const finish = (value) => { if (settled) return; settled = true; resolve(value); if (dialog.open) dialog.close(); };
    dialog.addEventListener("click", (event) => { const option = event.target.closest("[data-location-option]"); if (option) finish(option.dataset.locationOption); });
    dialog.querySelector("[data-location-picker-close]").addEventListener("click", () => finish(null));
    dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(null); });
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.showModal();
  });
}
function accountShiftPickerMarkup(locationId, selected = []) {
  const location = s.locations.find((item) => item.id === locationId);
  const periods = (location?.location_hours || [])
    .filter((period) => !period.closed && period.id && period.opens_at && period.closes_at)
    .sort((a, b) => Number(a.weekday) - Number(b.weekday) || Number(a.period_order) - Number(b.period_order));
  const locationControl = location
    ? `<button type="button" class="account-schedule-location" data-select-shift-location aria-label="Cambiar sede"><strong>${esc(location.name)}</strong><span>Cambiar</span></button>`
    : `<button type="button" class="account-shifts-empty account-shifts-location-prompt" data-select-shift-location>Selecciona una sede para empezar.</button>`;
  if (!locationId) return `<section class="account-schedule-box"><h3>Jornadas disponibles</h3>${locationControl}</section><section class="account-schedule-box"><h3>Jornadas asignadas</h3><div class="account-shifts-empty">No hay ninguna jornada asignada.</div></section>`;
  if (!periods.length) return `<section class="account-schedule-box"><h3>Jornadas disponibles</h3>${locationControl}<div class="account-shifts-empty">Esta sede todavía no tiene jornadas abiertas configuradas.</div></section><section class="account-schedule-box"><h3>Jornadas asignadas</h3><div class="account-shifts-empty">No hay ninguna jornada asignada.</div></section>`;
  const assignments = new Map(selected.map((item) => [item.location_hour_id, item]));
  const availableDays = [...new Set(periods.map(period => Number(period.weekday)))], firstDay = availableDays[0], dayTabs = availableDays.map(day => `<button type="button" class="account-shift-day-tab ${day === firstDay ? 'is-active' : ''}" data-shift-day="${day}">${esc((accountWeekdayNames.get(day) || 'Día').slice(0, 3))}</button>`).join('');
  const dayPanels = availableDays.map(day => { const rows = periods.filter(p => Number(p.weekday) === day).map(period => { const open = Number(String(period.opens_at).slice(0, 2)) * 60 + Number(String(period.opens_at).slice(3, 5)), close = open + locationShiftMinutes(period), assigned = assignments.get(period.id), start = Number(assigned?.work_start_minute ?? open), end = start + Number(assigned?.work_minutes ?? Math.min(480, close - open)); return `<article class="account-shift-card ${assigned ? 'is-selected' : ''}" data-account-shift-card data-period-open="${open}" data-period-close="${close}" data-period-next-day="${period.ends_next_day ? 'true' : 'false'}"><input type="checkbox" data-account-shift-select value="${esc(period.id)}" ${assigned ? 'checked' : ''} hidden><input type="hidden" data-work-start value="${accountClockValue(start)}"><input type="hidden" data-work-end value="${accountClockValue(end)}"><button type="button" class="account-shift-choice ${assigned ? 'is-assigned' : ''}" data-edit-shift><span class="account-shift-checkbox" aria-hidden="true">${assigned ? '✓' : ''}</span><strong>Turno ${Number(period.period_order)}</strong><span>${accountClockValue(open)} a ${accountClockValue(close)}${close >= 1440 ? ' del día siguiente' : ''}</span></button></article>` }).join(''); return `<div class="account-shift-day-panel ${day === firstDay ? 'is-active' : ''}" data-shift-day-panel="${day}">${rows}</div>` }).join('');
  return `<section class="account-schedule-box"><h3>Jornadas disponibles</h3>${locationControl}<div class="account-shift-day-tabs bnwCssSCroll">${dayTabs}</div><div class="account-available-list bnwCssSCroll">${dayPanels}</div></section><section class="account-schedule-box"><h3>Jornadas asignadas</h3><div class="account-assigned-list bnwCssSCroll" data-assigned-list></div></section>`;
}
function renderAccountShiftPicker(form, locationId, selected = []) {
  const list = form.querySelector("[data-account-shift-options], #account-shift-options");
  if (list) list.innerHTML = accountShiftPickerMarkup(locationId, selected);
  renderAssignedShiftList(form);
}
function renderAssignedShiftList(form) {
  const out = form.querySelector('[data-assigned-list]'); if (!out) return;
  const location = s.locations.find(l => l.id === form.querySelector('[data-account-workflow-location]')?.value), selected = [...form.querySelectorAll('[data-account-shift-select]:checked')];
  if (!selected.length) { out.innerHTML = '<div class="account-shifts-empty">No hay jornadas asignadas. Asigna al menos una para guardar.</div>'; return; }
  const rows = selected.map(cb => { const card = cb.closest('[data-account-shift-card]'), period = (location?.location_hours || []).find(p => p.id === cb.value); if (!period) return ''; const start = accountShiftAbsoluteMinute(period, card.querySelector('[data-work-start]').value), end = accountShiftAbsoluteMinute(period, card.querySelector('[data-work-end]').value), canUnassign = selected.length > 1; return `<tr><td>${esc(accountWeekdayNames.get(Number(period.weekday)))}</td><td>${Number(period.period_order)}</td><td>${accountClockValue(start)}</td><td>${accountClockValue(end)}${end >= 1440 ? ' <small>Día siguiente</small>' : ''}</td><td><button type="button" data-edit-shift="${esc(cb.value)}" aria-label="Editar jornada">✎</button></td><td><button type="button" data-unassign-shift="${esc(cb.value)}" aria-label="Quitar jornada" title="${canUnassign ? 'Quitar esta jornada' : 'Debe conservar al menos una jornada asignada'}" ${canUnassign ? '' : 'disabled'}>Quitar</button></td></tr>` }).join('');
  const total = selected.reduce((sum, cb) => { const card = cb.closest('[data-account-shift-card]'), p = (location?.location_hours || []).find(x => x.id === cb.value); return sum + (p ? accountShiftAbsoluteMinute(p, card.querySelector('[data-work-end]').value) - accountShiftAbsoluteMinute(p, card.querySelector('[data-work-start]').value) : 0) }, 0), rate = form.querySelector('[name="hourly_rate"]')?.value, weeklyPay = rate !== undefined && rate !== '' ? Number(rate) * total / 60 : null;
  const feeLines = s.restaurantSettings?.employee_fee_calculation_enabled ? `<span>${rate ? `Tarifa: ${Number(rate).toFixed(2)} soles por hora` : 'Tarifa: Sin tarifa definida'}</span><span>${weeklyPay === null ? 'Pago semanal: Sin tarifa definida' : `Pago semanal: ${weeklyPay.toFixed(2)} soles`}</span>` : "";
  out.innerHTML = `<div class="account-assigned-table-wrap bnwCssSCroll"><table class="account-assigned-table"><thead><tr><th>Día</th><th>Turno</th><th>Entrada relativa</th><th>Salida relativa</th><th></th><th></th></tr></thead><tbody>${rows}</tbody></table></div><div class="account-assigned-summary"><span>Total trabajado: ${Math.floor(total / 60)} horas semanales</span>${feeLines}</div>`;
}
function bnwHourMarkup(selector, value) {
  return `<div class="bnw-hour" data-bnw-hour><button type="button" class="bnw-hour-trigger" aria-haspopup="listbox" aria-expanded="false"><span data-bnw-hour-value>${esc(accountClockValue(value))}</span><span class="bnw-hour-day" data-bnw-hour-day hidden></span><svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 7 5 5 5-5"/></svg></button><div class="bnw-hour-menu bnwCssSCroll" role="listbox" hidden></div><input type="hidden" ${selector} value="${esc(accountClockValue(value))}" data-absolute-minute="${Number(value)}"></div>`;
}
function configureBnwHour(input, min, max, selected, onChange) {
  const root = input?.closest("[data-bnw-hour]"); if (!root) return;
  const trigger = root.querySelector(".bnw-hour-trigger"), menu = root.querySelector(".bnw-hour-menu"), valueNode = root.querySelector("[data-bnw-hour-value]"), dayNode = root.querySelector("[data-bnw-hour-day]");
  const points = min <= max ? [min] : []; for (let minute = Math.ceil(min / 10) * 10; minute <= max; minute += 10)if (!points.includes(minute)) points.push(minute); if (max >= min && !points.includes(max)) points.push(max);
  const safe = Math.max(min, Math.min(max, selected));
  input.value = accountClockValue(safe); input.dataset.absoluteMinute = String(safe);
  valueNode.textContent = accountClockValue(safe); dayNode.hidden = safe < 1440; dayNode.textContent = safe >= 1440 ? "+1 día" : "";
  menu.innerHTML = points.map(minute => `<button type="button" role="option" aria-selected="${minute === safe}" class="bnw-hour-option ${minute === safe ? "is-selected" : ""} ${minute >= 1440 ? "is-next-day" : ""}" data-bnw-minute="${minute}"><span>${accountClockValue(minute)}</span>${minute >= 1440 ? '<small>día siguiente</small>' : ""}</button>`).join("") || '<p class="bnw-hour-empty">No hay horas disponibles.</p>';
  trigger.onclick = () => { const opening = menu.hidden; document.querySelectorAll(".bnw-hour-menu:not([hidden])").forEach(other => { other.hidden = true; other.closest("[data-bnw-hour]")?.querySelector(".bnw-hour-trigger")?.setAttribute("aria-expanded", "false") }); menu.hidden = !opening; trigger.setAttribute("aria-expanded", String(opening)); };
  menu.onclick = event => {
    const option = event.target.closest("[data-bnw-minute]"); if (!option) return;
    const minute = Number(option.dataset.bnwMinute);
    input.value = accountClockValue(minute); input.dataset.absoluteMinute = String(minute);
    valueNode.textContent = accountClockValue(minute); dayNode.hidden = minute < 1440; dayNode.textContent = minute >= 1440 ? "+1 día" : "";
    menu.querySelectorAll("[data-bnw-minute]").forEach(item => { const selected = Number(item.dataset.bnwMinute) === minute; item.setAttribute("aria-selected", String(selected)); item.classList.toggle("is-selected", selected) });
    menu.hidden = true; trigger.setAttribute("aria-expanded", "false"); onChange(minute); trigger.focus({ preventScroll: true });
  };
}
function openAccountShiftEditor(form, card, onChange) {
  const cb = card.querySelector('[data-account-shift-select]'), location = s.locations.find(l => l.id === form.querySelector('[data-account-workflow-location]')?.value), period = (location?.location_hours || []).find(p => p.id === cb.value);
  if (!period) return;
  const open = Number(card.dataset.periodOpen), close = Number(card.dataset.periodClose), wasAssigned = cb.checked,
    startInput = card.querySelector('[data-work-start]'), endInput = card.querySelector('[data-work-end]'),
    startDefault = wasAssigned ? accountShiftAbsoluteMinute(period, startInput.value) : open,
    endDefault = wasAssigned ? accountShiftAbsoluteMinute(period, endInput.value) : Math.min(close, open + 480);
  const dialog = document.createElement('dialog'); dialog.className = 'password-dialog account-shift-editor bnwCssSCroll';
  dialog.innerHTML = `<form method="dialog"><header><div><h3>${esc(accountWeekdayNames.get(Number(period.weekday)))} · Turno ${Number(period.period_order)}</h3><p class="meta">Horario del local: ${accountClockValue(open)}–${accountClockValue(close)}${close >= 1440 ? ' · día siguiente' : ''}</p></div></header><div class="account-shift-editor-fields"><label>Entrada${bnwHourMarkup('data-editor-start', startDefault)}<small data-start-day></small><button type="button" data-align-start>Igualar entrada del turno</button></label><label>Salida${bnwHourMarkup('data-editor-end', endDefault)}<small data-end-day></small><button type="button" data-align-end>Igualar salida del turno</button></label><label class="account-duration-control">Tiempo a trabajar<div><button type="button" data-duration-minus aria-label="Restar 10 minutos">−</button><output data-duration></output><button type="button" data-duration-plus aria-label="Sumar 10 minutos">+</button></div></label></div><footer><button type="button" class="btn secondary" data-shift-cancel>Cancelar</button><button type="button" class="btn primary" data-shift-save>Guardar</button></footer></form>`;
  document.body.append(dialog);
  const a = dialog.querySelector('[data-editor-start]'), b = dialog.querySelector('[data-editor-end]'), duration = dialog.querySelector('[data-duration]');
  const abs = el => Number(el.dataset.absoluteMinute), set = (el, n) => { configureBnwHour(el, el === a ? open : abs(a) + 10, el === a ? close - 10 : close, n, update); update(); };
  const update = () => {
    const x = abs(a);
    // Keep the exit inside the active interval and at least 10 minutes after entry.
    configureBnwHour(b, x + 10, close, abs(b), update);
    const y = abs(b), mins = Math.max(0, y - x), hours = Math.floor(mins / 60), remainingMinutes = mins % 60;
    duration.textContent = `${hours} H ${remainingMinutes} mins`;
    dialog.querySelector('[data-start-day]').textContent = x >= 1440 ? 'Día siguiente' : '';
    dialog.querySelector('[data-end-day]').textContent = y >= 1440 ? 'Día siguiente' : '';
    dialog.querySelector('[data-duration-minus]').disabled = y - 10 < x + 10;
    dialog.querySelector('[data-duration-plus]').disabled = y + 10 > close;
  };
  configureBnwHour(a, open, close - 10, Math.max(open, Math.min(close - 10, startDefault)), () => update());
  configureBnwHour(b, abs(a) + 10, close, Math.max(abs(a) + 10, Math.min(close, endDefault)), update); update();
  dialog.addEventListener('click', event => { if (!event.target.closest('[data-bnw-hour]')) dialog.querySelectorAll('.bnw-hour-menu:not([hidden])').forEach(menu => { menu.hidden = true; menu.closest('[data-bnw-hour]').querySelector('.bnw-hour-trigger').setAttribute('aria-expanded', 'false') }) });
  dialog.querySelector('[data-align-start]').onclick = () => set(a, open); dialog.querySelector('[data-align-end]').onclick = () => set(b, close);
  dialog.querySelector('[data-duration-minus]').onclick = () => set(b, abs(b) - 10); dialog.querySelector('[data-duration-plus]').onclick = () => set(b, abs(b) + 10);
  const closeDialog = () => { dialog.close(); dialog.remove(); };
  dialog.querySelector('[data-shift-cancel]').onclick = closeDialog;
  dialog.querySelector('[data-shift-save]').onclick = () => { const x = abs(a), y = abs(b); if (x < open || x >= close || y - x < 10 || y > close) { toast('La salida debe estar al menos 10 minutos después de la entrada y dentro del horario del turno.'); return; } startInput.value = accountClockValue(x); endInput.value = accountClockValue(y); cb.checked = true; card.classList.add('is-selected'); const choice = card.querySelector('[data-edit-shift]'); choice.classList.add('is-assigned'); choice.querySelector('.account-shift-checkbox').textContent = '✓'; renderAssignedShiftList(form); onChange(); closeDialog(); };
  dialog.addEventListener('cancel', e => { e.preventDefault(); closeDialog(); }); dialog.showModal(); update();
}
function bindAccountShiftPicker(form, onChange = () => { }) {
  const location = form.querySelector('[data-account-workflow-location], [name="location_id"]');
  form.querySelector('[data-account-shift-options], #account-shift-options')?.addEventListener('click', event => {
    const chooseLocation = event.target.closest('[data-select-shift-location]');
    if (chooseLocation) { accountLocationPickerDialog(location?.value || "").then(id => { if (!id || !location) return; location.value = id; renderAccountShiftPicker(form, id, []); onChange(); }).catch(error => toast(error?.message || "No se pudo abrir la selección de sedes.")); return; }
    const day = event.target.closest('[data-shift-day]');
    if (day) { const root = day.closest('[data-account-shift-options]'); root.querySelectorAll('[data-shift-day]').forEach(tab => tab.classList.toggle('is-active', tab === day)); root.querySelectorAll('[data-shift-day-panel]').forEach(panel => panel.classList.toggle('is-active', panel.dataset.shiftDayPanel === day.dataset.shiftDay)); return; }
    const button = event.target.closest('[data-edit-shift]'); if (!button) return;
    const card = button.closest('[data-account-shift-card]') || [...form.querySelectorAll('[data-account-shift-card]')].find(item => item.querySelector('[data-account-shift-select]')?.value === button.dataset.editShift);
    if (card) openAccountShiftEditor(form, card, onChange);
  });
}
function collectAccountShiftAssignments(form) {
  const selected = [...form.querySelectorAll("[data-account-shift-select]:checked")];
  if (!selected.length) return { assignments: [], error: "Selecciona al menos un horario de la sede." };
  const assignments = [];
  for (const checkbox of selected) {
    const card = checkbox.closest("[data-account-shift-card]");
    const period = {
      opens_at: `${String(Math.floor(Number(card.dataset.periodOpen) / 60)).padStart(2, "0")}:${String(Number(card.dataset.periodOpen) % 60).padStart(2, "0")}`,
      closes_at: accountClockValue(Number(card.dataset.periodClose) % 1440),
      ends_next_day: card.dataset.periodNextDay === "true",
    };
    const startMinute = accountShiftAbsoluteMinute(period, card.querySelector("[data-work-start]").value);
    const endMinute = accountShiftAbsoluteMinute(period, card.querySelector("[data-work-end]").value);
    const openMinute = Number(card.dataset.periodOpen), closeMinute = Number(card.dataset.periodClose);
    if (startMinute === null || startMinute < openMinute || startMinute >= closeMinute)
      return { assignments, error: "La hora de entrada debe estar dentro del horario abierto de la sede." };
    if (endMinute === null || endMinute - startMinute < 10 || endMinute > closeMinute)
      return { assignments, error: "La salida asignada debe estar al menos 10 minutos después de la entrada y no superar el cierre del horario." };
    assignments.push({ location_hour_id: checkbox.value, work_start_minute: startMinute, work_minutes: endMinute - startMinute });
  }
  const weeklyMinutes = assignments.reduce((sum, item) => sum + item.work_minutes, 0);
  if (weeklyMinutes > 96 * 60) return { assignments, error: "La suma semanal no puede superar 96 horas." };
  return { assignments, error: "" };
}

function accountShiftErrorMessage(code) {
  const messages = {
    admin_account_lookup_failed: "No se pudo validar tu cuenta de administrador. Cierra sesión, vuelve a entrar y prueba otra vez.",
    admin_restaurant_lookup_failed: "No se pudo validar el restaurante asociado a tu cuenta. Inténtalo de nuevo.",
    employee_requires_valid_work_schedule: "Asigna al menos un horario configurado para esta sede.",
    selected_shift_is_no_longer_available_or_duration_invalid: "Uno de los horarios cambió o ya no está disponible. Revísalo y vuelve a guardar.",
    account_shift_start_outside_period: "La hora de entrada asignada debe estar dentro del horario abierto de la sede.",
    account_shift_duration_exceeds_period: "La jornada asignada debe terminar dentro del horario abierto de la sede.",
    account_shift_weekly_limit_exceeded: "La suma de los horarios asignados no puede superar 96 horas semanales.",
    hourly_rate_invalid: "El pago por hora debe ser un monto válido entre S/ 0 y S/ 100 000.",
    employee_hourly_rate_save_failed: "No se pudo guardar el pago por hora. Inténtalo de nuevo.",
    account_shift_assignments_save_failed: "No se pudieron guardar los horarios de la cuenta.",
    account_shift_assignments_clear_failed: "No se pudieron quitar los horarios de la cuenta.",
    cannot_edit_another_admin: "No puedes editar la cuenta de otro administrador.",
    admin_account_role_is_immutable: "La cuenta administradora no se puede degradar ni cambiar de rol.",
    restaurant_must_keep_one_active_admin: "No puedes quitarte el acceso de administrador porque eres el único administrador activo del restaurante.",
  };
  return messages[code] || code;
}

function isAdminRoleSelection(form) {
  return form.querySelector('[name="role_admin"]')?.checked === true;
}

async function staffAdminRequest(payload) {
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  const accessToken = String(sessionData?.session?.access_token || "").replace(/^Bearer\s+/i, "").trim();
  if (sessionError || !accessToken) {
    throw new Error("Tu sesión no está disponible. Vuelve a iniciar sesión antes de administrar cuentas.");
  }

  const multipart = payload instanceof FormData;
  const headers = new Headers({
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${accessToken}`,
    "x-bnw-session-token": accessToken,
  });
  const body = multipart ? payload : JSON.stringify(payload);
  if (!multipart) headers.set("Content-Type", "application/json");

  // Forward the signed session in both headers. The function validates this
  // token itself, including when the Edge gateway does not receive Authorization.
  const response = await fetch(`${SUPABASE_URL.replace(/\/$/, "")}/functions/v1/staff-admin`, {
    method: "POST",
    headers,
    body,
    cache: "no-store",
    mode: "cors",
  });
  let data = {};
  try { data = await response.json(); } catch { }
  if (!response.ok || data?.error || data?.code) {
    const gatewayError = response.headers.get("sb-error-code");
    throw new Error(data?.error || data?.code || data?.message || gatewayError || `staff_admin_http_${response.status}`);
  }
  return data;
}

async function uploadAccountPhotoRequest(payload) {
  return staffAdminRequest(payload);
}

function accountPhotoErrorMessage(value) {
  const code = String(value || "").split(":")[0];
  const messages = {
    cannot_change_another_admin_photo: "Solo puedes cambiar tu propia foto de administrador.",
    active_account_not_found: "La cuenta ya no está activa. Actualiza la lista e inténtalo de nuevo.",
    account_photo_must_be_png_jpeg_or_webp_under_5mb: "Elige una imagen PNG, JPG o WebP de hasta 5 MB.",
  };
  if (messages[code]) return messages[code];
  if (code === "account_photo_upload_failed") return "No se pudo subir la foto. Revisa tu conexión e inténtalo de nuevo.";
  if (code === "account_photo_save_failed") return "La foto se subió, pero no se pudo asociar a la cuenta.";
  if (code === "account_photo_clear_failed") return "No se pudo quitar la foto de la cuenta.";
  if (String(value || "").startsWith("Tu sesión")) return String(value);
  return "No se pudo actualizar la foto de perfil. Inténtalo de nuevo.";
}

function accountPhotoDialog(account) {
  const isSelf = account.auth_user_id === s.authUserId;
  if (s.role !== "Administrador" || (account.role === "admin" && !isSelf) || !account.is_active) return;
  const d = document.createElement("dialog");
  d.className = "password-dialog account-photo-dialog";
  const initialUrl = account.avatar_url || (isSelf ? s.userAvatarUrl : "");
  const initials = String(account.display_name || "?").trim().slice(0, 1).toUpperCase();
  const hasPhoto = () => Boolean(account.avatar_path || account.avatar_url || (isSelf && s.userAvatarUrl));
  d.innerHTML = `<form method="dialog"><header class="account-photo-head"><div><h2>Foto de perfil</h2><p>${esc(account.display_name)}</p></div><button type="button" class="account-photo-close" aria-label="Cerrar">×</button></header><div class="account-photo-preview" data-photo-preview>${initialUrl ? `<img src="${esc(initialUrl)}" alt="Foto de ${esc(account.display_name)}">` : `<span>${esc(initials)}</span>`}</div><p class="password-error" role="alert"></p><footer class="account-photo-actions"><button type="button" class="btn danger-button" data-delete-photo ${hasPhoto() ? "" : "disabled"}>Eliminar foto</button><span></span><button type="button" class="btn secondary" data-cancel-photo>Cancelar</button><button type="button" class="btn primary" data-upload-photo>Subir foto</button></footer><input type="file" accept="image/png,image/jpeg,image/webp" hidden></form>`;
  document.body.appendChild(d);
  const form = d.querySelector("form"),
    fileInput = form.querySelector('input[type="file"]'),
    preview = form.querySelector("[data-photo-preview]"),
    errorNode = form.querySelector(".password-error"),
    uploadButton = form.querySelector("[data-upload-photo]"),
    deleteButton = form.querySelector("[data-delete-photo]");
  let busy = false, previewUrl = null;
  const updatePreview = (url) => {
    preview.innerHTML = url
      ? `<img src="${esc(url)}" alt="Foto de ${esc(account.display_name)}">`
      : `<span>${esc(initials)}</span>`;
    deleteButton.disabled = busy || !hasPhoto();
  };
  const setBusy = (value, label = "Subir foto") => {
    busy = value;
    uploadButton.disabled = value;
    deleteButton.disabled = value || !hasPhoto();
    form.querySelector("[data-cancel-photo]").disabled = value;
    form.querySelector(".account-photo-close").disabled = value;
    uploadButton.textContent = label;
  };
  uploadButton.addEventListener("click", () => fileInput.click());
  form.querySelectorAll("[data-cancel-photo], .account-photo-close").forEach((button) => button.addEventListener("click", () => d.close()));
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    fileInput.value = "";
    errorNode.textContent = "";
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 5 * 1024 * 1024) {
      errorNode.textContent = "Elige una imagen PNG, JPG o WebP de hasta 5 MB.";
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    updatePreview(previewUrl);
    setBusy(true, "Subiendo…");
    try {
      const payload = new FormData();
      payload.set("action", "update_account_photo");
      payload.set("auth_user_id", account.auth_user_id);
      payload.set("photo", file, file.name);
      const data = await uploadAccountPhotoRequest(payload);
      let signedUrl = data.avatar_url;
      if (!signedUrl && data.avatar_path) {
        const { data: signed } = await supabase.storage.from("restaurant-assets").createSignedUrl(data.avatar_path, 3600);
        signedUrl = signed?.signedUrl || "";
      }
      account.avatar_path = data.avatar_path;
      account.avatar_url = signedUrl || "";
      if (isSelf) s.userAvatarUrl = signedUrl || null;
      if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
      updatePreview(account.avatar_url);
      render();
      toast("Foto de perfil actualizada.");
    } catch (error) {
      if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = null; }
      updatePreview(account.avatar_url || (isSelf ? s.userAvatarUrl : ""));
      errorNode.textContent = accountPhotoErrorMessage(error.message);
    } finally {
      setBusy(false);
      deleteButton.disabled = !hasPhoto();
    }
  });
  deleteButton.addEventListener("click", async () => {
    if (busy) return;
    errorNode.textContent = "";
    setBusy(true, "Subir foto");
    try {
      await staffAdminRequest({ action: "delete_account_photo", auth_user_id: account.auth_user_id });
      account.avatar_path = null;
      account.avatar_url = "";
      if (isSelf) s.userAvatarUrl = null;
      updatePreview("");
      render();
      toast("Foto de perfil eliminada.");
    } catch (error) {
      errorNode.textContent = accountPhotoErrorMessage(error.message);
    } finally {
      setBusy(false);
      deleteButton.disabled = !hasPhoto();
    }
  });
  d.addEventListener("close", () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    d.remove();
  });
  d.showModal();
}

// Abre el formulario para editar una cuenta existente.
function editAccountDialog(account) {
  const isAdmin = account.role === "admin",
    isSelf = account.auth_user_id === s.authUserId;
  if (s.role !== "Administrador" || (isAdmin && !isSelf) || !account.is_active) return;
  const d = document.createElement("dialog");
  d.className = "password-dialog account-dialog";
  const initialWorkflow = isAdmin ? null : {
    role_ids: account.role_ids || [],
    location_id: account.location_id || "",
    shift_assignments: account.schedules || [],
    hourly_rate: account.hourly_rate,
  };
  d.innerHTML = `<form method="dialog"><div class="panel-title">Editar cuenta</div><label class="dialog-label">Nombre visible<input name="display_name" maxlength="100" required value="${esc(account.display_name)}"></label><label class="account-admin-toggle"><span><strong>Administrador</strong><small>Acceso administrativo del restaurante</small></span><input type="checkbox" name="role_admin" ${isAdmin ? "checked" : ""}><i aria-hidden="true"></i></label><button type="button" class="btn account-workflow-trigger" data-account-workflow-toggle>Configurar flujo de trabajo de este colaborador</button><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-edit-account-photo>Foto</button><button class="btn secondary" value="cancel" formnovalidate>Cancelar</button><button class="btn primary" id="save-account" value="save">Guardar cambios</button></div></form>`;
  document.body.appendChild(d);
  const f = d.querySelector("form"),
    workflowButton = f.querySelector("[data-account-workflow-toggle]"),
    save = f.querySelector("#save-account");
  let workflowConfig = initialWorkflow;
  const accountEditSnapshot = (name, admin, config) => JSON.stringify({
    display_name: String(name || "").trim(),
    is_admin: Boolean(admin),
    workflow: admin ? null : accountWorkflowComparable(config, Boolean(s.restaurantSettings?.employee_fee_calculation_enabled)),
  });
  const originalSnapshot = accountEditSnapshot(account.display_name, isAdmin, initialWorkflow);
  const updateFields = () => {
    const selectedAdmin = isAdminRoleSelection(f),
      complete = selectedAdmin || accountWorkflowIsComplete(workflowConfig),
      changed = accountEditSnapshot(f.elements.display_name.value, selectedAdmin, workflowConfig) !== originalSnapshot;
    if (workflowButton) {
      workflowButton.hidden = selectedAdmin;
      workflowButton.classList.toggle("is-configured", complete && !selectedAdmin);
      workflowButton.textContent = complete && !selectedAdmin
        ? "Editar flujo de trabajo de este colaborador"
        : "Configurar flujo de trabajo de este colaborador";
    }
    save.disabled = !f.elements.display_name.value.trim() || (!selectedAdmin && !complete) || !changed;
  };
  f.querySelector("[data-edit-account-photo]").addEventListener("click", () => accountPhotoDialog(account));
  workflowButton?.addEventListener("click", async () => {
    workflowButton.disabled = true;
    try {
      const next = await accountWorkflowDialog({
        roleIds: workflowConfig?.role_ids || [],
        locationId: workflowConfig?.location_id || "",
        assignments: workflowConfig?.shift_assignments || [],
        hourlyRate: workflowConfig?.hourly_rate ?? null,
        baselineConfig: workflowConfig,
        targetAccount: { ...account, display_name: f.elements.display_name.value },
      });
      if (next) {
        workflowConfig = next;
        toast('Configuración lista. Pulsa «Guardar cambios» en Editar cuenta para guardarla.');
      }
    } catch (error) {
      toast(error?.message || "No se pudo abrir el flujo de trabajo.");
    } finally {
      workflowButton.disabled = false;
      updateFields();
    }
  });
  f.elements.display_name.addEventListener("input", updateFields);
  f.querySelector('[name="role_admin"]')?.addEventListener("change", updateFields);
  updateFields();
  d.showModal();
  f.addEventListener("submit", async (e) => {
    if (e.submitter?.id !== "save-account") return;
    e.preventDefault();
    const err = f.querySelector(".password-error"),
      name = new FormData(f).get("display_name").trim(),
      adminSelected = isAdminRoleSelection(f),
      roleIds = adminSelected ? selectedAccountRoleIds(f) : workflowConfig?.role_ids || [],
      shiftResult = adminSelected ? { assignments: [], error: "" } : { assignments: workflowConfig?.shift_assignments || [], error: accountWorkflowIsComplete(workflowConfig) ? "" : "Completa el flujo de trabajo del colaborador." };
    err.textContent = "";
    if (!name) {
      err.textContent = "Escribe el nombre de la cuenta.";
      return;
    }
    if (!adminSelected && (!roleIds.length || shiftResult.error)) {
      err.textContent = "Completa el flujo de trabajo antes de guardar la cuenta.";
      return;
    }
    if (accountEditSnapshot(name, adminSelected, workflowConfig) === originalSnapshot) return;
    save.disabled = true;
    try {
      await staffAdminRequest({
        action: "update",
        auth_user_id: account.auth_user_id,
        display_name: name,
        role_ids: roleIds,
        location_id: adminSelected ? null : workflowConfig.location_id,
        shift_assignments: adminSelected ? [] : shiftResult.assignments,
        hourly_rate: adminSelected ? null : s.restaurantSettings?.employee_fee_calculation_enabled
          ? workflowConfig?.hourly_rate ?? null
          : undefined,
      });
      d.close();
      const downgradedSelf = isAdmin && isSelf && !adminSelected;
      if (downgradedSelf) {
        // Apply the new permissions and attendance guard immediately. The
        // staff-admin request changes the database, but the current JS session
        // otherwise keeps its cached admin role until a page reload.
        s.accountDate = "";
        accountsStaticSnapshot = null;
        s.accountsLoadedKey = null;
        await loadAuthenticatedProfile({ id: s.authUserId });
        if (!canOpenWorkspace(s.page)) s.page = defaultWorkspaceForAccount();
      }
      await loadAccounts();
      if (downgradedSelf) {
        render();
        orderFlow.enter(s.page);
        workspaces.enter(s.page);
        startAttendanceWatchers();
      }
      toast("Cuenta actualizada.");
    } catch (error) {
      err.textContent = error.message || "No se pudo actualizar la cuenta.";
    } finally {
      if (save.isConnected) updateFields();
    }
  });
  d.addEventListener("close", () => d.remove());
}

const attendanceErrorMessages = {
  attendance_password_required: "Escribe tu contraseña para confirmar la marca.",
  attendance_reauthentication_required: "Confirma tu contraseña para registrar la asistencia.",
  attendance_password_invalid: "La contraseña no es correcta.",
  attendance_no_active_shift: "No hay un turno asignado en curso para esta persona.",
  attendance_account_not_found: "No se encontró una cuenta activa del restaurante para esta marca.",
  attendance_admin_target_forbidden: "No se puede marcar asistencia a una cuenta Administrador.",
  active_account_required: "La cuenta ya no está activa. Vuelve a iniciar sesión o consulta con el administrador.",
  active_restaurant_required: "El restaurante no está activo y no se puede registrar asistencia.",
  attendance_permission_denied: "La configuración del restaurante no permite esta marca.",
  attendance_entry_not_required: "Este turno no requiere marcar entrada.",
  attendance_exit_not_required: "Este turno no requiere marcar salida.",
  attendance_check_in_required: "Primero debe quedar registrada la entrada del turno.",
  attendance_already_checked_in: "La entrada de este turno ya fue registrada.",
  attendance_already_checked_out: "La salida de este turno ya fue registrada.",
  attendance_event_invalid: "La acción de asistencia no es válida.",
  attendance_actor_mismatch: "La sesión cambió. Recarga la aplicación e inténtalo de nuevo.",
  attendance_shift_note_locked: "La nota de este turno ya quedó cerrada y no se puede modificar.",
  attendance_monthly_note_reset_manual_only: "El reinicio manual no está disponible mientras el reinicio automático esté activado.",
  attendance_monthly_note_target_invalid: "Solo se puede reiniciar la nota mensual de un colaborador del restaurante.",
  attendance_admin_notes_unavailable: "Las cuentas Administrador no tienen notas de asistencia.",
  attendance_actions_require_password_reauthentication: "Vuelve a confirmar tu contraseña para registrar asistencia.",
};
function attendanceMessage(code) {
  const key = String(code || "").split(/[\n:]/)[0].trim();
  return attendanceErrorMessages[key] || "No se pudo registrar la asistencia. Revisa tu conexión e inténtalo de nuevo.";
}

// Cada marca se confirma con la contraseña del usuario que la está solicitando.
function markAttendanceDialog(account, eventType) {
  const d = document.createElement("dialog");
  d.className = "password-dialog";
  d.innerHTML = `<form method="dialog"><div class="panel-title">Registrar ${eventType === "check_in" ? "entrada" : "salida"}</div><p class="meta">${esc(account.display_name)} · ${eventType === "check_in" ? "Confirma que comenzó su turno." : "Confirma que terminó su turno."} Esta marca queda guardada en el historial.</p><label class="dialog-label">Tu contraseña<input name="attendance_password" type="password" autocomplete="current-password" required></label><p class="password-error" role="alert"></p><div class="dialog-actions"><button class="btn secondary" value="cancel" formnovalidate>Cancelar</button><button class="btn primary" id="confirm-attendance" value="save">Confirmar marca</button></div></form>`;
  document.body.appendChild(d);
  const f = d.querySelector("form");
  d.showModal();
  f.addEventListener("submit", async (e) => {
    if (e.submitter?.id !== "confirm-attendance") return;
    e.preventDefault();
    const btn = f.querySelector("#confirm-attendance"),
      err = f.querySelector(".password-error"),
      fields = new FormData(f),
      password = String(fields.get("attendance_password") || "");
    btn.disabled = true;
    const { data, error } = await supabase.functions.invoke("attendance-action", {
      body: { action: "mark", target_id: account.auth_user_id, event_type: eventType, password },
    });
    btn.disabled = false;
    if (error || data?.error) {
      let failure = data?.error;
      if (!failure && error?.context?.json) try { failure = (await error.context.json())?.error; } catch { }
      err.textContent = attendanceMessage(failure || error?.message);
      return;
    }
    d.close();
    await loadAccounts();
    toast(eventType === "check_in" ? "Entrada registrada." : "Salida registrada.");
  });
  d.addEventListener("close", () => d.remove());
}
// Guarda o actualiza la asistencia de un miembro del personal.
async function markAttendance(staffId, eventType = "check_in") {
  const account = s.accounts.find((a) => a.auth_user_id === staffId);
  if (!account) return;
  markAttendanceDialog(account, eventType);
}
// Abre el formulario para crear una nueva cuenta de personal.
async function createAccountDialog() {
  // Do not trust a cached location list when creating a new account. A location
  // may have been created in another tab/session after the account snapshot.
  const [locationsResult, restaurantResult, rolesResult] = await Promise.all([
    supabase
      .from("locations")
      .select("id,name,address,location_hours(id,weekday,period_order,opens_at,closes_at,closed,ends_next_day)")
      .eq("restaurant_id", s.restaurantId)
      .eq("is_active", true)
      .order("name"),
    supabase
      .from("restaurants")
      .select("available_role_ids")
      .eq("id", s.restaurantId)
      .maybeSingle(),
    supabase.from("roles").select("id,key,name,permissions,sort_order").order("sort_order"),
  ]);
  if (locationsResult.error || restaurantResult.error || rolesResult.error || !restaurantResult.data) {
    toast("No se pudieron actualizar las sedes y los roles. Cierra y vuelve a intentar.");
    return;
  }
  s.locations = locationsResult.data || [];
  s.availableRoleIds = Array.isArray(restaurantResult.data.available_role_ids)
    ? restaurantResult.data.available_role_ids
    : [];
  const allowedRoleIds = new Set(s.availableRoleIds);
  s.availableRoles = (rolesResult.data || []).filter((role) => allowedRoleIds.has(role.id));
  const d = document.createElement("dialog");
  d.className = "password-dialog account-dialog";
  d.innerHTML = `<form method="dialog" novalidate><div class="panel-title">Crear cuenta</div><p class="meta">La persona iniciará sesión con el usuario y la contraseña que asignes.</p><label class="dialog-label">Nombre completo<input name="display_name" maxlength="100" required autocomplete="name" placeholder="Ej. Ana Morales"></label><label class="dialog-label">Nombre de usuario<input name="username" id="new-account-username" maxlength="49" required autocomplete="off" placeholder="Ej. ana.morales"><span class="meta">Sin espacios; se guardará en minúsculas y sin tildes.</span><span class="username-availability" id="username-availability" aria-live="polite"></span></label><label class="dialog-label">Contraseña inicial<span class="password-input-wrap"><input id="new-account-password" name="password" type="password" minlength="6" maxlength="20" required autocomplete="new-password" aria-describedby="new-account-password-requirements">${passwordVisibilityButton("new-account-password")}</span></label>${accountPasswordRequirementsMarkup("new-account-password-requirements")}<label class="account-admin-toggle"><span><strong>Administrador</strong><small>Acceso administrativo del restaurante</small></span><input type="checkbox" name="role_admin"><i aria-hidden="true"></i></label><button type="button" class="btn account-workflow-trigger" id="configure-account-workflow">Configurar flujo de trabajo de este colaborador</button><p class="password-error" role="alert"></p><div class="dialog-actions"><button class="btn secondary" value="cancel" formnovalidate>Cancelar</button><button class="btn primary" id="submit-new-account" value="save" disabled>Crear cuenta</button></div></form>`;
  document.body.appendChild(d);
  const form = d.querySelector("form"),
    workflowButton = form.querySelector("#configure-account-workflow"),
    adminSwitch = form.querySelector('[name="role_admin"]'),
    submit = form.querySelector("#submit-new-account");
  const usernameInput = form.querySelector("#new-account-username"),
    usernameHelp = form.querySelector("#username-availability");
  bindPasswordVisibility(form);
  let usernameCheckVersion = 0, workflowConfig = null;
  const checkUsernameAvailability = async () => {
    const version = ++usernameCheckVersion,
      username = normalizeUsername(usernameInput.value);
    usernameHelp.textContent = "";
    usernameHelp.className = "username-availability";
    if (!/^[a-z0-9._-]{1,49}$/.test(username)) return false;
    let data, error;
    try {
      ({ data, error } = await supabase
        .from("accounts")
        .select("auth_user_id")
        .eq("username", username)
        .eq("is_active", true)
        .maybeSingle());
    } catch {
      error = true;
    }
    if (version !== usernameCheckVersion) return Boolean(data);
    if (error) {
      usernameHelp.textContent =
        "No se pudo comprobar el usuario. Vuelve a intentarlo.";
      usernameHelp.classList.add("error");
      return false;
    }
    if (data) {
      usernameHelp.textContent = "Este nombre ya está tomado.";
      usernameHelp.classList.add("error");
      return true;
    }
    usernameHelp.textContent = "Nombre disponible.";
    usernameHelp.classList.add("available");
    return false;
  };
  usernameInput.addEventListener("input", () => {
    usernameCheckVersion++;
    usernameHelp.textContent = "";
    usernameHelp.className = "username-availability";
    syncRole();
  });
  usernameInput.addEventListener("blur", async () => { await checkUsernameAvailability(); syncRole(); });
  const syncRole = () => {
    const adminSelected = isAdminRoleSelection(form),
      nameValid = Boolean(form.elements.display_name.value.trim()),
      usernameValid = /^[a-z0-9._-]{1,49}$/.test(normalizeUsername(usernameInput.value)),
      passwordValid = validAccountPassword(form.elements.password.value),
      workflowComplete = accountWorkflowIsComplete(workflowConfig);
    workflowButton.hidden = adminSelected;
    workflowButton.classList.toggle("is-configured", workflowComplete && !adminSelected);
    workflowButton.textContent = workflowComplete
      ? "Editar flujo de trabajo de este colaborador"
      : "Configurar flujo de trabajo de este colaborador";
    submit.disabled = !nameValid || !usernameValid || !passwordValid ||
      (!adminSelected && !workflowComplete);
  };
  workflowButton.addEventListener("click", async () => {
    workflowButton.disabled = true;
    try {
      const next = await accountWorkflowDialog({
        roleIds: workflowConfig?.role_ids || [],
        locationId: workflowConfig?.location_id || "",
        assignments: workflowConfig?.shift_assignments || [],
        hourlyRate: workflowConfig?.hourly_rate ?? null,
        baselineConfig: workflowConfig,
        targetAccount: { display_name: form.elements.display_name.value.trim() || "Este colaborador" },
      });
      if (next) workflowConfig = next;
    } catch (error) {
      toast(error?.message || "No se pudo abrir el flujo de trabajo.");
    } finally {
      workflowButton.disabled = false;
      syncRole();
    }
  });
  form.querySelectorAll('[name="display_name"], [name="password"]').forEach((input) => input.addEventListener("input", syncRole));
  form.elements.password.addEventListener("input", () => {
    const valid = validAccountPassword(form.elements.password.value), validation = form.querySelector("[data-password-validation]");
    validation.textContent = valid ? "Contraseña válida." : "La contraseña todavía no cumple los requisitos.";
    validation.classList.toggle("is-valid", valid); validation.classList.toggle("is-invalid", !valid);
  });
  adminSwitch.addEventListener("change", syncRole);
  syncRole();
  d.showModal();
  form.addEventListener("submit", async (e) => {
    if (!e.submitter || e.submitter.id !== "submit-new-account") return;
    e.preventDefault();
    const data = new FormData(form),
      error = form.querySelector(".password-error"),
      username = normalizeUsername(data.get("username")),
      adminSelected = isAdminRoleSelection(form),
      roleIds = adminSelected ? selectedAccountRoleIds(form) : workflowConfig?.role_ids || [],
      shiftResult = adminSelected ? { assignments: [], error: "" } : { assignments: workflowConfig?.shift_assignments || [], error: accountWorkflowIsComplete(workflowConfig) ? "" : "Completa el flujo de trabajo del colaborador." };
    error.textContent = "";
    if (!/^[a-z0-9._-]{1,49}$/.test(username)) {
      error.textContent =
        "El usuario debe tener hasta 49 caracteres: letras, números, punto, guion o guion bajo.";
      return;
    }
    if (!roleIds.length) {
      error.textContent = adminSelected ? "No se encontró el rol de Administrador disponible." : "Configura al menos un rol para el colaborador.";
      return;
    }
    if (!validAccountPassword(String(data.get("password") || ""))) {
      error.textContent = accountPasswordRequirements;
      submit.disabled = false;
      form.elements.password.focus();
      return;
    }
    if (!adminSelected && shiftResult.error) {
      error.textContent = "Configura el flujo de trabajo: elige sede, rol y al menos un turno.";
      return;
    }
    submit.disabled = true;
    const usernameTaken = await checkUsernameAvailability();
    if (usernameTaken || usernameHelp.classList.contains("error")) {
      submit.disabled = false;
      usernameInput.focus();
      if (usernameTaken)
        error.textContent = "Elige otro nombre de usuario para continuar.";
      return;
    }
    try {
      const createPayload = {
        action: "create",
        display_name: data.get("display_name"),
        username,
        role_ids: roleIds,
        location_id: !adminSelected ? workflowConfig.location_id : null,
        password: data.get("password"),
        shift_assignments: adminSelected ? [] : shiftResult.assignments,
        hourly_rate: !adminSelected && s.restaurantSettings?.employee_fee_calculation_enabled
          ? workflowConfig?.hourly_rate ?? null
          : null,
      };
      try {
        await staffAdminRequest(createPayload);
      } catch (requestError) {
        const failure = requestError.message || "No se pudo crear la cuenta.";
        if (failure === "username_taken") {
          usernameHelp.textContent = "Este nombre ya está tomado.";
          usernameHelp.classList.add("error");
          usernameInput.focus();
          return;
        }
        throw new Error(accountShiftErrorMessage(failure));
      }
      d.close();
      await loadAccounts();
      toast("Cuenta creada. Puedes agregar su foto desde Editar cuenta.");
    } catch (err) {
      error.textContent = err.message || "No se pudo crear la cuenta.";
    } finally {
      if (submit.isConnected) syncRole();
    }
  });
  d.addEventListener("close", () => d.remove());
}
// Abre el diálogo para administrar las sedes disponibles.
function manageLocationsDialog() {
  const d = document.createElement("dialog");
  d.className = "password-dialog account-dialog";
  const draw = () => {
    const rows = s.locations
      .map(
        (l) =>
          '<div class="location-row"><span><strong>' +
          esc(l.name) +
          "</strong><small>" +
          esc(l.address || "Sin dirección") +
          '</small></span><span class="location-actions"><button type="button" class="rowaction" data-rename-location="' +
          l.id +
          '">Editar</button><button type="button" class="rowaction danger-action" data-delete-location="' +
          l.id +
          '" ' +
          (s.locations.length <= 1
            ? 'disabled title="El restaurante debe conservar al menos una sede"'
            : "") +
          ">Eliminar</button></span></div>",
      )
      .join("");
    d.innerHTML =
      '<form method="dialog"><div class="panel-title">Gestionar sedes</div><p class="meta">Las sedes con cuentas o historial asociado no se pueden eliminar.</p><div class="location-list">' +
      (rows || '<div class="empty">Aún no hay sedes.</div>') +
      '</div><div class="dialog-actions"><button class="btn secondary" value="close">Cerrar</button><button type="button" class="btn primary" id="open-create-location">＋ Crear sede</button></div></form>';
    d.querySelector("#open-create-location").onclick = () =>
      editLocationDialog();
    d.querySelectorAll("[data-rename-location]").forEach(
      (b) =>
      (b.onclick = () => {
        const l = s.locations.find((x) => x.id === b.dataset.renameLocation);
        if (l) editLocationDialog(l);
      }),
    );
    d.querySelectorAll("[data-delete-location]").forEach(
      (b) =>
      (b.onclick = () => {
        const l = s.locations.find((x) => x.id === b.dataset.deleteLocation);
        if (l) deleteLocation(l);
      }),
    );
  };
  draw();
  document.body.appendChild(d);
  d.showModal();
  d.addEventListener("close", () => d.remove());
}
const locationWeekdays = [
  [1, "Lunes"],
  [2, "Martes"],
  [3, "Miércoles"],
  [4, "Jueves"],
  [5, "Viernes"],
  [6, "Sábado"],
  [0, "Domingo"],
];
const locationMinuteOfDay = (value) => /^\d{2}:\d{2}$/.test(value || "")
  ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5))
  : null;
const locationClock = (minute) => `${String(Math.floor((minute % 1440 + 1440) % 1440 / 60)).padStart(2, "0")}:${String((minute % 60 + 60) % 60).padStart(2, "0")}`;
const setLocationHidden = (element, hidden) => {
  const next = Boolean(hidden);
  if (element && element.hidden !== next) element.hidden = next;
};
function locationBnwHourMarkup(label, name, value = "00:00") {
  const minute = locationMinuteOfDay(value) ?? 0;
  return `<div class="bnw-hour location-bnw-hour" data-location-bnw-hour data-time-name="${name}"><select data-location-hour aria-label="Hora de ${label}"><option value="${Math.floor(minute / 60)}">${String(Math.floor(minute / 60)).padStart(2, "0")}</option></select><span class="location-bnw-hour-colon" aria-hidden="true">:</span><select data-location-minute aria-label="Minutos de ${label}"><option value="${minute % 60}">${String(minute % 60).padStart(2, "0")}</option></select><span class="location-bnw-hour-next-day" data-location-hour-next-day hidden>+1 día</span><input type="hidden" name="${name}" value="${esc(value)}" data-location-time></div>`;
}
function setLocationBnwHourWindow(root, minMinute, maxMinute, selectedMinute, nextDay = false, extraValues = []) {
  const hour = root.querySelector("[data-location-hour]"), minute = root.querySelector("[data-location-minute]"),
    hidden = root.querySelector("[data-location-time]"), badge = root.querySelector("[data-location-hour-next-day]");
  const first = Math.ceil(minMinute / 10) * 10, last = Math.floor(maxMinute / 10) * 10, values = [];
  for (let value = first; value <= last; value += 10) values.push(value);
  if (maxMinute === 1439 && minMinute <= 1439) values.push(1439);
  values.push(...extraValues.filter((value) => Number.isFinite(value)));
  values.sort((a, b) => a - b);
  for (let index = values.length - 1; index > 0; index -= 1) if (values[index] === values[index - 1]) values.splice(index, 1);
  if (!values.length) {
    hour.disabled = true; minute.disabled = true;
    hour.innerHTML = '<option value="">—</option>'; minute.innerHTML = '<option value="">—</option>';
    hidden.value = "";
    delete root.dataset.absoluteMinute;
    setLocationHidden(badge, true);
    return false;
  }
  hour.disabled = false; minute.disabled = false;
  const chosen = values.reduce((best, value) => Math.abs(value - selectedMinute) < Math.abs(best - selectedMinute) ? value : best, values[0]);
  const hours = [...new Set(values.map((value) => Math.floor(value / 60)))];
  const hourOptions = hours.map((value) => `<option value="${value}" ${Math.floor(chosen / 60) === value ? "selected" : ""}>${String(value % 24).padStart(2, "0")}</option>`).join("");
  const minuteValues = values.filter((value) => Math.floor(value / 60) === Math.floor(chosen / 60));
  const minuteOptions = minuteValues.map((value) => `<option value="${value % 60}" ${value === chosen ? "selected" : ""}>${String(value % 60).padStart(2, "0")}</option>`).join("");
  const optionValues = (select) => [...select.options].map((option) => option.value).join(",");
  const hourValues = hours.join(",");
  const minuteOptionValues = minuteValues.map((value) => String(value % 60)).join(",");
  if (optionValues(hour) !== hourValues) hour.innerHTML = hourOptions;
  if (optionValues(minute) !== minuteOptionValues) minute.innerHTML = minuteOptions;
  hour.value = String(Math.floor(chosen / 60)); minute.value = String(chosen % 60);
  hidden.value = locationClock(chosen);
  root.dataset.absoluteMinute = String(chosen);
  setLocationHidden(badge, !nextDay || chosen < 1440);
  return true;
}
function locationPeriodMarkup(label, period = {}) {
  const overnight = Boolean(period.ends_next_day);
  const opens = String(period.opens_at || "00:00").slice(0, 5), closes = String(period.closes_at || "00:00").slice(0, 5);
  return `<div class="location-period" data-location-period data-period-id="${esc(period.id || "")}"><label class="location-period-time"><span>Entrada</span>${locationBnwHourMarkup(`entrada ${label}`, "opens_at", opens)}</label><label class="location-period-time"><span>Salida</span>${locationBnwHourMarkup(`salida ${label}`, "closes_at", closes)}</label><button type="button" class="location-next-day-toggle ${overnight ? "is-active" : ""}" data-toggle-next-day aria-pressed="${overnight}" title="Terminar turno el día siguiente" aria-label="Terminar turno el día siguiente"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h14M13 6l6 6-6 6"/><path d="M4 5v3M4 16v3"/></svg><span>Terminar turno el día siguiente</span></button><button type="button" class="location-period-remove" data-remove-location-period aria-label="Quitar periodo">×</button><span class="location-next-day-caption" data-next-day-caption ${overnight ? "" : "hidden"}>El turno termina el día siguiente</span></div>`;
}
function locationHoursMarkup(location) {
  const byDay = new Map();
  for (const item of location?.location_hours || []) {
    const day = Number(item.weekday), rows = byDay.get(day) || [];
    rows.push(item); byDay.set(day, rows);
  }
  return locationWeekdays.map(([weekday, label]) => {
    const items = (byDay.get(weekday) || []).sort((a, b) => Number(a.period_order || 1) - Number(b.period_order || 1));
    const periods = items.filter((item) => !item.closed);
    const priorDay = (weekday + 6) % 7;
    const inherited = (byDay.get(priorDay) || []).some((item) => !item.closed && item.ends_next_day);
    const modeBeforeInherited = periods.length ? "open" : items.some((item) => item.closed) ? "closed" : "unset";
    const mode = inherited ? "inherited" : modeBeforeInherited;
    const visible = mode === "open" || mode === "inherited";
    return `<article class="location-day-card" data-location-day="${weekday}" data-weekday="${weekday}" data-mode-before-inherited="${modeBeforeInherited}" data-day-label="${label}"><div class="location-day-head"><strong>${label}</strong><select name="hour_mode" aria-label="Estado del ${label}" data-weekday="${weekday}"><option value="unset" ${mode === "unset" ? "selected" : ""}>Sin definir</option><option value="open" ${mode === "open" ? "selected" : ""}>Abierto</option><option value="closed" ${mode === "closed" ? "selected" : ""}>Cerrado</option><option value="inherited" ${mode === "inherited" ? "selected" : ""} disabled>Abierto por horario anterior</option></select></div><div class="location-period-list" data-period-list ${visible ? "" : "hidden"}>${periods.map((item) => locationPeriodMarkup(label, item)).join("")}</div><button type="button" class="location-add-period" data-add-location-period ${visible ? "" : "hidden"}>＋ Agregar horario</button><p class="location-overnight-note" data-overnight-note ${inherited ? "" : "hidden"}>Este día cuenta con el horario que cruza desde el día anterior. Puedes configurar turnos propios debajo.</p></article>`;
  }).join("");
}
function locationWeekPreviewMarkup(form, locationId) {
  const days = locationWeekdays.map(([weekday, label]) => ({ weekday, label, periods: [] }));
  const byWeekday = new Map(days.map((day) => [day.weekday, day]));
  const minuteOf = (value) => /^\d{2}:\d{2}$/.test(value || "")
    ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5))
    : null;
  for (const card of form.querySelectorAll("[data-location-day]")) {
    if (!['open', 'inherited'].includes(card.querySelector('[name="hour_mode"]')?.value)) continue;
    const day = byWeekday.get(Number(card.dataset.weekday));
    if (!day) continue;
    for (const row of card.querySelectorAll("[data-location-period]")) {
      const start = minuteOf(row.querySelector('[name="opens_at"]')?.value);
      const close = minuteOf(row.querySelector('[name="closes_at"]')?.value);
      const overnight = row.querySelector("[data-toggle-next-day]")?.getAttribute("aria-pressed") === "true";
      if (start == null || close == null || start === close || (!overnight && start >= close)) continue;
      const end = close + (overnight ? 1440 : 0);
      const id = row.dataset.periodId;
      const assigned = (s.accounts || [])
        .filter((account) => account.is_active && account.location_id === locationId)
        .flatMap((account) => id
          ? (account.schedules || [])
            .filter((shift) => shift.location_hour_id === id)
            .map((shift) => ({ name: account.display_name, avatar_url: account.avatar_url || "", start: Number(shift.work_start_minute), end: Number(shift.work_start_minute) + Number(shift.work_minutes) }))
          : []);
      day.periods.push({ start, end, overnight, assigned, id });
    }
  }
  const periods = days.flatMap((day) => day.periods.map((period) => ({ ...period, weekday: day.weekday })));
  if (!periods.length) return '<div class="location-week-empty"><strong>Vista semanal</strong><span>Agrega horarios para ver la distribución de la sede y las personas asignadas.</span></div>';
  const first = Math.floor(Math.min(...periods.map((period) => period.start)) / 60) * 60;
  const last = Math.ceil(Math.max(...periods.map((period) => period.end)) / 60) * 60;
  const pixelsPerHour = 54;
  const height = Math.max(108, (last - first) / 60 * pixelsPerHour);
  const axis = [];
  for (let minute = first; minute <= last; minute += 60) {
    const hour = String(Math.floor(minute / 60) % 24).padStart(2, "0");
    axis.push('<span style="top:' + ((minute - first) / 60 * pixelsPerHour) + 'px">' + hour + ':00' + (minute >= 1440 ? ' +1' : '') + '</span>');
  }
  const columns = days.map((day) => {
    const bars = day.periods.map((period) => {
      const top = (period.start - first) / 60 * pixelsPerHour;
      const people = period.assigned.map((person) => person.avatar_url
        ? '<img class="location-week-avatar" src="' + esc(person.avatar_url) + '" alt="" title="' + esc(person.name) + '">'
        : '<span class="location-week-avatar-fallback" title="' + esc(person.name) + '">' + esc(String(person.name || "?").trim().slice(0, 1).toUpperCase()) + '</span>').join("");
      const avatarRows = Math.ceil(period.assigned.length / 3);
      const barHeight = Math.max(34, (period.end - period.start) / 60 * pixelsPerHour, avatarRows ? 25 + avatarRows * 24 : 0);
      const start = String(Math.floor(period.start / 60) % 24).padStart(2, "0") + ":" + String(period.start % 60).padStart(2, "0");
      const end = String(Math.floor(period.end / 60) % 24).padStart(2, "0") + ":" + String(period.end % 60).padStart(2, "0") + (period.overnight ? " +1" : "");
      return '<article class="location-week-event ' + (period.assigned.length ? "has-assignees" : "") + '" data-location-shift="' + esc(period.id || "") + '" data-location-id="' + esc(locationId || "") + '" role="button" tabindex="0" style="top:' + top + "px;height:" + barHeight + 'px" title="Doble clic para editar personal"><strong>' + start + "–" + end + '</strong><div class="location-week-avatars">' + people + "</div></article>";
    }).join("");
    const count = day.periods.length;
    return '<section class="location-week-day"><header><strong>' + esc(day.label.slice(0, 3)) + '</strong><small>' + (count ? count + (count === 1 ? " horario" : " horarios") : "—") + '</small></header><div class="location-week-timeline" style="height:' + height + 'px">' + bars + "</div></section>";
  }).join("");
  return '<div class="location-week-scroll bnwCssSCroll"><div class="location-week-grid" style="--location-timeline-height:' + height + 'px;--location-hour-height:' + pixelsPerHour + 'px"><div class="location-week-time"><strong>Hora</strong><div>' + axis.join("") + "</div></div>" + columns + "</div></div>";
}
function editLocationShiftStaffDialog(locationId, locationHourId) {
  const location = (s.locations || []).find((item) => item.id === locationId);
  const period = (location?.location_hours || []).find((item) => item.id === locationHourId && !item.closed);
  if (!location || !period) return;
  const weekday = accountWeekdayNames.get(Number(period.weekday)) || "Turno";
  const staff = (s.accounts || []).filter((account) =>
    account.is_active && account.location_id === locationId && account.role !== "admin"
  );
  const assigned = new Set(staff.filter((account) =>
    (account.schedules || []).some((shift) => shift.location_hour_id === locationHourId)
  ).map((account) => account.auth_user_id));
  const original = new Set(assigned);
  const d = document.createElement("dialog");
  d.className = "password-dialog location-staff-dialog";
  d.innerHTML = '<form method="dialog"><header class="location-staff-head"><div><strong>' + esc(weekday + " · Horario " + period.period_order) + '</strong><span>' + esc(String(period.opens_at).slice(0, 5) + "–" + String(period.closes_at).slice(0, 5) + (period.ends_next_day ? " (+1 día)" : "")) + '</span></div><button type="button" data-close-shift-staff aria-label="Cerrar">×</button></header><div class="location-staff-columns"><section><h3>Personal fuera de este turno</h3><div data-staff-out></div></section><section><h3>Personal en este turno</h3><div data-staff-in></div></section></div><p class="password-error" role="alert"></p><footer class="location-staff-actions"><button type="button" class="btn secondary" data-close-shift-staff>Cancelar</button><button type="button" class="btn primary" data-save-shift-staff disabled>Guardar cambios</button></footer></form>';
  document.body.appendChild(d);
  const renderStaff = () => {
    const out = d.querySelector("[data-staff-out]");
    const inside = d.querySelector("[data-staff-in]");
    const identity = (account) => (account.avatar_url
      ? '<img src="' + esc(account.avatar_url) + '" alt="">'
      : '<span class="location-staff-initial">' + esc((account.display_name || "?").slice(0, 1).toUpperCase()) + "</span>") +
      '<span class="location-staff-copy"><strong>' + esc(account.display_name) + '</strong><small>' + esc(account.role_name || "Empleado") + "</small></span>";
    out.innerHTML = staff.filter((account) => !assigned.has(account.auth_user_id)).map((account) =>
      '<article class="location-staff-person">' + identity(account) + '<button type="button" data-staff-add="' + esc(account.auth_user_id) + '" aria-label="Agregar al turno" title="Agregar al turno"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button></article>'
    ).join("") || '<p class="location-staff-empty">No hay personal fuera de este turno.</p>';
    inside.innerHTML = staff.filter((account) => assigned.has(account.auth_user_id)).map((account) =>
      '<article class="location-staff-person">' + identity(account) + '<button type="button" data-staff-edit="' + esc(account.auth_user_id) + '" aria-label="Editar horario de trabajo" title="Editar horario de trabajo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 5 5 5M4 20l4.3-.9L19 8.4a2.1 2.1 0 0 0-3-3L5.3 16.1 4 20Z"/></svg></button></article>'
    ).join("") || '<p class="location-staff-empty">No hay personal asignado a este turno.</p>';
    d.querySelector("[data-save-shift-staff]").disabled =
      assigned.size === original.size && [...assigned].every((id) => original.has(id));
  };
  d.querySelector(".location-staff-columns").addEventListener("click", (event) => {
    const add = event.target.closest("[data-staff-add]");
    const edit = event.target.closest("[data-staff-edit]");
    if (edit) {
      const account = staff.find((item) => item.auth_user_id === edit.dataset.staffEdit);
      const shift = account?.schedules?.find((item) => item.location_hour_id === locationHourId);
      if (account && shift) editAccountShiftWindowDialog(account, shift, period, async (updated) => {
        d.close();
        await loadAccounts();
        editLocationShiftStaffDialog(locationId, locationHourId);
      });
      return;
    }
    const button = add;
    if (!button) return;
    assigned.add(button.dataset.staffAdd);
    d.querySelector(".password-error").textContent = "";
    renderStaff();
  });
  d.querySelectorAll("[data-close-shift-staff]").forEach((button) => button.addEventListener("click", () => d.close()));
  d.querySelector("[data-save-shift-staff]").addEventListener("click", async (event) => {
    const save = event.currentTarget, errorNode = d.querySelector(".password-error");
    save.disabled = true;
    save.textContent = "Guardando…";
    let completed = 0;
    for (const account of staff.filter((item) => assigned.has(item.auth_user_id) !== original.has(item.auth_user_id))) {
      const shifts = (account.schedules || []).map((shift) => ({
        location_hour_id: shift.location_hour_id,
        work_start_minute: Number(shift.work_start_minute),
        work_minutes: Number(shift.work_minutes),
      })).filter((shift) => shift.location_hour_id !== locationHourId);
      if (assigned.has(account.auth_user_id)) {
        const open = Number(String(period.opens_at).slice(0, 2)) * 60 + Number(String(period.opens_at).slice(3, 5));
        shifts.push({ location_hour_id: locationHourId, work_start_minute: open, work_minutes: locationShiftMinutes(period) });
      }
      try {
        await staffAdminRequest({
          action: "update",
          auth_user_id: account.auth_user_id,
          display_name: account.display_name,
          role_ids: account.role_ids,
          location_id: locationId,
          shift_assignments: shifts,
          hourly_rate: s.restaurantSettings?.employee_fee_calculation_enabled ? account.hourly_rate : undefined,
        });
        completed++;
      } catch (error) {
        if (completed) {
          await loadAccounts();
          d.close();
          toast("Se guardaron " + completed + " cambios; el siguiente no se pudo guardar.");
        } else {
          errorNode.textContent = error.message || "No se pudo guardar el personal del turno.";
          save.disabled = false;
          save.textContent = "Guardar cambios";
        }
        return;
      }
    }
    d.close();
    await loadAccounts();
    toast("Personal del turno actualizado.");
  });
  renderStaff();
  d.addEventListener("close", () => d.remove());
  d.showModal();
}
function editAccountShiftWindowDialog(account, shift, period, onSaved = () => { }) {
  const open = Number(String(period.opens_at).slice(0, 2)) * 60 + Number(String(period.opens_at).slice(3, 5));
  const close = open + locationShiftMinutes(period);
  const startDefault = Number(shift.work_start_minute);
  const endDefault = startDefault + Number(shift.work_minutes);
  const d = document.createElement("dialog");
  d.className = "password-dialog location-staff-window-dialog account-shift-editor bnwCssSCroll";
  d.innerHTML = `<form method="dialog"><header class="location-staff-head"><div><strong>${esc(account.display_name)} · ${esc(account.role_name || "Empleado")}</strong><span>Horario del local: ${accountClockValue(open)}–${accountClockValue(close)}${close >= 1440 ? " · día siguiente" : ""}</span></div><button type="button" data-close-window aria-label="Cerrar">×</button></header><div class="account-shift-editor-fields"><label>Entrada relativa${bnwHourMarkup('data-editor-start', startDefault)}<button type="button" data-align-start>Igualar entrada del turno</button></label><label>Salida relativa${bnwHourMarkup('data-editor-end', endDefault)}<button type="button" data-align-end>Igualar salida del turno</button></label><label class="account-duration-control">Tiempo a trabajar<div><button type="button" data-duration-minus aria-label="Restar 10 minutos">−</button><output data-duration></output><button type="button" data-duration-plus aria-label="Sumar 10 minutos">+</button></div></label></div><p class="password-error" role="alert"></p><footer class="location-staff-actions"><button type="button" class="btn secondary" data-remove-shift>Quitar de este turno</button><span></span><button type="button" class="btn secondary" data-close-window>Cancelar</button><button type="button" class="btn primary" data-save-window>Guardar</button></footer></form>`;
  document.body.appendChild(d);
  const f = d.querySelector("form");
  const startInput = f.querySelector("[data-editor-start]"), endInput = f.querySelector("[data-editor-end]"), durationOutput = f.querySelector("[data-duration]");
  const saveWindowButton = f.querySelector("[data-save-window]");
  const startMinute = () => Number(startInput.dataset.absoluteMinute), endMinute = () => Number(endInput.dataset.absoluteMinute);
  const update = () => {
    configureBnwHour(endInput, startMinute() + 10, close, endMinute(), update);
    const duration = endMinute() - startMinute();
    durationOutput.textContent = `${Math.floor(duration / 60)} H ${duration % 60} mins`;
    f.querySelector("[data-duration-minus]").disabled = endMinute() - 10 < startMinute() + 10;
    f.querySelector("[data-duration-plus]").disabled = endMinute() + 10 > close;
    saveWindowButton.disabled = startMinute() === startDefault && endMinute() === endDefault;
  };
  configureBnwHour(startInput, open, close - 10, Math.max(open, Math.min(close - 10, startDefault)), update);
  configureBnwHour(endInput, startMinute() + 10, close, Math.max(startMinute() + 10, Math.min(close, endDefault)), update);
  f.querySelector("[data-align-start]").onclick = () => configureBnwHour(startInput, open, close - 10, open, update);
  f.querySelector("[data-align-end]").onclick = () => configureBnwHour(endInput, startMinute() + 10, close, close, update);
  f.querySelector("[data-duration-minus]").onclick = () => configureBnwHour(endInput, startMinute() + 10, close, endMinute() - 10, update);
  f.querySelector("[data-duration-plus]").onclick = () => configureBnwHour(endInput, startMinute() + 10, close, endMinute() + 10, update);
  d.addEventListener("click", event => { if (!event.target.closest("[data-bnw-hour]")) d.querySelectorAll(".bnw-hour-menu:not([hidden])").forEach(menu => { menu.hidden = true; menu.closest("[data-bnw-hour]").querySelector(".bnw-hour-trigger").setAttribute("aria-expanded", "false"); }); });
  update();
  const closeDialog = () => d.close();
  d.querySelectorAll("[data-close-window]").forEach((button) => button.addEventListener("click", closeDialog));
  d.querySelector("[data-copy-period-start]").addEventListener("click", () => {
    f.querySelector('[name="work_start"]').value = String(period.opens_at).slice(0, 5);
  });
  d.querySelector("[data-copy-period-end]").addEventListener("click", () => {
    f.querySelector('[name="work_end"]').value = String(period.closes_at).slice(0, 5);
  });
  const saveAssignment = async (remove) => {
    if (!remove && startMinute() === startDefault && endMinute() === endDefault) return;
    const errorNode = f.querySelector(".password-error");
    const assignments = (account.schedules || []).map((item) => ({
      location_hour_id: item.location_hour_id,
      work_start_minute: Number(item.work_start_minute),
      work_minutes: Number(item.work_minutes),
    }));
    const index = assignments.findIndex((item) => item.location_hour_id === shift.location_hour_id);
    if (index < 0) return;
    if (remove) {
      if (assignments.length <= 1) {
        errorNode.textContent = "Cada persona debe conservar al menos un horario asignado.";
        return;
      }
      assignments.splice(index, 1);
    } else {
      const start = startMinute();
      const end = endMinute();
      if (start === null || start < open || start >= close || end === null || end <= start || end > close) {
        errorNode.textContent = "La jornada debe quedar dentro del horario de la sede y tener una salida posterior a la entrada.";
        return;
      }
      assignments[index] = { location_hour_id: shift.location_hour_id, work_start_minute: start, work_minutes: end - start };
      if (assignments.reduce((sum, item) => sum + item.work_minutes, 0) > 96 * 60) {
        errorNode.textContent = "La suma semanal no puede superar 96 horas.";
        return;
      }
    }
    const buttons = f.querySelectorAll("button");
    buttons.forEach((button) => button.disabled = true);
    try {
      await staffAdminRequest({
        action: "update",
        auth_user_id: account.auth_user_id,
        display_name: account.display_name,
        role_ids: account.role_ids,
        location_id: account.location_id,
        shift_assignments: assignments,
        hourly_rate: s.restaurantSettings?.employee_fee_calculation_enabled ? account.hourly_rate : undefined,
      });
      d.close();
      await onSaved({ removed: remove });
    } catch (error) {
      errorNode.textContent = error.message || "No se pudo guardar el horario.";
      buttons.forEach((button) => button.disabled = false);
    }
  };
  d.querySelector("[data-save-window]").addEventListener("click", () => saveAssignment(false));
  d.querySelector("[data-remove-shift]").addEventListener("click", () => saveAssignment(true));
  d.addEventListener("close", () => d.remove());
  d.showModal();
}
function collectLocationHours(form) {
  const result = [], days = new Map(), errors = [];
  for (const day of form.querySelectorAll("[data-location-day]")) {
    const weekday = Number(day.dataset.weekday), mode = day.querySelector('[name="hour_mode"]').value;
    if (mode === "unset") continue;
    if (mode === "closed") { result.push({ id: null, weekday, period_order: 1, opens_at: null, closes_at: null, closed: true, ends_next_day: false }); days.set(weekday, []); continue; }
    if (mode === "inherited" && !day.querySelectorAll("[data-location-period]").length) {
      if (day.dataset.modeBeforeInherited === "closed") result.push({ id: null, weekday, period_order: 1, opens_at: null, closes_at: null, closed: true, ends_next_day: false });
      days.set(weekday, []); continue;
    }
    if (!['open', 'inherited'].includes(mode)) continue;
    const periods = [...day.querySelectorAll("[data-location-period]")].map((row) => {
      const start = row.querySelector('[name="opens_at"]').value, end = row.querySelector('[name="closes_at"]').value;
      const endsNextDay = row.querySelector("[data-toggle-next-day]").getAttribute("aria-pressed") === "true";
      return {
        id: row.dataset.periodId || null, weekday, period_order: 0, opens_at: start, closes_at: end, closed: false, ends_next_day: endsNextDay,
        startMinute: start ? Number(start.slice(0, 2)) * 60 + Number(start.slice(3, 5)) : null,
        endMinute: end ? Number(end.slice(0, 2)) * 60 + Number(end.slice(3, 5)) : null
      };
    });
    if (!periods.length) errors.push(`${locationWeekdays.find(([value]) => value === weekday)?.[1]}: agrega al menos un horario.`);
    if (periods.some((period) => !period.opens_at || !period.closes_at)) errors.push(`${locationWeekdays.find(([value]) => value === weekday)?.[1]}: cada horario necesita entrada y salida.`);
    for (const period of periods) {
      if (period.startMinute == null || period.endMinute == null) continue;
      const duration = period.ends_next_day ? 1440 - period.startMinute + period.endMinute : period.endMinute - period.startMinute;
      if (duration < 20) errors.push(`${locationWeekdays.find(([value]) => value === weekday)?.[1]}: cada turno debe durar al menos 20 minutos.`);
      if (period.startMinute % 10 || (period.endMinute % 10 && period.endMinute !== 1439)) errors.push(`${locationWeekdays.find(([value]) => value === weekday)?.[1]}: las horas deben avanzar en intervalos de 10 minutos, salvo el cierre límite de las 23:59.`);
      if (period.startMinute === period.endMinute) errors.push(`${locationWeekdays.find(([value]) => value === weekday)?.[1]}: entrada y salida no pueden ser iguales.`);
      else if (!period.ends_next_day && period.startMinute >= period.endMinute) errors.push(`${locationWeekdays.find(([value]) => value === weekday)?.[1]}: la salida debe ser posterior a la entrada o marcar “termina al día siguiente”.`);
    }
    const sorted = [...periods].sort((a, b) => (a.startMinute ?? Infinity) - (b.startMinute ?? Infinity));
    let priorEnd = -1;
    sorted.forEach((period, index) => {
      if (period.startMinute == null || period.endMinute == null) return;
      if (period.startMinute < priorEnd) errors.push(`${locationWeekdays.find(([value]) => value === weekday)?.[1]}: los horarios se cruzan.`);
      if (index < sorted.length - 1 && sorted.slice(index + 1).some((next) => next.startMinute != null && period.ends_next_day && next.startMinute >= period.startMinute)) errors.push(`${locationWeekdays.find(([value]) => value === weekday)?.[1]}: no puede haber otro horario después de uno que termina al día siguiente.`);
      priorEnd = period.ends_next_day ? 1440 : period.endMinute;
    });
    if (periods.filter((period) => period.ends_next_day).length > 1) errors.push(`${locationWeekdays.find(([value]) => value === weekday)?.[1]}: solo puede haber un horario que termine al día siguiente.`);
    periods.forEach((period, index) => { period.period_order = index + 1; delete period.startMinute; delete period.endMinute; result.push(period); });
    days.set(weekday, periods);
  }
  for (const [weekday, periods] of days) {
    const overnight = periods.filter((period) => period.ends_next_day);
    const nextDay = (weekday + 1) % 7, nextPeriods = days.get(nextDay) || [];
    if (overnight.length && nextPeriods.length) {
      const firstStart = Math.min(...nextPeriods.map((period) => Number(period.opens_at.slice(0, 2)) * 60 + Number(period.opens_at.slice(3, 5))));
      const overnightEnd = Number(overnight[0].closes_at.slice(0, 2)) * 60 + Number(overnight[0].closes_at.slice(3, 5));
      const gap = firstStart - overnightEnd;
      if (gap < 20 || gap > 60) errors.push(`${locationWeekdays.find(([value]) => value === weekday)?.[1]}: la salida nocturna debe quedar entre 20 y 60 minutos antes del primer turno del día siguiente.`);
    }
  }
  return { hours: result, error: errors[0] || "" };
}

function locationOpenDayMissingPeriod(form) {
  for (const day of form.querySelectorAll("[data-location-day]")) {
    if (day.querySelector('[name="hour_mode"]')?.value !== "open") continue;
    if (day.querySelector("[data-location-period]")) continue;
    return day.dataset.dayLabel || "El día seleccionado";
  }
  return "";
}

function locationDayRows(day) {
  if (!['open', 'inherited'].includes(day?.querySelector('[name="hour_mode"]')?.value)) return [];
  return [...(day?.querySelectorAll("[data-location-period]") || [])].map((row) => {
    const start = locationMinuteOfDay(row.querySelector('[name="opens_at"]')?.value);
    const close = locationMinuteOfDay(row.querySelector('[name="closes_at"]')?.value);
    const overnight = row.querySelector("[data-toggle-next-day]")?.getAttribute("aria-pressed") === "true";
    return { row, start, close, overnight, end: close == null ? null : close + (overnight ? 1440 : 0) };
  }).filter((item) => item.start != null && item.close != null).sort((a, b) => a.start - b.start);
}
function locationDayShiftCount(form, weekday) {
  const day = form.querySelector(`[data-location-day="${weekday}"]`), prior = form.querySelector(`[data-location-day="${(weekday + 6) % 7}"]`);
  const own = day?.querySelectorAll("[data-location-period]").length || 0;
  const carry = locationDayRows(prior).some((item) => item.overnight) ? 1 : 0;
  return own + carry;
}
function findLocationPeriodSlot(day) {
  const rows = locationDayRows(day), overnight = rows.find((item) => item.overnight);
  const boundary = overnight ? overnight.start : 1430;
  let cursor = boundary;
  const blockers = rows.filter((item) => !item.overnight && item.start < boundary).sort((a, b) => b.end - a.end);
  for (const item of blockers) {
    if (item.end <= cursor && cursor - item.end >= 20) return { start: cursor - 20, end: cursor };
    cursor = Math.min(cursor, item.start);
  }
  return cursor >= 20 ? { start: cursor - 20, end: cursor } : null;
}
function refreshLocationBnwHours(form) {
  const days = [...form.querySelectorAll("[data-location-day]")];
  for (const day of days) {
    const mode = day.querySelector('[name="hour_mode"]')?.value;
    if (!['open', 'inherited'].includes(mode)) continue;
    const weekday = Number(day.dataset.weekday), previous = form.querySelector(`[data-location-day="${(weekday + 6) % 7}"]`);
    const incoming = locationDayRows(previous).find((item) => item.overnight);
    const rows = locationDayRows(day), anchor = rows.find((item) => item.overnight);
    const normal = rows.filter((item) => !item.overnight);
    const firstNextDay = locationDayRows(form.querySelector(`[data-location-day="${(weekday + 1) % 7}"]`))[0];
    let previousEnd = incoming ? incoming.close + 20 : 0;
    for (let index = 0; index < normal.length; index += 1) {
      const item = normal[index], next = normal[index + 1];
      const nextBoundary = Math.min(next?.start ?? 1430, anchor?.start ?? 1430);
      let startMax = Math.min(nextBoundary - 20, 1410);
      let startMin = previousEnd;
      if (index === 0 && incoming) startMax = Math.min(startMax, incoming.close + 60);
      const startRoot = item.row.querySelector('[data-location-bnw-hour][data-time-name="opens_at"]');
      const currentStart = Number(startRoot.dataset.absoluteMinute ?? item.start);
      setLocationBnwHourWindow(startRoot, startMin, startMax, currentStart, false);
      const start = Number(startRoot.dataset.absoluteMinute ?? item.start);
      let endMax = nextBoundary;
      if (!next && !anchor) endMax = 1439;
      const endRoot = item.row.querySelector('[data-location-bnw-hour][data-time-name="closes_at"]');
      setLocationBnwHourWindow(endRoot, start + 20, endMax, item.end, false);
      previousEnd = Number(endRoot.dataset.absoluteMinute ?? item.end);
    }
    if (anchor) {
      const startRoot = anchor.row.querySelector('[data-location-bnw-hour][data-time-name="opens_at"]');
      setLocationBnwHourWindow(startRoot, previousEnd, 1430, Number(startRoot.dataset.absoluteMinute ?? anchor.start), false);
      const start = Number(startRoot.dataset.absoluteMinute ?? anchor.start);
      const endRoot = anchor.row.querySelector('[data-location-bnw-hour][data-time-name="closes_at"]');
      let endMin = Math.max(start + 20, 1441), endMax = start + 1439;
      if (firstNextDay) {
        const firstStart = firstNextDay.start;
        endMin = Math.max(endMin, 1440 + firstStart - 60);
        endMax = Math.min(endMax, 1440 + firstStart - 20);
      }
      const sameDayEndOptions = [];
      for (let value = Math.ceil((start + 20) / 10) * 10; value <= 1430; value += 10) sameDayEndOptions.push(value);
      if (start + 20 <= 1439) sameDayEndOptions.push(1439);
      setLocationBnwHourWindow(endRoot, endMin, endMax, anchor.end, true, sameDayEndOptions);
    }
    const add = day.querySelector("[data-add-location-period]");
    if (add) {
      const full = locationDayShiftCount(form, weekday) >= 6;
      add.disabled = full;
      add.title = full ? "Esta fecha ya tiene seis turnos, contando el que viene del día anterior." : "Agregar horario";
    }
  }
}

// Crea o edita los datos y el horario semanal de una sede.
function editLocationDialog(location = null) {
  const d = document.createElement("dialog");
  d.className = "password-dialog account-dialog location-editor-dialog";
  d.innerHTML = `<form method="dialog" novalidate><div class="panel-title">${location ? "Editar sede" : "Crear sede"}</div><label class="dialog-label">Nombre de la sede<input name="name" maxlength="80" required placeholder="Ej. Centro" value="${esc(location?.name || "")}"></label><label class="dialog-label">Dirección (opcional)<input name="address" maxlength="250" value="${esc(location?.address || "")}" placeholder="Calle, distrito"></label><fieldset class="dialog-label location-hours-field"><legend>Horario semanal</legend><p class="meta">Agrega los periodos en los que atiende cada día. Un horario puede terminar al día siguiente.</p><div class="location-hours-list">${locationHoursMarkup(location)}</div></fieldset><p class="password-error" role="alert"></p><div class="dialog-actions"><button class="btn secondary" value="cancel" formnovalidate>Cancelar</button><button class="btn primary" id="save-location" value="save">${location ? "Guardar cambios" : "Crear sede"}</button></div></form>`;
  document.body.appendChild(d);
  const f = d.querySelector("form");
  f.querySelector(".password-error")?.setAttribute("data-location-validation", "");
  const title = f.querySelector(".panel-title");
  const header = document.createElement("header");
  header.className = "location-editor-header";
  header.innerHTML = '<strong>' + esc(title.textContent) + '</strong><div class="location-editor-actions"><button type="submit" id="save-location" class="location-editor-icon-save" aria-label="Guardar cambios" title="Guardar cambios" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3h13l4 4v14H3V3h1Z"/><path d="M7 3v6h10V3M7 21v-8h10v8"/></svg></button><button type="button" class="location-editor-icon-close" data-close-location aria-label="Cerrar" title="Cerrar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></div>';
  title.replaceWith(header);
  f.querySelector(".dialog-actions")?.remove();
  d.classList.add("bnwCssSCroll");
  d.querySelector(".location-hours-field > .meta")?.remove();
  const nameField = f.querySelector('[name="name"]').closest("label");
  const addressField = f.querySelector('[name="address"]').closest("label");
  const identityRow = document.createElement("div");
  identityRow.className = "location-identity-row";
  nameField.before(identityRow);
  identityRow.append(nameField, addressField);
  const hoursList = d.querySelector(".location-hours-list");
  hoursList.classList.add("bnwCssSCroll");
  const hoursLayout = document.createElement("div");
  hoursLayout.className = "location-hours-layout";
  const weekPanel = document.createElement("aside");
  weekPanel.className = "location-week-panel";
  weekPanel.innerHTML = '<div class="location-week-heading"><strong>Horarios y equipo</strong><span>Vista semanal · Doble clic en un horario para editar</span></div><div data-location-week-preview></div>';
  const hoursScrollShell = document.createElement("div");
  hoursScrollShell.className = "location-hours-scroll-shell";
  const hoursScrollIndicator = document.createElement("div");
  hoursScrollIndicator.className = "location-hours-scroll-indicator";
  hoursScrollIndicator.setAttribute("aria-hidden", "true");
  hoursScrollIndicator.innerHTML = "<i></i>";
  hoursList.before(hoursLayout);
  hoursLayout.append(hoursScrollShell, weekPanel);
  hoursScrollShell.append(hoursList, hoursScrollIndicator);
  const scrollThumb = hoursScrollIndicator.querySelector("i");
  let scrollDrag = null;
  const updateHoursScrollIndicator = () => {
    const maxScroll = hoursList.scrollHeight - hoursList.clientHeight;
    hoursScrollIndicator.hidden = maxScroll <= 1;
    if (maxScroll <= 1) return;
    const trackHeight = hoursScrollIndicator.clientHeight,
      thumbHeight = Math.min(trackHeight, Math.max(30, trackHeight * hoursList.clientHeight / hoursList.scrollHeight)),
      maxThumbTravel = Math.max(0, trackHeight - thumbHeight),
      thumbTop = maxScroll ? (hoursList.scrollTop / maxScroll) * maxThumbTravel : 0;
    scrollThumb.style.height = `${thumbHeight}px`;
    scrollThumb.style.transform = `translateY(${thumbTop}px)`;
  };
  hoursList.addEventListener("scroll", updateHoursScrollIndicator, { passive: true });
  const hoursResizeObserver = typeof ResizeObserver === "function"
    ? new ResizeObserver(updateHoursScrollIndicator)
    : null;
  hoursResizeObserver?.observe(hoursList);
  window.addEventListener("resize", updateHoursScrollIndicator, { passive: true });
  let hoursObserverFrame = 0;
  const hoursMutationObserver = new MutationObserver(() => {
    cancelAnimationFrame(hoursObserverFrame);
    hoursObserverFrame = requestAnimationFrame(() => {
      if (d.open) updateHoursScrollIndicator();
    });
  });
  hoursMutationObserver.observe(hoursList, { childList: true, subtree: true, attributes: true });
  const setHoursScrollFromPointer = (event) => {
    if (!scrollDrag) return;
    const rect = hoursScrollIndicator.getBoundingClientRect(),
      thumbHeight = scrollThumb.offsetHeight,
      travel = Math.max(1, rect.height - thumbHeight),
      nextTop = Math.max(0, Math.min(travel, event.clientY - rect.top - scrollDrag.offset));
    hoursList.scrollTop = (nextTop / travel) * (hoursList.scrollHeight - hoursList.clientHeight);
    event.preventDefault();
  };
  scrollThumb.addEventListener("pointerdown", (event) => {
    scrollDrag = { offset: event.clientY - scrollThumb.getBoundingClientRect().top };
    scrollThumb.setPointerCapture?.(event.pointerId);
    hoursScrollIndicator.classList.add("is-dragging");
  });
  scrollThumb.addEventListener("pointermove", setHoursScrollFromPointer);
  const stopHoursScrollDrag = () => {
    scrollDrag = null;
    hoursScrollIndicator.classList.remove("is-dragging");
  };
  scrollThumb.addEventListener("pointerup", stopHoursScrollDrag);
  scrollThumb.addEventListener("pointercancel", stopHoursScrollDrag);
  hoursScrollIndicator.addEventListener("pointerdown", (event) => {
    if (event.target === scrollThumb) return;
    const rect = hoursScrollIndicator.getBoundingClientRect(),
      ratio = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    hoursList.scrollTop = ratio * (hoursList.scrollHeight - hoursList.clientHeight);
  });
  requestAnimationFrame(updateHoursScrollIndicator);
  const updateWeekPreview = () => {
    const preview = f.querySelector("[data-location-week-preview]");
    if (preview) preview.innerHTML = locationWeekPreviewMarkup(f, location?.id || null);
  };
  const snapshot = () => JSON.stringify({
    name: f.querySelector('[name="name"]').value.trim(),
    address: f.querySelector('[name="address"]').value.trim(),
    days: [...f.querySelectorAll("[data-location-day]")].map((day) => ({
      weekday: day.dataset.weekday,
      mode: day.querySelector('[name="hour_mode"]').value,
      periods: [...day.querySelectorAll("[data-location-period]")].map((row) => ({
        id: row.dataset.periodId || "",
        opens: row.querySelector('[name="opens_at"]').value,
        closes: row.querySelector('[name="closes_at"]').value,
        overnight: row.querySelector("[data-toggle-next-day]").getAttribute("aria-pressed") === "true",
      })),
    })),
  });
  let savedSnapshot = null;
  const saveButton = f.querySelector("#save-location");
  const validationMessage = f.querySelector("[data-location-validation]");
  const refreshDirtyState = () => {
    const dirty = snapshot() !== savedSnapshot;
    const emptyOpenDay = locationOpenDayMissingPeriod(f);
    saveButton.disabled = !dirty || saveButton.dataset.saving === "true" || Boolean(emptyOpenDay);
    saveButton.title = emptyOpenDay
      ? `${emptyOpenDay}: agrega al menos un horario para poder guardar.`
      : "Guardar cambios";
    if (validationMessage) validationMessage.textContent = emptyOpenDay
      ? `${emptyOpenDay}: agrega al menos un horario para poder guardar.`
      : "";
    saveButton.classList.toggle("is-dirty", dirty);
  };
  const requestClose = async () => {
    if (snapshot() !== savedSnapshot && !(await confirmInApp(
      "Cambios sin guardar",
      "Hay cambios por guardar en esta sede. Si cierras ahora, se perderán.",
      "Descartar cambios",
    ))) return;
    d.close();
  };
  f.querySelector("[data-close-location]").addEventListener("click", requestClose);
  d.addEventListener("cancel", (event) => {
    event.preventDefault();
    requestClose();
  });
  const syncDay = (day) => {
    const select = day.querySelector('[name="hour_mode"]');
    let mode = select.value;
    const previousDay = (Number(day.dataset.weekday) + 6) % 7;
    const previousCard = f.querySelector(`[data-location-day="${previousDay}"]`);
    const previousOvernight = ['open', 'inherited'].includes(previousCard?.querySelector('[name="hour_mode"]')?.value) &&
      [...(previousCard?.querySelectorAll("[data-location-period]") || [])].some((row) => row.querySelector("[data-toggle-next-day]").getAttribute("aria-pressed") === "true");
    const inheritedOption = select.querySelector('option[value="inherited"]');
    inheritedOption.disabled = true;
    if (previousOvernight && mode !== "inherited") {
      day.dataset.modeBeforeInherited = mode;
      mode = "inherited";
      select.value = mode;
    } else if (!previousOvernight && mode === "inherited") {
      mode = day.querySelectorAll("[data-location-period]").length ? "open" : (day.dataset.modeBeforeInherited || "unset");
      select.value = mode;
      delete day.dataset.modeBeforeInherited;
    }
    const visible = mode === "open" || mode === "inherited";
    day.querySelector("[data-period-list]").hidden = !visible;
    day.querySelector("[data-add-location-period]").hidden = !visible;
    const inherited = previousOvernight;
    day.querySelectorAll("[data-location-period]").forEach((period) => {
      const start = period.querySelector('[name="opens_at"]'), end = period.querySelector('[name="closes_at"]');
      start.disabled = !visible; start.required = visible;
      end.disabled = !visible; end.required = visible;
    });
    const note = day.querySelector("[data-overnight-note]");
    note.hidden = !inherited;
    note.textContent = inherited
      ? day.querySelectorAll("[data-location-period]").length
        ? "El turno anterior también cubre este día. Sus turnos propios deben comenzar entre 20 y 60 minutos después de la salida nocturna."
        : "El turno anterior cruza a este día. Puedes agregar aquí otros turnos; se ubicarán después de su salida."
      : "";
  };
  const bindPeriod = (day, row) => {
    row.querySelector("[data-toggle-next-day]").addEventListener("click", (event) => {
      const button = event.currentTarget, active = button.getAttribute("aria-pressed") !== "true";
      button.setAttribute("aria-pressed", String(active)); button.classList.toggle("is-active", active);
      button.title = "Terminar turno el día siguiente"; button.setAttribute("aria-label", button.title);
      row.querySelector("[data-next-day-caption]").hidden = !active;
      const endRoot = row.querySelector('[data-location-bnw-hour][data-time-name="closes_at"]');
      if (active) {
        const start = Number(row.querySelector('[data-location-bnw-hour][data-time-name="opens_at"]')?.dataset.absoluteMinute ?? 0);
        const firstNextDayMinute = Math.ceil(Math.max(start + 20, 1441) / 10) * 10;
        endRoot.dataset.absoluteMinute = String(firstNextDayMinute);
        endRoot.querySelector("[data-location-time]").value = locationClock(firstNextDayMinute);
      } else {
        endRoot.dataset.absoluteMinute = "1439";
        endRoot.querySelector("[data-location-time]").value = "23:59";
      }
      const nextDay = f.querySelector(`[data-location-day="${(Number(day.dataset.weekday) + 1) % 7}"]`);
      syncDay(day); syncDay(nextDay); refreshLocationBnwHours(f); updateWeekPreview(); refreshDirtyState();
      if (active && Number(endRoot.dataset.absoluteMinute) < 1440) {
        button.setAttribute("aria-pressed", "false"); button.classList.remove("is-active");
        row.querySelector("[data-next-day-caption]").hidden = true;
        syncDay(day); syncDay(nextDay);
        refreshLocationBnwHours(f); updateWeekPreview(); refreshDirtyState();
      }
    });
    row.querySelector("[data-remove-location-period]").addEventListener("click", () => {
      const list = day.querySelector("[data-period-list]"); row.remove();
      if (!list.children.length && day.querySelector('[name="hour_mode"]').value === "open") day.querySelector('[name="hour_mode"]').value = "unset";
      const nextDay = f.querySelector(`[data-location-day="${(Number(day.dataset.weekday) + 1) % 7}"]`);
      syncDay(day); syncDay(nextDay); refreshLocationBnwHours(f); updateWeekPreview(); refreshDirtyState();
    });
    row.querySelectorAll("input").forEach((input) => input.addEventListener("input", () => {
      syncDay(f.querySelector(`[data-location-day="${(Number(day.dataset.weekday) + 1) % 7}"]`));
    }));
    row.querySelectorAll("[data-location-hour],[data-location-minute]").forEach((select) => select.addEventListener("change", () => {
      const root = select.closest("[data-location-bnw-hour]"), period = root.closest("[data-location-period]"),
        isEnd = root.dataset.timeName === "closes_at", overnight = period.querySelector("[data-toggle-next-day]").getAttribute("aria-pressed") === "true";
      const absolute = Number(root.querySelector("[data-location-hour]").value) * 60 +
        (select.matches("[data-location-hour]") ? 0 : Number(root.querySelector("[data-location-minute]").value));
      root.dataset.absoluteMinute = String(absolute);
      root.querySelector("[data-location-time]").value = locationClock(absolute);
      if (isEnd && overnight && absolute < 1440) {
        const toggle = period.querySelector("[data-toggle-next-day]");
        toggle.setAttribute("aria-pressed", "false"); toggle.classList.remove("is-active");
        toggle.title = "Terminar turno el día siguiente"; toggle.setAttribute("aria-label", toggle.title);
        period.querySelector("[data-next-day-caption]").hidden = true;
      }
      const badge = root.querySelector("[data-location-hour-next-day]");
      const crossing = isEnd && period.querySelector("[data-toggle-next-day]").getAttribute("aria-pressed") === "true";
      badge.hidden = !crossing || absolute < 1440;
      refreshLocationBnwHours(f);
      updateWeekPreview();
      refreshDirtyState();
    }));
  };
  f.querySelectorAll("[data-location-day]").forEach((day) => {
    day.querySelector('[name="hour_mode"]').addEventListener("change", () => {
      syncDay(day);
      syncDay(f.querySelector(`[data-location-day="${(Number(day.dataset.weekday) + 1) % 7}"]`));
      refreshLocationBnwHours(f); updateWeekPreview(); refreshDirtyState();
    });
    day.querySelector("[data-add-location-period]").addEventListener("click", () => {
      if (locationDayShiftCount(f, Number(day.dataset.weekday)) >= 6) { toast("Cada día puede tener hasta seis turnos, contando el que cruza desde el día anterior."); return; }
      const slot = findLocationPeriodSlot(day);
      if (!slot) { toast("No hay un espacio de al menos 20 minutos para agregar otro turno."); return; }
      const element = document.createElement("div"); element.innerHTML = locationPeriodMarkup(day.dataset.dayLabel, { opens_at: locationClock(slot.start), closes_at: locationClock(slot.end) });
      const period = element.firstElementChild, list = day.querySelector("[data-period-list]");
      const after = [...list.querySelectorAll("[data-location-period]")].find((item) => (locationMinuteOfDay(item.querySelector('[name="opens_at"]')?.value) ?? Infinity) > slot.start);
      list.insertBefore(period, after || null); bindPeriod(day, period); syncDay(day); refreshLocationBnwHours(f); updateWeekPreview(); refreshDirtyState();
    });
    day.querySelectorAll("[data-location-period]").forEach((period) => bindPeriod(day, period));
    syncDay(day);
  });
  hoursList.addEventListener("change", (event) => {
    if (!event.target.matches("[data-location-hour],[data-location-minute]")) return;
    refreshLocationBnwHours(f);
  });
  let scheduleObserverFrame = 0;
  const locationScheduleObserver = new MutationObserver(() => {
    if (!d.open) return;
    refreshLocationBnwHours(f);
    cancelAnimationFrame(scheduleObserverFrame);
    scheduleObserverFrame = requestAnimationFrame(() => {
      if (!d.open) return;
      updateWeekPreview(); refreshDirtyState(); updateHoursScrollIndicator();
    });
  });
  locationScheduleObserver.observe(hoursList, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-pressed", "hidden"] });
  refreshLocationBnwHours(f);
  // Establish the baseline only after the initial weekday/overnight rules and
  // hour controls have normalized the form. Opening an unchanged location
  // must never look like an edit.
  savedSnapshot = snapshot();
  f.addEventListener("input", updateWeekPreview);
  f.addEventListener("change", updateWeekPreview);
  f.addEventListener("input", refreshDirtyState);
  f.addEventListener("change", refreshDirtyState);
  f.addEventListener("click", (event) => {
    if (event.target.closest("[data-toggle-next-day],[data-remove-location-period],[data-add-location-period]"))
      requestAnimationFrame(updateWeekPreview);
    if (event.target.closest("[data-toggle-next-day],[data-remove-location-period],[data-add-location-period]"))
      requestAnimationFrame(refreshDirtyState);
  });
  weekPanel.addEventListener("dblclick", (event) => {
    const shift = event.target.closest("[data-location-shift]");
    if (shift?.dataset.locationShift && snapshot() !== savedSnapshot) {
      toast("Guarda primero los cambios del horario de la sede.");
      return;
    }
    if (shift?.dataset.locationShift)
      editLocationShiftStaffDialog(shift.dataset.locationId, shift.dataset.locationShift);
  });
  weekPanel.addEventListener("keydown", (event) => {
    const shift = event.target.closest("[data-location-shift]");
    if (shift && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      if (snapshot() !== savedSnapshot) {
        toast("Guarda primero los cambios del horario de la sede.");
        return;
      }
      editLocationShiftStaffDialog(shift.dataset.locationId, shift.dataset.locationShift);
    }
  });
  updateWeekPreview();
  d.showModal();
  f.addEventListener("submit", async (e) => {
    if (e.submitter?.id !== "save-location") return;
    e.preventDefault();
    const values = new FormData(f),
      name = String(values.get("name") || "").trim(),
      err = f.querySelector(".password-error"),
      btn = f.querySelector("#save-location"),
      address = String(values.get("address") || "").trim(),
      schedule = collectLocationHours(f);
    if (!name) {
      err.textContent = "Escribe el nombre de la sede.";
      return;
    }
    if (snapshot() === savedSnapshot) return;
    if (schedule.error) { err.textContent = schedule.error; return; }
    btn.dataset.saving = "true";
    btn.disabled = true;
    let locationId = location?.id,
      locationError;
    if (location) {
      const result = await supabase
        .from("locations")
        .update({ name, address: address || null })
        .eq("id", location.id);
      locationError = result.error;
    } else {
      const result = await supabase
        .from("locations")
        .insert({
          name,
          address: address || null,
          restaurant_id: s.restaurantId,
        })
        .select("id")
        .single();
      locationError = result.error;
      locationId = result.data?.id;
    }
    if (!locationError && locationId) {
      const result = await supabase.rpc("save_location_hours", { p_location_id: locationId, p_hours: schedule.hours });
      locationError = result.error;
    }
    btn.dataset.saving = "false";
    if (locationError || !locationId) {
      refreshDirtyState();
      err.textContent = locationError?.message?.includes("location_shift_duration_conflicts_with_accounts")
        ? "No se puede acortar ese horario: hay cuentas asignadas con una duración mayor. Ajusta sus turnos primero."
        : locationError?.message?.includes("location_shift_work_window_conflicts_with_accounts")
          ? "Ese cambio dejaría la jornada de una cuenta fuera del horario de la sede. Ajusta primero las entradas y salidas asignadas."
          : locationError?.message?.includes("location_daily_shift_limit_exceeded")
            ? "Cada día puede tener hasta seis turnos. Los que cruzan medianoche cuentan también para el día siguiente."
            : locationError?.message?.includes("location_shift_minimum_duration")
              ? "Cada turno debe durar al menos 20 minutos."
              : locationError?.message?.includes("location_schedule_time_step_invalid")
                ? "Las entradas y salidas deben avanzar en intervalos de 10 minutos, salvo el cierre límite de las 23:59."
                : locationError?.message?.includes("location_schedule_overnight_end_invalid")
                  ? "El turno debe terminar después de las 00:00 del día siguiente; el primer horario permitido es 00:10."
                : locationError?.message?.includes("location_schedule_invalid")
                  ? "Revisa los horarios abiertos: define entrada y salida, evita cruces y deja entre 20 y 60 minutos antes del siguiente turno."
                  : locationError?.code === "23505"
                    ? "Ya existe una sede con ese nombre."
                    : "No se pudieron guardar todos los datos de la sede. Revisa la conexión y vuelve a intentar.";
      return;
    }
    savedSnapshot = snapshot();
    refreshDirtyState();
    await orderFlow?.refreshRunningShiftLocations?.().catch(() => {});
    window.dispatchEvent(new CustomEvent("bnw:location-hours-updated", { detail: { locationId } }));
    d.close();
    const manager = document.querySelector("dialog.account-dialog");
    if (manager?.open) manager.close();
    await loadAccounts();
    toast(location ? "Sede actualizada." : "Sede creada.");
    manageLocationsDialog();
  });
  d.addEventListener("close", () => {
    hoursResizeObserver?.disconnect();
    hoursMutationObserver.disconnect();
    locationScheduleObserver.disconnect();
    cancelAnimationFrame(hoursObserverFrame);
    cancelAnimationFrame(scheduleObserverFrame);
    window.removeEventListener("resize", updateHoursScrollIndicator);
    d.remove();
  });
}
// Elimina una sede después de validar que la operación sea posible.
async function deleteLocation(location) {
  if (s.locations.filter((item) => item.is_active !== false).length <= 1) {
    toast("El restaurante debe conservar al menos una sede.");
    return;
  }
  if (
    !(await confirmInApp(
      "Eliminar sede",
      "¿Eliminar la sede «" +
      location.name +
      "»? Solo se puede si no tiene cuentas ni historial asociado.",
      "Eliminar sede",
    ))
  )
    return;
  const { error } = await supabase
    .from("locations")
    .delete()
    .eq("id", location.id);
  if (error) {
    toast(
      error.code === "23503"
        ? "No se puede eliminar: la sede tiene cuentas o registros históricos asociados."
        : "No se pudo eliminar la sede.",
    );
    return;
  }
  const d = document.querySelector("dialog.account-dialog");
  if (d?.open) d.close();
  await loadAccounts();
  toast("Sede eliminada.");
  manageLocationsDialog();
}
// Abre el diálogo para confirmar la eliminación de una cuenta.
function deleteAccountDialog(account) {
  const self = account.auth_user_id === s.authUserId,
    adminCount = s.accounts.filter(
      (a) => a.role === "admin" && a.is_active,
    ).length;
  if (account.role === "admin" && !self) {
    toast("No puedes eliminar a otro administrador.");
    return;
  }
  if (self && adminCount < 2) {
    toast("Debe quedar al menos otro administrador.");
    return;
  }
  const d = document.createElement("dialog");
  d.className = "password-dialog";
  d.innerHTML =
    '<form method="dialog"><div class="panel-title">Eliminar cuenta</div><p>¿Eliminar el acceso de <strong>' +
    esc(account.display_name) +
    "</strong> (@" +
    esc(account.username) +
    ')?</p><p class="meta">Sus pedidos y asistencias históricos se conservarán.</p><p class="password-error" role="alert"></p><div class="dialog-actions"><button class="btn secondary" value="cancel">Cancelar</button><button class="btn danger-button" id="confirm-delete-account" value="delete">Eliminar cuenta</button></div></form>';
  document.body.appendChild(d);
  const form = d.querySelector("form");
  d.showModal();
  form.addEventListener("submit", async (e) => {
    if (!e.submitter || e.submitter.id !== "confirm-delete-account") return;
    e.preventDefault();
    const error = form.querySelector(".password-error"),
      button = form.querySelector("#confirm-delete-account");
    button.disabled = true;
    try {
      await staffAdminRequest({ action: "delete", auth_user_id: account.auth_user_id });
    } catch (requestError) {
      error.textContent = requestError.message || "No se pudo eliminar la cuenta.";
      button.disabled = false;
      return;
    }
    button.disabled = false;
    d.close();
    if (self) {
      await supabase.auth.signOut();
      s.user = null;
      s.authUserId = null;
      s.current = null;
      s.orders = [];
      s.draft = { items: [], note: "" };
      s.orderTableId = null;
      s.orderTableLabel = "";
      render();
      return;
    }
    await loadAccounts();
    toast("Acceso eliminado; el historial permanece.");
  });
  d.addEventListener("close", () => d.remove());
}

function changePassword() {
  changePasswordForm(false);
}

// Procesa el cambio de contraseña de la cuenta actual.
function changePasswordForm() {
  const d = document.createElement("dialog");
  d.className = "password-dialog";
  d.innerHTML = `<form method="dialog" novalidate><div class="panel-title">Cambiar contraseña</div><p class="meta">Ingresa tu contraseña actual y define una nueva. Cambiarla es opcional.</p><label class="dialog-label">Contraseña actual<input name="old" type="password" required autocomplete="current-password"></label><label class="dialog-label">Contraseña nueva<input name="next" type="password" minlength="6" maxlength="20" required autocomplete="new-password" aria-describedby="account-password-requirements"></label>${accountPasswordRequirementsMarkup("account-password-requirements")}<label class="dialog-label">Repite la contraseña nueva<input name="confirm" type="password" minlength="6" maxlength="20" required autocomplete="new-password"></label><p class="password-error" role="alert"></p><div class="dialog-actions"><button class="btn secondary" value="cancel" formnovalidate>Cancelar</button><button class="btn primary" id="save-password" value="save" disabled>Guardar</button></div></form>`;
  document.body.appendChild(d);
  d.showModal();
  const form = d.querySelector("form"),
    saveButton = d.querySelector("#save-password"),
    syncPasswordForm = () => {
      const old = form.elements.old.value,
        next = form.elements.next.value,
        confirm = form.elements.confirm.value;
      saveButton.disabled = !old || !validAccountPassword(next) || next !== confirm || next === old;
      const validation = form.querySelector(".password-error");
      validation.textContent = next && !validAccountPassword(next) ? accountPasswordRequirements
        : next && confirm && next !== confirm ? "Las contraseñas nuevas no coinciden."
          : next && next === old ? "Elige una contraseña diferente a la actual."
            : "";
    };
  form.addEventListener("input", syncPasswordForm);
  syncPasswordForm();
  form.addEventListener("submit", async (e) => {
    if (!e.submitter || e.submitter.id !== "save-password") return;
    e.preventDefault();
    const form = d.querySelector("form"),
      f = new FormData(form),
      old = f.get("old"),
      next = f.get("next"),
      confirm = f.get("confirm"),
      error = d.querySelector(".password-error"),
      button = saveButton;
    error.textContent = "";
    if (next !== confirm) {
      error.textContent = "Las contraseñas nuevas no coinciden.";
      return;
    }
    if (!validAccountPassword(next)) {
      error.textContent = accountPasswordRequirements;
      return;
    }
    if (next === old) {
      error.textContent = "Elige una contraseña diferente a la actual.";
      return;
    }
    if (!old || !next || !confirm) {
      error.textContent = "Completa los tres campos para cambiar tu contraseña.";
      return;
    }
    if (!supabase || !s.username) {
      error.textContent = "No hay una sesión autenticada.";
      return;
    }
    button.disabled = true;
    try {
      const email = authEmailForUsername(s.username);
      const { error: verifyError } = await supabase.auth.signInWithPassword({
        email,
        password: old,
      });
      if (verifyError) throw new Error("La contraseña actual no es correcta.");
      const { error: updateError } = await supabase.auth.updateUser({
        password: next,
      });
      if (updateError) throw updateError;
      d.close();
      toast("Contraseña actualizada.");
    } catch (error) {
      d.querySelector(".password-error").textContent =
        error.message || "No se pudo cambiar la contraseña.";
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  });
  d.addEventListener("close", () => d.remove());
}
// Renderiza la aplicación y conecta sus eventos principales.
function render() {
  if (s.restaurantSuspended) {
    const root = $("#app");
    root.innerHTML =
      '<main class="login"><section class="login-card" style="max-width:760px;padding:64px 36px"><img src="/assets/black-white-logo.svg" alt="Black&White POS" style="width:min(320px,80%);margin-bottom:38px"><div class="eyebrow">Acceso no disponible</div><h1 style="font-size:clamp(30px,6vw,58px);margin:14px 0">Tu restaurante ha sido dado de baja</h1><p>Contacta con el equipo de Black&amp;White para revisar el estado de tu servicio.</p></section></main>';
    return;
  }
  if (s.user && !canOpenWorkspace(s.page))
    s.page = defaultWorkspaceForAccount();
  if (employeeIsOffShift() && !["account", "stats"].includes(s.page)) s.page = "account";
  applyDeviceClasses();
  let root = $("#app");
  const workspaceNav = root.querySelector(".sidebar .nav");
  const workspaceNavScrollTop = workspaceNav?.scrollTop ?? null;
  const mobileNav = root.querySelector(".mobile-nav");
  const mobileNavScrollLeft = mobileNav?.scrollLeft ?? 0;
  const restoreMobileNavPosition = (element) => {
    if (!element) return;
    const restore = () => {
      if (!element.isConnected) return;
      element.scrollLeft = mobileNavScrollLeft;
    };
    restore();
    requestAnimationFrame(() => {
      restore();
      requestAnimationFrame(restore);
    });
  };
  root.innerHTML = s.user ? shell() : login();
  if (mobileNav) {
    const nextMobileNav = root.querySelector(".mobile-nav");
    const oldPages = [...mobileNav.querySelectorAll("[data-page]")]
      .map((button) => button.dataset.page)
      .join("|");
    const nextPages = [...(nextMobileNav?.querySelectorAll("[data-page]") || [])]
      .map((button) => button.dataset.page)
      .join("|");
    if (nextMobileNav && oldPages === nextPages) {
      mobileNav.className = nextMobileNav.className;
      mobileNav.querySelectorAll("[data-page]").forEach((button) => {
        button.classList.toggle("active", button.dataset.page === s.page);
      });
      nextMobileNav.replaceWith(mobileNav);
      restoreMobileNavPosition(mobileNav);
    } else if (nextMobileNav) {
      restoreMobileNavPosition(nextMobileNav);
    }
  }
  if (workspaceNavScrollTop !== null) {
    const nextWorkspaceNav = root.querySelector(".sidebar .nav");
    if (nextWorkspaceNav) {
      nextWorkspaceNav.scrollTop = workspaceNavScrollTop;
      requestAnimationFrame(() => {
        if (nextWorkspaceNav.isConnected)
          nextWorkspaceNav.scrollTop = workspaceNavScrollTop;
      });
    }
  }
  appearance.apply();
  bind();
  applyBnwScroll();
  synchronizeAttendanceGuard();
  requestAnimationFrame(adaptNewOrderButton);
}
function primaryDeviceKind() {
  if (deviceFormFactors?.includes("Tablet")) return "tablet";
  if (deviceFormFactors?.includes("Mobile")) return "mobile";
  if (deviceFormFactors?.includes("Desktop")) return "desktop";

  const ua = navigator.userAgent || "";
  if (
    /iPad/i.test(ua) ||
    (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)
  )
    return "tablet";
  if (/iPhone|iPod|Windows Phone/i.test(ua)) return "mobile";

  const android = /Android/i.test(ua);
  const tabletModel =
    /\b(?:SM-T|SM-X|Lenovo TB|Pixel Tablet|MatePad|MediaPad|Nexus 7|Nexus 10|Tab\s)/i.test(
      ua,
    );
  if (android && tabletModel) return "tablet";
  if (android && /\bSM-(?:A|J|M|S)\d{3,}/i.test(ua)) return "mobile";
  if (navigator.userAgentData?.mobile === true || /Android.*Mobile/i.test(ua))
    return "mobile";
  if (android && !/Mobile/i.test(ua)) return "tablet";

  // Touch-capable desktop-class devices are ambiguous; try the resolution fallback.
  const mayBeTablet =
    navigator.maxTouchPoints > 0 || matchMedia("(any-pointer: coarse)").matches;
  return mayBeTablet ? null : "desktop";
}
function isTabletResolution() {
  const touchCapable =
    navigator.maxTouchPoints > 0 || matchMedia("(any-pointer: coarse)").matches;
  const tabletLikeDensity = window.devicePixelRatio >= 1.5;
  if (!touchCapable && !tabletLikeDensity) return false;
  const sizes = [
    [screen.width, screen.height],
    [innerWidth, innerHeight],
  ];
  const tolerance = 24;
  return sizes.some(
    ([width, height]) =>
      width > 0 &&
      height > 0 &&
      TABLET_RESOLUTION_FALLBACK.some(
        ([tabletWidth, tabletHeight]) =>
          Math.abs(width - tabletWidth) <= tolerance &&
          Math.abs(height - tabletHeight) <= tolerance,
      ),
  );
}
function deviceKind() {
  const primary = primaryDeviceKind();
  // Device emulation can leave a desktop UA in place while presenting a tablet viewport.
  // Let a tablet-sized screen plus touch/high-density evidence override that generic hint.
  if (isTabletResolution()) return "tablet";
  if (primary) return primary;
  const ua = navigator.userAgent || "";
  return /Android|iPhone|iPod|Windows Phone/i.test(ua) ? "mobile" : "desktop";
}
function applyDeviceClasses() {
  const kind = deviceKind();
  document.body.classList.toggle("device-tablet", kind === "tablet");
  document.body.classList.toggle("device-mobile", kind === "mobile");
}
async function loadDeviceFormFactors() {
  try {
    const hints = navigator.userAgentData?.getHighEntropyValues;
    if (typeof hints !== "function") return;
    const result = await hints.call(navigator.userAgentData, ["formFactors"]);
    if (!Array.isArray(result.formFactors)) return;
    deviceFormFactors = result.formFactors;
    applyDeviceClasses();
    requestAnimationFrame(adaptNewOrderButton);
  } catch {
    // Fall back to OS identification when the browser does not expose device form factors.
  }
}
function adaptNewOrderButton() {
  const head = document.querySelector(".orders-page-head");
  const button = head?.querySelector(".new-order-button");
  if (!head || !button || !document.body.classList.contains("device-mobile"))
    return;

  const text = head.firstElementChild;
  const probe = text.cloneNode(true);
  Object.assign(probe.style, {
    position: "absolute",
    visibility: "hidden",
    width: "min-content",
    flex: "none",
    inset: "0 auto auto 0",
  });
  head.append(probe);
  const minimumTextWidth = probe.getBoundingClientRect().width;
  probe.remove();
  const gap = parseFloat(getComputedStyle(head).columnGap) || 12;
  const availableWidth = head.clientWidth;

  button.classList.remove(
    "new-order-mode-single",
    "new-order-mode-stacked",
    "new-order-mode-icon",
  );
  button.classList.add("new-order-mode-single");
  if (
    minimumTextWidth + gap + button.getBoundingClientRect().width <=
    availableWidth
  )
    return;
  button.classList.replace("new-order-mode-single", "new-order-mode-stacked");
  if (
    minimumTextWidth + gap + button.getBoundingClientRect().width <=
    availableWidth
  )
    return;
  button.classList.replace("new-order-mode-stacked", "new-order-mode-icon");
}
function bindWorkspaceNavEdgeScroll() {
  const nav = document.querySelector(".sidebar .nav");
  if (!nav || nav.dataset.edgeScrollBound === "true") return;
  nav.dataset.edgeScrollBound = "true";
  let pointerY = null;
  let frame = 0;
  const edgeSize = 48;
  const stop = () => {
    pointerY = null;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };
  const tick = () => {
    frame = 0;
    if (pointerY === null || nav.scrollHeight <= nav.clientHeight + 1) return;
    const rect = nav.getBoundingClientRect();
    let delta = 0;
    if (pointerY < rect.top + edgeSize)
      delta = -Math.ceil(8 * (1 - Math.max(0, pointerY - rect.top) / edgeSize));
    else if (pointerY > rect.bottom - edgeSize)
      delta = Math.ceil(8 * (1 - Math.max(0, rect.bottom - pointerY) / edgeSize));
    if (delta) nav.scrollTop += delta;
    if (delta && ((delta < 0 && nav.scrollTop > 0) || (delta > 0 && nav.scrollTop + nav.clientHeight < nav.scrollHeight)))
      frame = requestAnimationFrame(tick);
  };
  nav.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse") return;
    pointerY = event.clientY;
    if (!frame) frame = requestAnimationFrame(tick);
  });
  nav.addEventListener("pointerleave", stop);
}
// Vincula los eventos de interacción de la vista actual.
function bind() {
  appearance.bind();
  bindWorkspaceNavEdgeScroll();
  document.querySelectorAll("[data-sidebar-toggle]").forEach((button) => {
    button.addEventListener("click", () => {
      s.sidebarCollapsed = !s.sidebarCollapsed;
      try { localStorage.setItem("bw.sidebar.collapsed.v1", String(s.sidebarCollapsed)); }
      catch { /* El estado sigue vigente en memoria si el almacenamiento está bloqueado. */ }
      render();
    });
  });
  document.querySelectorAll("[data-page]").forEach(
    (b) =>
    (b.onclick = () => {
      if (employeeIsOffShift() && !["account", "stats"].includes(b.dataset.page)) {
        showOffShiftWorkspaceNotice();
        return;
      }
      if (b.dataset.page !== "cash") s.cashView = "";
      s.page = b.dataset.page;
      render();
      orderFlow.enter(s.page);
      workspaces.enter(s.page);
      if (s.page === "account") loadAccounts({ refreshData: false });
      if (s.page === "stats") statistics.enter();
      if (s.page === "settings")
        restaurantSettings.load().then(() => render());
    }),
  );
  $("#cash-nav")?.addEventListener("click", () => {
    if (employeeIsOffShift()) { showOffShiftWorkspaceNotice(); return; }
    const nextPage = s.page === "cash" ? (s.cashView === "courier" ? "delivery" : "orders") : "cash";
    if (nextPage === "cash") cashier.prepareLocation();
    else s.cashView = "";
    s.page = nextPage;
    render();
    orderFlow.enter(s.page);
    workspaces.enter(s.page);
  });
  $("#login-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    submitLogin();
  });
  $("#login-push-notifications")?.addEventListener("click", (event) => {
    requestWebPushFromLogin(event.currentTarget);
  });
  $("#logout")?.addEventListener("click", async () => {
    await updatePushDeviceAccount(null);
    printingRuntime.stop();
    orderFlow.cleanup();
    workspaces.cleanup();
    cashier.reset();
    if (attendancePollTimer) clearInterval(attendancePollTimer);
    attendanceGuardDialog?.close(); attendanceGuardDialog?.remove(); attendanceGuardDialog = null;
    if (supabase) await supabase.auth.signOut();
    s.user = null;
    s.authUserId = null;
    s.locationId = null;
    s.current = null;
    s.orders = [];
    s.draft = { items: [], note: "" };
    s.orderTableId = null;
    s.orderTableLabel = "";
    s.restaurantSettings = null;
    render();
  });
  if (s.page === "orders" || s.page === "catalog") {
    orderFlow.bind();
    return;
  }
  if (s.page === "cash") {
    cashier.bind();
    return;
  }
  if (s.page === "stats") {
    statistics.bind();
    return;
  }
  if (s.page === "settings") {
    restaurantSettings.bind();
    return;
  }
  if (["crm", "kitchen", "bar", "salon", "delivery"].includes(s.page)) {
    workspaces.bind();
    return;
  }
  if (s.page === "account") {
    document.querySelectorAll("[data-attendance-heatmap]").forEach((button) => button.addEventListener("click", () => openAttendanceHeatmap(button.dataset.attendanceHeatmap)));
    document.querySelectorAll("[data-account-schedule]").forEach((button) => button.addEventListener("click", () => openAccountScheduleDialog(button.dataset.accountSchedule)));
  }
  $("#site")?.addEventListener("change", (e) => {
    s.site = e.target.value;
    render();
  });
  $("#search")?.addEventListener("input", (e) => {
    s.query = e.target.value;
    let pos = e.target.selectionStart;
    render();
    $("#search").focus();
    $("#search").setSelectionRange(pos, pos);
  });
  document.querySelectorAll("[data-cat]").forEach(
    (b) =>
    (b.onclick = () => {
      s.category = b.dataset.cat;
      render();
    }),
  );
  document
    .querySelectorAll("[data-product]")
    .forEach((b) => (b.onclick = () => add(b.dataset.product)));
  $("#note")?.addEventListener(
    "input",
    (e) => (active().note = e.target.value),
  );
  $("#new")?.addEventListener("click", newOrder);
  $("#new-icon")?.addEventListener("click", newOrder);
  $("#delete")?.addEventListener("click", deleteOrder);
  $("#pay")?.addEventListener("click", pay);
  document
    .querySelectorAll("[data-line]")
    .forEach(
      (b) =>
        (b.onclick = () => change(Number(b.dataset.index), b.dataset.line)),
    );
  document.querySelectorAll("[data-open]").forEach(
    (b) =>
    (b.onclick = () => {
      active().note = $("#note")?.value || active().note;
      s.current = b.dataset.open;
      render();
    }),
  );
  document
    .querySelectorAll("[data-mark-attendance]")
    .forEach(
      (b) =>
      (b.onclick = () =>
        markAttendance(b.dataset.markAttendance, b.dataset.attendanceEvent)),
    );
  document.querySelectorAll("[data-edit-account]").forEach(
    (b) =>
    (b.onclick = () => {
      const a = s.accounts.find(
        (x) => x.auth_user_id === b.dataset.editAccount,
      );
      if (a) editAccountDialog(a);
    }),
  );
  document.querySelectorAll("[data-delete-account]").forEach(
    (b) =>
    (b.onclick = () => {
      const a = s.accounts.find(
        (x) => x.auth_user_id === b.dataset.deleteAccount,
      );
      if (a) deleteAccountDialog(a);
    }),
  );
  $("#create-account")?.addEventListener("click", async (event) => {
    const button = event.currentTarget;
    if (button.dataset.opening === "true") return;
    button.dataset.opening = "true";
    button.disabled = true;
    try {
      await createAccountDialog();
    } catch (error) {
      toast(error?.message || "No se pudo abrir la creación de cuenta. Vuelve a intentarlo.");
    } finally {
      delete button.dataset.opening;
      button.disabled = false;
    }
  });
  $("#manage-sites")?.addEventListener("click", manageLocationsDialog);
  $("#change-password")?.addEventListener("click", changePassword);
  $("#edit-account-date")?.addEventListener("click", accountDateDialog);
}

// Agrega un producto o movimiento al pedido activo.
function add(id) {
  let p = products.find((x) => x.id === id),
    o = active();
  if (!p) return;
  if (p.special) {
    toast("Los movimientos especiales se agregan desde el flujo de pedidos.");
    return;
  }
  let i = o.items.find((x) => x.id === id && !x.special);
  if (i) i.qty++;
  else o.items.push({ id: p.id, name: p.name, unit: p.price, qty: 1 });
  render();
}
// Guarda el pedido actual y prepara un nuevo pedido vacío.
function newOrder() {
  if (s.current) {
    active().note = $("#note")?.value || active().note;
  } else if (s.draft.items.length) {
    let id = "P-" + String(s.orders.length + 1).padStart(3, "0");
    s.orders.unshift({ id: id, items: s.draft.items, note: s.draft.note });
    s.current = id;
  }
  s.current = null;
  s.draft = { items: [], note: "" };
  render();
}
// Elimina el pedido actual o limpia el borrador en curso.
function deleteOrder() {
  if (s.current) {
    s.orders = s.orders.filter((o) => o.id !== s.current);
    s.current = null;
    s.draft = { items: [], note: "" };
  } else s.draft = { items: [], note: "" };
  render();
  toast("Pedido temporal eliminado");
}
// Modifica la cantidad o elimina una línea del pedido.
function change(n, act) {
  let o = active(),
    i = o.items[n];
  if (act === "inc") i.qty++;
  if (act === "dec") {
    i.qty--;
    if (i.qty < 1) o.items.splice(n, 1);
  }
  if (act === "remove") o.items.splice(n, 1);
  render();
}
// Registra el pago del pedido y actualiza el historial de ventas.
function pay() {
  let o = active();
  o.note = $("#note")?.value || o.note;
  if (!o.items.length) return;
  let sum = total(o),
    id = "V-" + String(85 + s.sales.length - 5).padStart(3, "0");
  s.sales.unshift({
    id: id,
    site: s.site,
    time: new Date().toLocaleTimeString("es-PE", {
      hour: "2-digit",
      minute: "2-digit",
    }),
    total: sum,
    items: o.items.map((i) => (i.qty > 1 ? i.qty + " × " : "") + i.name),
  });
  if (s.current) s.orders = s.orders.filter((x) => x.id !== s.current);
  s.current = null;
  s.draft = { items: [], note: "" };
  render();
  toast("Pago registrado en demostración · " + money(sum));
}
initializeApp();
loadDeviceFormFactors();
