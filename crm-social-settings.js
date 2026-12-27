export default function createCrmSocialSettings({ supabase, state, esc, toast, refresh, getLocations }) {
  const platforms = [
    ["facebook", "Facebook"],
    ["instagram", "Instagram"],
    ["tiktok", "TikTok"],
    ["whatsapp", "WhatsApp"],
  ];
  const locationsById = new Map();
  let loadedRestaurantId = "";
  let view = "overview";
  let selectedLocationId = "";
  let connectionStarting = null;
  let savingAssignments = false;
  const pendingAssignments = new Map();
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
  async function loadLocation(location, { quiet = false, refreshPending = false } = {}) {
    const current = locationState(location.id);
    current.loading = true;
    current.error = "";
    if (!quiet) refresh();
    try {
      let result = await request(location.id, "list_channels");
      current.channels = result.channels || [];
      current.attempts = result.attempts || [];
      if (refreshPending) {
        const refreshedPlatforms = new Set();
        const pending = (result.attempts || []).filter((attempt) => {
          if (!["awaiting_authorization", "awaiting_selection"].includes(attempt.status) || refreshedPlatforms.has(attempt.platform)) return false;
          refreshedPlatforms.add(attempt.platform);
          return true;
        });
        for (const attempt of pending) {
          if (attempt.zernio_connection_id) {
            await request(location.id, "refresh_connection", { connection_id: attempt.zernio_connection_id });
          }
        }
        if (pending.length) result = await request(location.id, "list_channels");
      }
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
      pendingAssignments.clear();
      loadedRestaurantId = state.restaurantId;
      view = "overview";
      selectedLocationId = "";
    } else {
      for (const id of locationsById.keys()) if (!activeIds.has(id)) locationsById.delete(id);
    }
    if (view === "location" && !activeIds.has(selectedLocationId)) {
      view = "locations";
      selectedLocationId = "";
    }
    if (!state.restaurantId || !(state.restaurantNeeds || []).includes("crm") || !isAdmin() || view !== "location") return;
    const selectedLocation = activeLocations.find((location) => location.id === selectedLocationId);
    if (selectedLocation) await loadLocation(selectedLocation, { quiet: true, refreshPending: true });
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
    const pending = pendingAssignments.get(account.zernio_account_id);
    const assignedLocationId = pending?.targetLocationId || location.id;
    const permission = account.messaging_ready ? "Bandeja habilitada"
      : account.permission_status === "ready" ? "Lectura verificada; falta habilitar la bandeja"
      : account.permission_status === "reconnect_required" ? "Requiere reconexión"
        : account.permission_status === "restricted" ? "Permisos de mensajería pendientes"
          : account.permission_status === "verification_failed" ? "No se pudo verificar"
            : account.platform === "tiktok" ? "Pendiente: cuenta Business, mensajes directos y mensaje entrante de prueba" : "Pendiente de verificación";
    return `<div class="crm-zernio-account"><div><strong>${e(displayName)}</strong><span class="meta">${e(username)}${username ? " · " : ""}${e(permission)}</span></div><label class="dialog-label">Asignar a sede<select data-crm-settings-account-location="${e(account.zernio_account_id)}" data-crm-settings-source="${e(location.id)}" ${savingAssignments ? "disabled" : ""}>${(getLocations() || []).map((target) => `<option value="${e(target.id)}" ${target.id === assignedLocationId ? "selected" : ""}>${e(target.name)}</option>`).join("")}</select></label></div>`;
  }
  function renderPlatform(location, current, [platform, label]) {
    const accounts = current.channels.filter((account) => account.platform === platform);
    const attempt = attemptFor(current, platform);
    return `<article class="crm-zernio-platform"><div class="crm-zernio-platform-head"><div><strong>${label}</strong><span class="crm-zernio-status">${e(connectionStatus(accounts, attempt))}</span></div><button class="btn secondary" type="button" data-crm-settings-connect="${platform}" data-crm-settings-location="${e(location.id)}" ${connectionStarting || current.loading || savingAssignments ? "disabled" : ""}>${accounts.length ? "Conectar otra" : "Conectar"}</button></div>${accounts.map((account) => renderAccount(account, location)).join("") || `<p class="meta">${attempt?.error_code ? `Detalle: ${e(attempt.error_code)}` : "Todavía no hay una cuenta conectada en esta sede."}</p>`}${platform === "tiktok" ? '<p class="meta">Para habilitar la bandeja, usa una cuenta Business, permite mensajes directos y confirma que llegó un mensaje de prueba.</p>' : ""}</article>`;
  }
  function renderLocationConfig(location) {
    const current = locationState(location.id);
    return `<div class="crm-zernio-detail-head"><div><h3>${e(location.name)}</h3><span class="meta">Redes sociales y canales de venta de esta sede.</span></div></div>${current.error ? `<p class="crm-zernio-error" role="alert">${e(current.error)}</p>` : ""}${current.oauthUrl ? `<p class="crm-social-pending">La ventana de autorización no se abrió. <a href="${e(current.oauthUrl)}" target="_blank" rel="noopener noreferrer">Continuar con Zernio</a></p>` : ""}${current.loading ? '<p class="meta">Cargando las conexiones de esta sede…</p>' : ""}<div class="crm-zernio-platforms">${platforms.map((platform) => renderPlatform(location, current, platform)).join("")}</div><p class="crm-social-note">Las cuentas estarán disponibles en Chats cuando Zernio confirme el acceso a la bandeja y los permisos de mensajería. Las credenciales de Zernio permanecen en el servidor.</p>`;
  }
  function renderOverlay(locations) {
    const location = locations.find((item) => item.id === selectedLocationId);
    const isLocationView = view === "location" && Boolean(location);
    const title = isLocationView ? "Redes sociales y canales de venta" : "Conexiones de redes sociales y canales de venta";
    const assignmentError = [...pendingAssignments.values()]
      .map((assignment) => locationState(assignment.sourceLocationId).error)
      .find(Boolean);
    const content = isLocationView
      ? `${locationState(location.id).error ? "" : assignmentError ? `<p class="crm-zernio-error" role="alert">${e(assignmentError)}</p>` : ""}${renderLocationConfig(location)}`
      : locations.length
        ? `${assignmentError ? `<p class="crm-zernio-error" role="alert">${e(assignmentError)}</p>` : ""}<div class="crm-zernio-location-list">${locations.map((item) => `<article class="crm-zernio-location-card"><div><h3>${e(item.name)}</h3><span class="meta">Configura las cuentas y permisos de esta sede.</span></div><button class="btn secondary" type="button" data-crm-settings-manage-location="${e(item.id)}" ${savingAssignments ? "disabled" : ""}>Administrar</button></article>`).join("")}</div>`
        : `${assignmentError ? `<p class="crm-zernio-error" role="alert">${e(assignmentError)}</p>` : ""}<p class="meta">Este restaurante no tiene sedes activas para configurar.</p>`;
    const showSaveButton = isLocationView || pendingAssignments.size > 0;
    return `<dialog class="crm-zernio-dialog" data-crm-settings-dialog aria-labelledby="crm-zernio-dialog-title"><div class="crm-zernio-dialog-head">${isLocationView ? `<button class="btn secondary" type="button" data-crm-settings-back-locations ${savingAssignments ? "disabled" : ""}>Volver a sedes</button>` : ""}<h2 id="crm-zernio-dialog-title">${title}</h2></div><div class="crm-zernio-dialog-body">${content}</div><div class="crm-zernio-dialog-actions"><button class="btn secondary" type="button" data-crm-settings-close ${savingAssignments ? "disabled" : ""}>Cerrar</button>${showSaveButton ? `<button class="btn primary" type="button" data-crm-settings-save ${savingAssignments ? "disabled" : ""}>${savingAssignments ? "Guardando…" : "Guardar"}</button>` : ""}</div></dialog>`;
  }
  function render() {
    const crmEnabled = (state.restaurantNeeds || []).includes("crm");
    const canManage = crmEnabled && isAdmin();
    const locations = getLocations() || [];
    const helper = !crmEnabled ? "Activa CRM en General para administrar las conexiones." : !isAdmin() ? "Solo un administrador puede administrar las conexiones." : "";
    const overlay = canManage && view !== "overview" ? renderOverlay(locations) : "";
    return `<section class="panel settings-panel crm-zernio-settings"><div class="panel-head"><div class="panel-title">CRM</div></div><div class="crm-zernio-hub-card"><div><div class="panel-title">Conexiones de Redes sociales y canales de venta</div>${helper ? `<span class="meta">${helper}</span>` : ""}</div><button class="btn secondary" type="button" data-crm-settings-open-locations ${canManage ? "" : "disabled"}>Administrar</button></div>${overlay}</section>`;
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
      popup = window.open("about:blank", `zernio-social-auth-${locationId}-${platform}`, "popup,width=650,height=760");
      const redirect_url = platform === "whatsapp" ? `${window.location.origin}${window.location.pathname}` : undefined;
      const result = await request(locationId, "start_connection", { platform, redirect_url });
      if (!result.auth_url) {
        popup?.close();
        await loadLocation(location, { quiet: true });
        toast("Conexión completada.");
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
    for (let attempt = 0; attempt < 60; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      try {
        const result = await request(location.id, "refresh_connection", { connection_id: connectionId });
        lastError = "";
        if (result.status === "connected") {
          popup?.close();
          const current = locationState(location.id);
          current.oauthUrl = "";
          await loadLocation(location, { quiet: true });
          toast("Conexión completada.");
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
    const errorMessage = lastError || "La autorización sigue pendiente. Mantén abierta la ventana de la plataforma social hasta finalizar.";
    await loadLocation(location, { quiet: true });
    current.error = errorMessage;
    refresh();
  }
  function stageAssignment(sourceLocationId, accountId, targetLocationId) {
    if (!sourceLocationId || !accountId || !targetLocationId) return;
    if (sourceLocationId === targetLocationId) pendingAssignments.delete(accountId);
    else pendingAssignments.set(accountId, { sourceLocationId, accountId, targetLocationId });
    refresh();
  }
  function closeOverlay() {
    if (savingAssignments) return;
    if (pendingAssignments.size && !window.confirm("Hay cambios sin guardar. ¿Quieres cerrar y descartarlos?")) return;
    view = "overview";
    selectedLocationId = "";
    pendingAssignments.clear();
    refresh();
  }
  async function saveConfiguration() {
    if (savingAssignments) return;
    const assignments = [...pendingAssignments.values()];
    if (!assignments.length) {
      closeOverlay();
      return;
    }
    savingAssignments = true;
    refresh();
    try {
      for (const assignment of assignments) {
        await request(assignment.sourceLocationId, "assign_account", {
          account_id: assignment.accountId,
          target_location_id: assignment.targetLocationId,
        });
        locationState(assignment.sourceLocationId).error = "";
      }
      pendingAssignments.clear();
      const location = (getLocations() || []).find((item) => item.id === selectedLocationId);
      if (location) await loadLocation(location, { quiet: true });
      toast("Cambios guardados.");
      view = "overview";
      selectedLocationId = "";
    } catch (error) {
      const current = locationState(selectedLocationId || assignments[0].sourceLocationId);
      current.error = errorText(error.message);
    } finally {
      savingAssignments = false;
      refresh();
    }
  }
  function bind() {
    const dialog = document.querySelector("[data-crm-settings-dialog]");
    if (dialog && !dialog.open) dialog.showModal();
    dialog?.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeOverlay();
    });
    document.querySelector("[data-crm-settings-open-locations]")?.addEventListener("click", () => {
      if (!isAdmin() || !(state.restaurantNeeds || []).includes("crm")) return;
      view = "locations";
      refresh();
    });
    document.querySelector("[data-crm-settings-close]")?.addEventListener("click", closeOverlay);
    document.querySelector("[data-crm-settings-save]")?.addEventListener("click", () => {
      void saveConfiguration();
    });
    document.querySelectorAll("[data-crm-settings-manage-location]").forEach((button) => button.addEventListener("click", () => {
      if (!isAdmin()) return;
      const location = (getLocations() || []).find((item) => item.id === button.dataset.crmSettingsManageLocation);
      if (!location) return;
      selectedLocationId = location.id;
      view = "location";
      void loadLocation(location, { refreshPending: true });
    }));
    document.querySelector("[data-crm-settings-back-locations]")?.addEventListener("click", () => {
      view = "locations";
      selectedLocationId = "";
      refresh();
    });
    document.querySelectorAll("[data-crm-settings-connect]").forEach((button) => button.addEventListener("click", () => {
      void startConnection(button.dataset.crmSettingsLocation, button.dataset.crmSettingsConnect);
    }));
    document.querySelectorAll("[data-crm-settings-account-location]").forEach((select) => select.addEventListener("change", () => {
      stageAssignment(select.dataset.crmSettingsSource, select.dataset.crmSettingsAccountLocation, select.value);
    }));
  }
  return { load, render, bind };
}
