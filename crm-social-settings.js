export default function createCrmSocialSettings({ supabase, state, esc, toast, refresh, getLocations }) {
  const platforms = [
    ["facebook", "Facebook"],
    ["instagram", "Instagram"],
    ["tiktok", "TikTok"],
    ["whatsapp", "WhatsApp"],
  ];
  const locationsById = new Map();
  let loadedRestaurantId = "";
  let connectionStarting = null;
  const e = (value) => esc(String(value ?? ""));
  const isAdmin = () => state.roleKey === "admin" || state.role === "Administrador";
  const locationState = (id) => {
    if (!locationsById.has(id)) locationsById.set(id, { channels: [], attempts: [], loading: false, error: "", oauthUrl: "" });
    return locationsById.get(id);
  };
  const errorText = (value) => ({
    crm_not_enabled: "CRM no está habilitado para este restaurante.",
    crm_role_required: "Tu cuenta no tiene acceso al CRM.",
    location_access_denied: "No tienes acceso a esta sede.",
    restaurant_admin_required: "Solo un administrador puede configurar los canales.",
    connection_not_found: "No se encontró esa conexión pendiente.",
    social_account_already_assigned: "Esta cuenta social ya pertenece a otro restaurante.",
    zernio_api_error: "Zernio rechazó la operación. Revisa la conexión y los permisos del canal.",
    insufficient_permissions: "A Zernio le faltan permisos para este canal.",
    reconnect_required: "La cuenta social necesita volver a autorizarse.",
  }[String(value)] || String(value || "No se pudo completar la operación."));
  async function request(locationId, action, extra = {}) {
    const result = await supabase.functions.invoke("zernio-crm", {
      body: { action, restaurant_id: state.restaurantId, location_id: locationId, ...extra },
    });
    if (result.error) {
      let payload = result.data;
      if (!payload && result.error.context instanceof Response) {
        try { payload = await result.error.context.clone().json(); } catch { payload = null; }
      }
      throw new Error(payload?.error || payload?.message || result.error.message || "No se pudo completar la operación de redes.");
    }
    if (result.data?.error) throw new Error(result.data.message || result.data.error);
    return result.data || {};
  }
  function secureAuthUrl(value) {
    let url;
    try { url = new URL(String(value)); } catch { throw new Error("Zernio devolvió un enlace de autorización inválido."); }
    if (url.protocol !== "https:" || !url.hostname) throw new Error("Zernio devolvió un enlace de autorización inválido.");
    return url.toString();
  }
  async function loadLocation(location, { sync = false, quiet = false } = {}) {
    const current = locationState(location.id);
    current.loading = true;
    current.error = "";
    if (!quiet) refresh();
    try {
      const result = await request(location.id, sync ? "sync_location" : "list_channels");
      current.channels = result.channels || [];
      current.attempts = result.attempts || [];
    } catch (error) {
      current.error = errorText(error.message);
    } finally {
      current.loading = false;
      if (!quiet) refresh();
    }
  }
  async function load() {
    const activeLocations = getLocations() || [];
    const activeIds = new Set(activeLocations.map((location) => location.id));
    if (loadedRestaurantId !== state.restaurantId) {
      locationsById.clear();
      loadedRestaurantId = state.restaurantId;
    } else {
      for (const id of locationsById.keys()) if (!activeIds.has(id)) locationsById.delete(id);
    }
    if (!state.restaurantId || !(state.restaurantNeeds || []).includes("crm") || !isAdmin()) return;
    await Promise.all(activeLocations.map((location) => loadLocation(location, { quiet: true })));
  }
  function attemptFor(current, platform) {
    return current.attempts.find((attempt) => attempt.platform === platform);
  }
  function connectionStatus(accounts, attempt) {
    if (accounts.length) {
      const readyCount = accounts.filter((account) => account.messaging_ready).length;
      if (readyCount === accounts.length) return "Bandeja habilitada";
      if (readyCount) return `Bandeja habilitada en ${readyCount} de ${accounts.length} cuentas`;
      const account = accounts.find((item) => item.needs_reconnect || item.permission_status === "reconnect_required") || accounts[0];
      if (account.needs_reconnect || account.permission_status === "reconnect_required") return "Requiere reconexión";
      if (account.permission_status === "restricted") return "Permisos de mensajería pendientes";
      if (account.permission_status === "verification_failed") return "No se pudo verificar";
      return "Conectada; verificación pendiente";
    }
    if (attempt?.status === "awaiting_authorization" || attempt?.status === "awaiting_selection") return "Autorización en curso";
    if (attempt?.status === "expired") return "Autorización vencida";
    if (attempt?.status === "failed") return "No se completó";
    return "Sin conectar";
  }
  function renderAccount(account, location) {
    const displayName = account.display_name || account.username || account.platform;
    const username = account.username ? `@${account.username}` : "";
    const permission = account.messaging_ready ? "Bandeja habilitada"
      : account.permission_status === "ready" ? "Lectura verificada; falta habilitar la bandeja"
      : account.permission_status === "reconnect_required" ? "Requiere reconexión"
        : account.permission_status === "restricted" ? "Permisos de mensajería pendientes"
          : account.permission_status === "verification_failed" ? "No se pudo verificar"
            : account.platform === "tiktok" ? "Pendiente: cuenta Business, mensajes directos y mensaje entrante de prueba" : "Pendiente de verificación";
    return `<div class="crm-zernio-account"><div><strong>${e(displayName)}</strong><span class="meta">${e(username)}${username ? " · " : ""}${e(permission)}</span></div><label class="dialog-label">Asignar a sede<select data-crm-settings-account-location="${e(account.zernio_account_id)}" data-crm-settings-source="${e(location.id)}">${(getLocations() || []).map((target) => `<option value="${e(target.id)}" ${target.id === location.id ? "selected" : ""}>${e(target.name)}</option>`).join("")}</select></label></div>`;
  }
  function renderPlatform(location, current, [platform, label]) {
    const accounts = current.channels.filter((account) => account.platform === platform);
    const attempt = attemptFor(current, platform);
    return `<article class="crm-zernio-platform"><div class="crm-zernio-platform-head"><div><strong>${label}</strong><span class="crm-zernio-status">${e(connectionStatus(accounts, attempt))}</span></div><button class="btn secondary" type="button" data-crm-settings-connect="${platform}" data-crm-settings-location="${e(location.id)}" ${connectionStarting || current.loading ? "disabled" : ""}>${accounts.length ? "Conectar otra" : "Conectar"}</button></div>${accounts.map((account) => renderAccount(account, location)).join("") || `<p class="meta">${attempt?.error_code ? `Detalle: ${e(attempt.error_code)}` : "Todavía no hay una cuenta conectada en esta sede."}</p>`}${platform === "tiktok" ? '<p class="meta">Para habilitar la bandeja, usa una cuenta Business, permite mensajes directos y confirma que llegó un mensaje de prueba.</p>' : ""}</article>`;
  }
  function renderLocation(location) {
    const current = locationState(location.id);
    return `<section class="crm-zernio-location"><div class="crm-zernio-location-head"><div><h3>${e(location.name)}</h3><span class="meta">${current.channels.length} cuenta(s) conectada(s)</span></div><button class="btn secondary" type="button" data-crm-settings-refresh="${e(location.id)}" ${current.loading ? "disabled" : ""}>${current.loading ? "Actualizando…" : "Actualizar estado"}</button></div>${current.error ? `<p class="crm-zernio-error" role="alert">${e(current.error)}</p>` : ""}${current.oauthUrl ? `<p class="crm-social-pending">El navegador bloqueó la ventana emergente. <a href="${e(current.oauthUrl)}" target="_blank" rel="noopener noreferrer">Abrir autorización de Zernio</a></p>` : ""}<div class="crm-zernio-platforms">${platforms.map((platform) => renderPlatform(location, current, platform)).join("")}</div></section>`;
  }
  function render() {
    if (!(state.restaurantNeeds || []).includes("crm")) {
      return `<section class="panel settings-panel"><div class="panel-head"><div><div class="panel-title">CRM</div><div class="meta">Conexión de redes sociales mediante Zernio.</div></div></div><p class="meta">Activa CRM en la sección General para configurar las redes sociales de tus sedes.</p></section>`;
    }
    if (!isAdmin()) {
      return `<section class="panel settings-panel"><div class="panel-head"><div><div class="panel-title">CRM</div><div class="meta">Conexión de redes sociales mediante Zernio.</div></div></div><p class="meta">Solo un administrador puede conectar redes y asignarlas a las sedes.</p></section>`;
    }
    const locations = getLocations() || [];
    return `<section class="panel settings-panel crm-zernio-settings"><div class="panel-head"><div><div class="panel-title">CRM · Redes sociales</div><div class="meta">Conecta las cuentas y asígnalas a la sede que atenderá sus mensajes. La autorización se realiza en Zernio y en la plataforma social.</div></div></div>${locations.length ? locations.map(renderLocation).join("") : '<p class="meta">Este restaurante no tiene sedes activas para configurar.</p>'}<p class="crm-social-note">Las cuentas solo aparecen en Chats cuando Zernio confirma el acceso a la bandeja y los permisos de mensajería. Las credenciales de Zernio permanecen en el servidor; no compartas contraseñas de redes sociales con el restaurante.</p></section>`;
  }
  async function startConnection(locationId, platform) {
    if (connectionStarting) return;
    const location = (getLocations() || []).find((item) => item.id === locationId);
    if (!location) return;
    const current = locationState(locationId);
    connectionStarting = { locationId, platform };
    current.error = "";
    current.oauthUrl = "";
    refresh();
    let popup = null;
    try {
      popup = window.open("about:blank", "zernio-social-auth", "popup,width=650,height=760");
      const redirect_url = platform === "whatsapp" ? `${window.location.origin}${window.location.pathname}` : undefined;
      const result = await request(locationId, "start_connection", { platform, redirect_url });
      if (!result.auth_url) {
        popup?.close();
        await loadLocation(location, { quiet: true });
        toast("Cuenta conectada; se actualizó su estado.");
        return;
      }
      const authUrl = secureAuthUrl(result.auth_url);
      current.oauthUrl = popup ? "" : authUrl;
      if (popup) popup.location.href = authUrl;
      else window.open(authUrl, "_blank", "noopener,noreferrer");
      toast("Completa la autorización en la ventana de Zernio.");
      void loadLocation(location, { quiet: true });
      void watchConnection(location, result.connection_id, popup);
    } catch (error) {
      popup?.close();
      current.error = errorText(error.message);
    } finally {
      connectionStarting = null;
      refresh();
    }
  }
  async function watchConnection(location, connectionId, popup) {
    let lastError = "";
    for (let attempt = 0; attempt < 36; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      try {
        const result = await request(location.id, "refresh_connection", { connection_id: connectionId });
        lastError = "";
        if (result.status === "connected") {
          popup?.close();
          const current = locationState(location.id);
          current.oauthUrl = "";
          await loadLocation(location, { quiet: true });
          toast("Conexión finalizada. Revisa la sede asignada a la cuenta.");
          refresh();
          return;
        }
        if (["failed", "expired"].includes(result.status)) {
          popup?.close();
          const current = locationState(location.id);
          const errorMessage = result.status === "expired" ? "La autorización venció. Inicia una conexión nueva." : "Zernio no pudo completar la conexión.";
          current.oauthUrl = "";
          await loadLocation(location, { quiet: true });
          current.error = errorMessage;
          refresh();
          return;
        }
      } catch (error) {
        lastError = errorText(error.message);
        if (popup?.closed) {
          const current = locationState(location.id);
          current.error = lastError;
          current.oauthUrl = "";
          refresh();
          return;
        }
      }
    }
    const current = locationState(location.id);
    const errorMessage = lastError || "La conexión sigue pendiente. Actualiza el estado cuando termines la autorización.";
    await loadLocation(location, { quiet: true });
    current.error = errorMessage;
    refresh();
  }
  async function assignAccount(sourceLocationId, accountId, targetLocationId) {
    try {
      await request(sourceLocationId, "assign_account", { account_id: accountId, target_location_id: targetLocationId });
      toast("Cuenta asignada a la sede.");
      await load();
      refresh();
    } catch (error) {
      const current = locationState(sourceLocationId);
      current.error = errorText(error.message);
      refresh();
    }
  }
  function bind() {
    document.querySelectorAll("[data-crm-settings-connect]").forEach((button) => button.addEventListener("click", () => {
      void startConnection(button.dataset.crmSettingsLocation, button.dataset.crmSettingsConnect);
    }));
    document.querySelectorAll("[data-crm-settings-refresh]").forEach((button) => button.addEventListener("click", () => {
      const location = (getLocations() || []).find((item) => item.id === button.dataset.crmSettingsRefresh);
      if (location) void loadLocation(location, { sync: true });
    }));
    document.querySelectorAll("[data-crm-settings-account-location]").forEach((select) => select.addEventListener("change", () => {
      void assignAccount(select.dataset.crmSettingsSource, select.dataset.crmSettingsAccountLocation, select.value);
    }));
  }
  return { load, render, bind };
}
