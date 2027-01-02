export default function createCashier({ state, supabase, render: rerender, esc, money, verifyPassword, toast, getLocations = () => [], getSelectedLocationId = () => "", onCashClosed = () => {} }) {
  let cashStatusTimer = null;
  let cashTransactionsTimer = null;
  let cashTableScrollLeft = 0;
  let cashTableScrollTop = 0;
  let cashTableScrollActive = false;
  let pendingCashRerender = false;
  let pendingCashRowsUpdate = false;
  let cashScrollSettleTimer = null;
  const data = {
    session: { is_open: false },
    busy: false,
    transactions: [],
    loadingTransactions: false,
    transactionError: "",
    transactionsLoaded: false,
    transactionsHaveSnapshot: false,
    transactionsLocationId: "",
    shareSelection: new Set(),
    locationId: "",
    activityDate: "",
    availableDates: [],
    locationStates: [],
    locationStatesError: "",
    loadingStates: false,
  };

  const locations = () => Array.isArray(getLocations()) ? getLocations() : [];
  const canShareDeliveryIncome = () => state.cashView !== "courier" && (state.roleKeys || []).some((key) => ["admin", "cashier"].includes(key));
  const selectedLocationId = () => state.page !== "cash"
    ? getSelectedLocationId() || state.locationId || locations()[0]?.id || ""
    : (state.cashView === "courier" ? state.cashLocationId : data.locationId) || state.locationId || getSelectedLocationId() || locations()[0]?.id || "";

  function rerenderCashAware() {
    if (state.page === "cash" && cashTableScrollActive) {
      pendingCashRerender = true;
      return;
    }
    const tableWrap = state.page === "cash" ? document.querySelector(".cash-table-wrap") : null;
    if (tableWrap) {
      cashTableScrollLeft = tableWrap.scrollLeft;
      cashTableScrollTop = tableWrap.scrollTop;
    }
    rerender();
    if (tableWrap) {
      window.requestAnimationFrame(() => {
        const nextWrap = document.querySelector(".cash-table-wrap");
        if (!nextWrap) return;
        nextWrap.scrollTo({ left: cashTableScrollLeft, top: cashTableScrollTop, behavior: "instant" });
      });
    }
  }

  function bindCashTableScroll() {
    const tableWrap = document.querySelector(".cash-table-wrap");
    if (!tableWrap || tableWrap.dataset.cashScrollBound === "true") return;
    tableWrap.dataset.cashScrollBound = "true";
    tableWrap.addEventListener("change", (event) => {
      const checkbox = event.target.closest("[data-cash-share-select]");
      if (!checkbox) return;
      if (checkbox.checked) data.shareSelection.add(checkbox.dataset.cashShareSelect);
      else data.shareSelection.delete(checkbox.dataset.cashShareSelect);
      updateShareButton();
    });
    tableWrap.addEventListener("click", (event) => {
      const button = event.target.closest("[data-cash-unshare]");
      if (button) void unshareCashIncome(button.dataset.cashUnshare);
      const returnButton = event.target.closest("[data-cash-return-share]");
      if (returnButton) void returnSharedCashIncome(returnButton.dataset.cashReturnShare);
    });
    const settle = () => {
      cashTableScrollActive = false;
      if (pendingCashRerender) {
        pendingCashRerender = false;
        rerenderCashAware();
      } else if (pendingCashRowsUpdate) {
        pendingCashRowsUpdate = false;
        updateTransactionDom();
      }
    };
    tableWrap.addEventListener("scroll", (event) => {
      cashTableScrollLeft = event.currentTarget.scrollLeft;
      cashTableScrollTop = event.currentTarget.scrollTop;
      cashTableScrollActive = true;
      window.clearTimeout(cashScrollSettleTimer);
      cashScrollSettleTimer = window.setTimeout(settle, 220);
    }, { passive: true });
    tableWrap.addEventListener("scrollend", () => {
      window.clearTimeout(cashScrollSettleTimer);
      settle();
    }, { passive: true });
  }

  function formatTimestamp(value) {
    if (!value) return "—";
    return new Intl.DateTimeFormat("es-PE", {
      timeZone: "America/Lima",
      dateStyle: "short",
      timeStyle: "medium",
    }).format(new Date(value));
  }

  function todayLima() {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  }

  function formatCashDate(value = data.activityDate || todayLima()) {
    if (!value) return "Hoy";
    return new Intl.DateTimeFormat("es-PE", { timeZone: "UTC", dateStyle: "full" }).format(new Date(`${value}T00:00:00Z`));
  }

  function cajaIcon() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="14" rx="2"/><path d="M7 6V4h10v2M3 11h18M7 15h4"/><circle cx="17" cy="15" r="1.5"/></svg>';
  }

  function ordersIcon() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.5h8l4 4V20a1 1 0 0 1-1 1H7a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2Z"/><path d="M15 3.5v5h4M9 12h6M9 16h6"/></svg>';
  }

  function headerButton() {
    const returning = state.page === "cash";
    if (returning && state.cashView === "courier") return `<button type="button" class="circular-on-header cash-header-button" id="cash-nav" aria-label="Volver a Servicio de Delivery" title="Servicio de Delivery">${ordersIcon()}</button>`;
    return `<button type="button" class="circular-on-header cash-header-button" id="cash-nav" aria-label="${returning ? "Volver al flujo de pedidos" : "Abrir Caja"}" title="${returning ? "Flujo de pedidos" : "Caja"}">${returning ? ordersIcon() : cajaIcon()}</button>`;
  }

  function render() {
    const session = data.session || { is_open: false };
    const isOpen = Boolean(session.is_open);
    const isAdmin = state.roleKey === "admin" || state.role === "Administrador";
    const courierView = state.cashView === "courier";
    const locationControl = isAdmin
      ? `<label class="cash-location-select"><span>Sede</span><select id="cash-location-select">${locations().map((location) => { const current = data.locationStates.find((row) => row.location_id === location.id); const status = current?.cash_is_open ? " · Caja abierta" : current?.shift_running ? " · Turno activo, caja cerrada" : " · Sin turno"; return `<option value="${esc(location.id)}" ${location.id === selectedLocationId() ? "selected" : ""}>${esc(location.name + status)}</option>`; }).join("")}</select></label>`
      : `<span class="cash-location-label">${esc(session.location_name || state.site || "Sede")}</span>`;
    const dateControl = isAdmin
      ? `<button type="button" class="cash-date-trigger" id="cash-open-date" aria-label="Elegir fecha de transacciones"><span>Fecha</span><strong>${esc(formatCashDate())}</strong><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M7.5 3.5v3M16.5 3.5v3M3.5 9.5h17"/></svg></button>`
      : `<span class="cash-date-label">${esc(formatCashDate(todayLima()))}</span>`;
    return `<section class="cash-page">
      <section class="cash-overview ${isOpen ? "is-open" : "is-closed"} ${courierView ? "cash-courier-overview" : ""}">
        <div class="cash-overview-name"><strong>${courierView ? "Cobro Delivery" : "Caja"}</strong>${locationControl}<span class="cash-state-pill">${isOpen ? `ABIERTA · TURNO ${Number(session.shift_number) || 1}` : "CAJA CERRADA"}</span></div>
        ${courierView ? '<p class="meta">Misma Caja y turno de la sede. Aquí ves tus movimientos y los que Caja te compartió para asociarlos a pedidos.</p>' : ""}
        ${isOpen ? `${courierView ? "" : `<div class="cash-summary"><article><span>Total entre todos los métodos</span><strong>${money(session.sales_total)}</strong></article><article><span>Inicio de caja</span><strong>${esc(formatTimestamp(session.opened_at))}</strong></article></div><button type="button" class="btn secondary cash-close-button" id="close-cash" ${data.busy ? "disabled" : ""}>Cerrar caja</button>`}` : courierView ? '<p class="inline-error" role="alert">La Caja de tu sede está cerrada. Puedes usar Cobro Delivery cuando el cajero abra el turno.</p>' : `<button type="button" class="btn primary cash-open-button" id="start-cash" ${data.busy ? "disabled" : ""}>Abrir</button>`}
      </section>
      <section class="panel cash-transactions-panel"><div class="panel-head"><div><div class="panel-title">${courierView ? "Mis movimientos" : "Transacciones"}</div><div class="meta">${courierView ? "Movimientos propios y los que Caja te compartió para este turno." : `Movimientos de ${esc(locations().find((location) => location.id === selectedLocationId())?.name || state.site || "esta sede")}.`}</div></div><div class="cash-transaction-actions">${courierView ? "" : dateControl}${canShareDeliveryIncome() ? `<button type="button" class="btn secondary cash-share-button" id="share-cash-incomes" ${!isOpen || !data.shareSelection.size || data.busy ? "disabled" : ""}>Compartir seleccionados${data.shareSelection.size ? ` · ${data.shareSelection.size}` : ""}</button>` : ""}<span class="cash-count">${data.transactions.length}</span><button type="button" class="btn secondary cash-refresh-button" id="refresh-cash-transactions" aria-label="Actualizar transacciones" title="Actualizar transacciones">↻</button><button type="button" class="btn primary" id="create-cash-transaction" ${!isOpen || data.busy ? "disabled" : ""}>Registrar movimiento</button></div></div>
        <div class="cash-table-wrap"><table class="cash-transactions-table"><thead><tr>${canShareDeliveryIncome() ? "<th>Compartir</th>" : ""}<th>Fecha y hora</th><th>Tipo</th><th>Detalle</th><th>Sede</th><th>Pedido</th><th>Registrado por</th><th class="numeric">Importe</th></tr></thead><tbody id="cash-transactions-body">${renderRows()}</tbody></table></div>
      </section>
    </section>`;
  }

  function renderRows() {
    const canShare = canShareDeliveryIncome();
    const colspan = canShare ? 8 : 7;
    if (data.transactionError && !data.transactionsHaveSnapshot) return `<tr><td class="cash-table-message error" colspan="${colspan}">${esc(data.transactionError)}</td></tr>`;
    if (!data.transactions.length) return `<tr><td class="cash-table-message" colspan="${colspan}"><strong>Aún no hay transacciones para mostrar</strong><span>Los pagos registrados al pagar pedidos aparecerán aquí.</span></td></tr>`;
    return data.transactions.map((tx) => {
      const types = { order_payment: "Pago de pedido", income: "Ingreso", expense: "Egreso", refund: "Devolución", manual: "Pago manual", provider: "Pago automático" };
      const typeLabel = types[tx.transaction_type] || "Transacción";
      const methodLabel = tx.payment_method_label || tx.payment_method_key || "—";
      const signed = tx.direction === "out" ? -Number(tx.amount) : Number(tx.amount);
      const locationLabel = tx.link_status === "pending" ? "Pendiente de vincular"
        : tx.link_status === "linked" ? `Vinculado · ${tx.location_name || "sede"}`
          : tx.location_name || "—";
      const providerReference = tx.provider_transaction_id
        ? `<small class="cash-provider-reference">ID Culqi: ${esc(tx.provider_transaction_id)}</small>` : "";
      const shareAction = !canShare ? "" : tx.share_eligible
        ? `<td><label class="cash-share-select"><input type="checkbox" data-cash-share-select="${esc(tx.id)}" ${data.shareSelection.has(tx.id) ? "checked" : ""} aria-label="Seleccionar ingreso de ${money(tx.amount)} para compartir"><span>Enviar</span></label></td>`
        : `<td>${tx.shared_courier_id ? `<span class="cash-shared-label">Con ${esc(tx.shared_courier_name || "repartidor")}</span>${!tx.paid_order_id && data.session?.is_open && tx.cash_session_id === data.session.id ? `<button type="button" class="cash-unshare-button" data-cash-unshare="${esc(tx.id)}" aria-label="Quitar movimiento compartido">Quitar</button>` : ""}` : "—"}</td>`;
      const sharedNote = tx.shared_by_cashier ? `<small class="cash-shared-source">Compartido por ${esc(tx.shared_by_name || "Caja")}</small>` : "";
      const returnShare = state.cashView === "courier" && tx.shared_by_cashier && !tx.paid_order_id
        ? `<button type="button" class="cash-return-share-button" data-cash-return-share="${esc(tx.id)}">Devolver a Caja principal</button>` : "";
      return `<tr>${shareAction}<td>${esc(formatTimestamp(tx.occurred_at))}</td><td><span class="cash-type-pill ${tx.direction === "out" ? "out" : "in"}">${esc(typeLabel)}</span></td><td>${esc(methodLabel)}${tx.payment_mode ? ` · ${esc(tx.payment_mode === "automatic" ? "Automático" : "Manual")}` : ""}${providerReference}${sharedNote}${returnShare}</td><td>${esc(locationLabel)}</td><td>${tx.paid_order_id ? `<span title="${esc(tx.paid_order_id)}">${esc(String(tx.paid_order_id).slice(0, 8))}</span>` : "—"}</td><td>${esc(tx.operator_name_snapshot || "—")}</td><td class="numeric ${signed < 0 ? "negative" : ""}">${money(signed)}</td></tr>`;
    }).join("");
  }

  function updateTransactionDom() {
    const body = document.querySelector("#cash-transactions-body");
    const rows = renderRows();
    if (body && body.innerHTML !== rows) {
      if (cashTableScrollActive) {
        pendingCashRowsUpdate = true;
        return;
      }
      const tableWrap = body.closest(".cash-table-wrap");
      if (tableWrap) {
        cashTableScrollLeft = tableWrap.scrollLeft;
        cashTableScrollTop = tableWrap.scrollTop;
      }
      body.innerHTML = rows;
      if (tableWrap) {
        window.requestAnimationFrame(() => {
          if (!tableWrap.isConnected) return;
          tableWrap.scrollTo({ left: cashTableScrollLeft, top: cashTableScrollTop, behavior: "instant" });
        });
      }
    }
    const count = document.querySelector(".cash-count");
    const nextCount = String(data.transactions.length);
    if (count && count.textContent !== nextCount) count.textContent = nextCount;
  }

  function updateCashOverviewDom() {
    const overview = document.querySelector(".cash-overview");
    if (!overview) return;
    const isOpen = Boolean(data.session?.is_open);
    overview.classList.toggle("is-open", isOpen);
    overview.classList.toggle("is-closed", !isOpen);
    const pill = overview.querySelector(".cash-state-pill");
    if (pill) pill.textContent = isOpen ? `ABIERTA · TURNO ${Number(data.session.shift_number) || 1}` : "CAJA CERRADA";
    const summary = overview.querySelector(".cash-summary");
    if (summary) {
      const values = summary.querySelectorAll("article strong");
      if (values[0]) values[0].textContent = money(data.session.sales_total);
      if (values[1]) values[1].textContent = formatTimestamp(data.session.opened_at);
    }
  }

  function explainCashError(error) {
    const message = String(error?.message || error || "");
    if (message.includes("cash_session_closed")) return "La caja está cerrada. Si eres cajero, abre la caja. Si el problema persiste, comunícate con tu cajero.";
    if (message.includes("cash_session_already_open")) return "La caja ya está abierta en esta sede.";
    if (message.includes("cash_opening_amount_invalid")) return "Ingresa un monto inicial válido.";
    if (message.includes("cash_location_required")) return "Selecciona una sede para consultar su Caja.";
    if (message.includes("cash_location_invalid")) return "La sede seleccionada no está disponible.";
    if (message.includes("cash_location_forbidden")) return "No tienes permiso para operar la Caja de esa sede.";
    if (message.includes("cash_location_schedule_unconfigured")) return "Configura al menos un día abierto con un horario válido para poder abrir la Caja.";
    if (message.includes("cash_location_schedule_invalid") || message.includes("location_schedule_invalid")) return "El horario de esta sede tiene días abiertos incompletos o periodos que se cruzan. Corrígelo antes de abrir la Caja.";
    if (message.includes("cash_outside_location_hours")) return "Solo puedes abrir la Caja dentro del horario vigente de esta sede.";
    if (message.includes("salon_tables_required")) return "Configura al menos una mesa en Salón antes de tomar pedidos.";
    if (message.includes("cash_permission_denied") || message.includes("cash_transactions_permission_denied")) return "Tu rol no tiene permiso para consultar u operar la Caja.";
    if (message.includes("cash_share_permission_denied")) return "Tu rol no tiene permiso para compartir movimientos con Delivery.";
    if (message.includes("cash_share_courier_unavailable")) return "El repartidor ya no está trabajando en esta sede.";
    if (message.includes("cash_share_transaction_unavailable")) return "El ingreso ya cambió de estado o fue compartido. Actualiza la Caja.";
    if (message.includes("cash_income_not_shared_with_courier")) return "Solo puedes devolver a Caja principal un ingreso que te compartieron.";
    if (message.includes("location_forbidden")) return "No tienes permiso para consultar los movimientos de esa sede.";
    if (message.includes("active_account_required")) return "Tu cuenta no está activa en este restaurante.";
    return message || "No se pudo completar la operación de caja.";
  }

  async function refreshStatus(locationId = selectedLocationId()) {
    if (!supabase) throw new Error("No hay conexión con la base de datos.");
    if (!locationId) throw new Error("cash_location_required");
    const { data: status, error } = state.cashView === "courier"
      ? await supabase.rpc("get_courier_cash_status", { p_location_id: locationId })
      : await supabase.rpc("get_cashier_status", { p_location_id: locationId });
    if (error) throw error;
    const prior = JSON.stringify(data.session);
    data.session = status && typeof status === "object" ? status : { is_open: false };
    state.cashSession = data.session;
    return { ...data.session, _changed: prior !== JSON.stringify(data.session) };
  }

  async function ensureOpen(locationId = selectedLocationId()) {
    let session;
    try { session = await refreshStatus(locationId); }
    catch (error) { throw new Error(explainCashError(error)); }
    if (!session.is_open) throw new Error("cash_session_closed");
    if (session.salon_required && !session.salon_tables_configured) throw new Error("Configura al menos una mesa en Salón antes de tomar pedidos.");
    return session;
  }

  async function loadTransactions(force = false) {
    const requestedLocationId = selectedLocationId();
    if (!supabase || data.loadingTransactions || (data.transactionsLoaded && data.transactionsLocationId === requestedLocationId && !force)) return;
    if (state.cashView === "courier" && !data.session?.is_open) {
      data.transactions = [];
      data.transactionsHaveSnapshot = true;
      data.transactionsLoaded = true;
      data.transactionsLocationId = requestedLocationId;
      updateTransactionDom();
      return;
    }
    const hadSnapshot = data.transactionsHaveSnapshot && data.transactionsLocationId === requestedLocationId;
    data.loadingTransactions = !hadSnapshot;
    data.transactionsLocationId = requestedLocationId;
    if (!hadSnapshot) {
      data.transactionsLoaded = false;
      data.transactionError = "";
      updateTransactionDom();
    }
    try {
      const selectedDate = state.roleKey === "admin" || state.role === "Administrador" ? (data.activityDate || todayLima()) : todayLima();
      const { data: rows, error } = state.cashView === "courier"
        ? await supabase.rpc("list_courier_cash_transactions", { p_location_id: requestedLocationId, p_limit: 500 })
        : await supabase.rpc("list_cash_transactions_for_date", { p_location_id: requestedLocationId || null, p_activity_date: selectedDate, p_limit: 500 });
      if (error) throw error;
      if (selectedLocationId() === requestedLocationId) {
        const nextTransactions = Array.isArray(rows) ? rows : [];
        if (state.cashView !== "courier") {
          const eligibleIds = new Set(nextTransactions.filter((row) => row.share_eligible).map((row) => row.id));
          data.shareSelection = new Set([...data.shareSelection].filter((id) => eligibleIds.has(id)));
        }
        const changed = JSON.stringify(data.transactions) !== JSON.stringify(nextTransactions);
        data.transactions = nextTransactions;
        data.transactionsHaveSnapshot = true;
        if (changed) updateTransactionDom();
        updateShareButton();
      }
    } catch (error) {
      if (selectedLocationId() === requestedLocationId && !hadSnapshot) data.transactionError = explainCashError(error) || "No se pudieron cargar las transacciones.";
    } finally {
      data.transactionsLoaded = selectedLocationId() === requestedLocationId;
      data.loadingTransactions = false;
      if (!data.transactionsLoaded && state.page === "cash") loadTransactions(true);
    }
  }

  async function loadLocationStates() {
    if (!supabase || data.loadingStates) return;
    data.loadingStates = true;
    try {
      const { data: rows, error } = await supabase.rpc("list_cash_location_states", { p_location_id: null });
      if (error) throw error;
      data.locationStates = Array.isArray(rows) ? rows : [];
      data.locationStatesError = "";
    } catch (error) {
      data.locationStates = [];
      data.locationStatesError = explainCashError(error);
    } finally {
      data.loadingStates = false;
    }
  }

  function openDateDialog() {
    if (state.roleKey !== "admin" && state.role !== "Administrador") return;
    const dialog = document.createElement("dialog");
    dialog.className = "password-dialog stats-dialog stats-date-dialog cash-date-dialog";
    let selected = data.activityDate || todayLima();
    let month = selected.slice(0, 7);
    const draw = () => {
      const [year, monthNumber] = month.split("-").map(Number);
      const first = new Date(Date.UTC(year, monthNumber - 1, 1));
      const count = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
      const offset = (first.getUTCDay() + 6) % 7;
      const week = ["L", "M", "X", "J", "V", "S", "D"].map((day) => `<span class="calendar-weekday">${day}</span>`).join("");
      let cells = Array.from({ length: offset }, () => '<span class="calendar-blank"></span>').join("");
      for (let day = 1; day <= count; day += 1) {
        const value = `${year}-${String(monthNumber).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        const available = data.availableDates.includes(value);
        cells += `<button type="button" class="calendar-day ${available ? "is-available" : "is-unavailable"} ${selected === value ? "selected" : ""}" data-cash-date="${value}" ${available ? "" : "disabled"}>${day}</button>`;
      }
      const label = new Intl.DateTimeFormat("es-PE", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00Z`));
      dialog.innerHTML = `<div class="stats-dialog-head"><div><div class="panel-title">Elegir fecha de Caja</div><div class="meta">Solo aparecen fechas con movimientos de esta sede.</div></div><button type="button" class="dialog-close" data-cash-date-close aria-label="Cerrar">×</button></div><div class="stats-calendar"><div class="calendar-top"><button type="button" class="icon" data-cash-month="-1" aria-label="Mes anterior">‹</button><strong>${esc(label)}</strong><button type="button" class="icon" data-cash-month="1" aria-label="Mes siguiente">›</button></div><div class="calendar-grid">${week}${cells}</div><div class="calendar-selection">${esc(formatCashDate(selected))}</div><div class="calendar-legend"><span><i class="unavailable"></i>Sin movimientos</span><span><i class="available"></i>Con movimientos</span><span><i class="chosen"></i>Seleccionada</span></div><div class="dialog-actions"><button type="button" class="btn secondary" data-cash-date-close>Cerrar</button><button type="button" class="btn primary" data-cash-date-save ${data.availableDates.includes(selected) ? "" : "disabled"}>Ver fecha</button></div></div>`;
      dialog.querySelectorAll("[data-cash-date-close]").forEach((button) => button.addEventListener("click", () => dialog.close()));
      dialog.querySelectorAll("[data-cash-month]").forEach((button) => button.addEventListener("click", () => {
        const next = new Date(`${month}-01T00:00:00Z`);
        next.setUTCMonth(next.getUTCMonth() + Number(button.dataset.cashMonth));
        month = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
        draw();
      }));
      dialog.querySelectorAll("[data-cash-date]").forEach((button) => button.addEventListener("click", () => { selected = button.dataset.cashDate; draw(); }));
      dialog.querySelector("[data-cash-date-save]")?.addEventListener("click", async () => {
        if (!data.availableDates.includes(selected)) return;
        data.activityDate = selected;
        dialog.close();
        data.transactionsLoaded = false;
        data.transactionsHaveSnapshot = false;
        await loadTransactions(true);
        rerenderCashAware();
      });
    };
    draw();
    document.body.appendChild(dialog);
    dialog.showModal();
    dialog.addEventListener("close", () => dialog.remove());
  }

  async function loadAvailableDates() {
    const locationId = selectedLocationId();
    const { data: rows, error } = await supabase.rpc("list_cash_transaction_dates", { p_location_id: locationId || null });
    if (error) throw error;
    data.availableDates = (rows || []).map((row) => row.activity_date).filter(Boolean).sort();
    const today = todayLima();
    if (!data.activityDate) data.activityDate = data.availableDates.includes(today) ? today : (data.availableDates.at(-1) || today);
  }

  async function manualTransactionDialog({ locationId = selectedLocationId(), fromDelivery = false, onRecorded = null } = {}) {
    if (fromDelivery) {
      try { await ensureOpen(locationId); } catch (error) { toast(explainCashError(error)); return; }
    } else if (!data.session?.is_open) return;
    const [{ data: rows, error }, { data: locationRows, error: locationError }] = await Promise.all([
      supabase.from("restaurant_payment_methods")
        .select("method_key,enabled,manual_enabled")
        .eq("restaurant_id", state.restaurantId)
        .eq("enabled", true)
        .eq("manual_enabled", true),
      supabase.from("restaurant_payment_method_locations")
        .select("method_key,location_id")
        .eq("restaurant_id", state.restaurantId)
        .eq("location_id", locationId),
    ]);
    if (error || locationError) { const cause = error || locationError; toast(cause.message || "No se pudieron cargar los métodos manuales."); return; }
    const labels = { cash: "Efectivo", yape: "Yape", plin: "Plin" };
    const availableKeys = new Set((locationRows || []).map((row) => row.method_key));
    const methods = (rows || []).filter((row) => ["cash", "yape", "plin"].includes(row.method_key) && (row.method_key === "cash" || availableKeys.has(row.method_key)));
    if (!methods.some((row) => row.method_key === "cash")) methods.unshift({ method_key: "cash" });
    const d = document.createElement("dialog");
    d.className = "cash-action-dialog cash-transaction-dialog";
    d.innerHTML = `<form method="dialog"><div class="cash-dialog-head"><div><div class="panel-title">Registrar transacción</div><p class="meta">Agrega un ingreso o egreso manual a la Caja de esta sede y turno.</p></div><button type="button" class="dialog-close" data-cash-close aria-label="Cerrar">×</button></div><div class="cash-direction-options"><label><input type="radio" name="direction" value="in" checked><span>Ingreso</span></label><label><input type="radio" name="direction" value="out"><span>Egreso</span></label></div><label class="field">Método manual<select name="method">${methods.map((row) => `<option value="${esc(row.method_key)}">${esc(labels[row.method_key] || row.method_key)}</option>`).join("")}</select></label><label class="field">Importe (S/)<input name="amount" type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="0.00" required></label><label class="field">Nota <span class="meta">(opcional)</span><input name="note" maxlength="160" placeholder="Ej. compra de insumos"></label><p class="cash-dialog-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cash-close>Cancelar</button><button type="submit" class="btn primary" data-cash-confirm>Registrar</button></div></form>`;
    document.body.appendChild(d);
    d.showModal();
    d.querySelectorAll("[data-cash-close]").forEach((button) => button.addEventListener("click", () => d.close()));
    const requestId = crypto.randomUUID();
    d.querySelector("form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = d.querySelector("[data-cash-confirm]");
      const errorBox = d.querySelector(".cash-dialog-error");
      const form = new FormData(event.currentTarget);
      const amount = Number(form.get("amount"));
      if (!Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) !== amount * 100) {
        errorBox.textContent = "Ingresa un importe válido con hasta dos decimales.";
        return;
      }
      button.disabled = true;
      errorBox.textContent = "";
      try {
        const { error: createError } = await supabase.rpc(state.cashView === "courier" ? "create_courier_cash_transaction" : "create_manual_cash_transaction", {
          p_location_id: locationId,
          p_direction: String(form.get("direction")),
          p_payment_method_key: String(form.get("method")),
          p_amount: amount,
          p_note: String(form.get("note") || "").trim() || null,
          p_request_id: requestId,
        });
        if (createError) throw createError;
        if (!fromDelivery) await Promise.all([refreshStatus(), loadAvailableDates(), loadTransactions(true)]);
        d.close();
        toast("Transacción registrada.");
        if (fromDelivery && typeof onRecorded === "function") await onRecorded();
        if (!fromDelivery) rerenderCashAware();
      } catch (cause) {
        const message = String(cause?.message || "");
        errorBox.textContent = message.includes("cash_session_closed")
          ? "La caja se cerró. Actualiza el estado antes de registrar otra transacción."
          : message.includes("cash_manual_method_disabled")
            ? "Ese método ya no está habilitado para registros manuales."
            : message.includes("cash_manual_method_unavailable_at_location")
              ? "Ese método no está habilitado para esta sede. Actualiza Configuración y vuelve a intentar."
            : message.includes("cash_permission_denied")
              ? "Tu rol no tiene permiso para registrar transacciones de Caja."
              : message || "No se pudo registrar la transacción.";
        button.disabled = false;
      }
    });
    d.addEventListener("close", () => d.remove());
  }

  function dialog({ closing = false } = {}) {
    const d = document.createElement("dialog");
    d.className = "cash-action-dialog";
    d.innerHTML = `<form method="dialog"><div class="cash-dialog-head"><div><div class="panel-title">${closing ? "Cerrar caja" : "Abrir caja"}</div><p class="meta">${closing ? "Confirma el cierre con tu contraseña." : "Ingresa tu contraseña y el fondo inicial."}</p></div><button type="button" class="dialog-close" data-cash-close aria-label="Cerrar">×</button></div>${closing ? '<label class="field">Contraseña<input name="password" type="password" autocomplete="current-password" required></label>' : '<label class="field">Monto al iniciar (S/)<input name="opening-amount" type="number" min="0" step="0.01" inputmode="decimal" value="0.00" required></label><label class="field">Contraseña<input name="password" type="password" autocomplete="current-password" required></label>'}<p class="cash-dialog-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cash-close>Cancelar</button><button type="submit" class="btn primary" data-cash-confirm>${closing ? "Confirmar cierre" : "Abrir caja"}</button></div></form>`;
    document.body.appendChild(d);
    d.showModal();
    d.querySelectorAll("[data-cash-close]").forEach((button) => button.addEventListener("click", () => d.close()));
    d.querySelector("form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = d.querySelector("[data-cash-confirm]");
      const error = d.querySelector(".cash-dialog-error");
      const form = new FormData(event.currentTarget);
      const password = String(form.get("password") || "");
      error.textContent = "";
      const openingAmount = closing ? null : Number(form.get("opening-amount"));
      if (!password) { error.textContent = "Ingresa tu contraseña."; return; }
      if (!closing && (!Number.isFinite(openingAmount) || openingAmount < 0)) { error.textContent = "Ingresa un monto inicial válido."; return; }
      button.disabled = true;
      data.busy = true;
      try {
        await verifyPassword(password);
        if (closing) {
          const { error: closeError } = await supabase.rpc("close_cash_session", { p_location_id: selectedLocationId() });
          if (closeError) throw closeError;
          await onCashClosed();
          toast("Caja cerrada.");
        } else {
          const { error: openError } = await supabase.rpc("open_cash_session", { p_opening_amount: openingAmount, p_location_id: selectedLocationId() });
          if (openError) throw openError;
          toast("Caja abierta.");
        }
        await refreshStatus();
        await Promise.all([loadLocationStates(), loadAvailableDates()]);
        await loadTransactions(true);
        d.close();
        data.busy = false;
        rerenderCashAware();
      } catch (cause) {
        error.textContent = cause?.message && !cause.message.includes("cash_") && !cause.message.includes("active_account_required")
          ? cause.message
          : explainCashError(cause);
        button.disabled = false;
      } finally {
        data.busy = false;
      }
    });
    d.addEventListener("close", () => d.remove());
  }

  function updateShareButton() {
    const button = document.getElementById("share-cash-incomes");
    if (!button) return;
    const count = data.shareSelection.size;
    button.textContent = `Compartir seleccionados${count ? ` · ${count}` : ""}`;
    button.disabled = !data.session?.is_open || !count || data.busy;
  }

  async function shareSelectedCashIncomes() {
    if (!canShareDeliveryIncome() || !data.session?.is_open) return;
    const ids = [...data.shareSelection].filter((id) => data.transactions.some((tx) => tx.id === id && tx.share_eligible));
    if (!ids.length) { toast("Selecciona un ingreso manual libre de esta caja y turno."); return; }
    const locationId = selectedLocationId();
    const { data: couriers, error } = await supabase.rpc("list_cash_location_couriers", { p_location_id: locationId });
    if (error) { toast(explainCashError(error) || "No se pudieron cargar los repartidores de esta sede."); return; }
    if (!Array.isArray(couriers) || !couriers.length) { toast("No hay un repartidor trabajando en esta sede para recibir el movimiento."); return; }

    const dialog = document.createElement("dialog");
    dialog.className = "password-dialog cash-share-dialog";
    dialog.innerHTML = `<form method="dialog"><div class="cash-payment-head"><div><div class="panel-title">Compartir con repartidor</div><p class="meta">El repartidor verá estos ingresos en Cobro Delivery y podrá asociarlos a un pedido de esta sede y turno.</p></div><button type="button" class="dialog-close" data-cash-share-close aria-label="Cerrar">×</button></div><p class="cash-share-summary">${ids.length} ${ids.length === 1 ? "movimiento seleccionado" : "movimientos seleccionados"}</p><label class="cash-share-field"><span>Repartidor trabajando en esta sede</span><select required data-cash-share-courier><option value="">Selecciona un repartidor</option>${couriers.map((courier) => `<option value="${esc(courier.auth_user_id)}">${esc(courier.display_name || "Repartidor")}</option>`).join("")}</select></label><p class="password-error" data-cash-share-error role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cash-share-close>Volver</button><button type="submit" class="btn primary" data-cash-share-confirm disabled>Compartir movimiento</button></div></form>`;
    dialog.querySelectorAll("[data-cash-share-close]").forEach((button) => button.addEventListener("click", () => dialog.close()));
    dialog.querySelector("[data-cash-share-courier]").addEventListener("change", (event) => {
      dialog.querySelector("[data-cash-share-confirm]").disabled = !event.target.value;
    });
    dialog.querySelector("form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const courierId = dialog.querySelector("[data-cash-share-courier]").value;
      const confirmButton = dialog.querySelector("[data-cash-share-confirm]");
      const errorBox = dialog.querySelector("[data-cash-share-error]");
      if (!courierId) return;
      confirmButton.disabled = true;
      errorBox.textContent = "";
      try {
        const { error: shareError } = await supabase.rpc("share_cash_income_movements", {
          p_location_id: locationId, p_courier_auth_user_id: courierId, p_transaction_ids: ids,
        });
        if (shareError) throw shareError;
        data.shareSelection.clear();
        dialog.close();
        toast("Movimiento compartido con el repartidor.");
        await loadTransactions(true);
        rerenderCashAware();
      } catch (cause) {
        errorBox.textContent = cause?.message?.includes("cash_share_courier_unavailable")
          ? "Ese repartidor ya no está trabajando en esta sede. Actualiza y vuelve a elegir."
          : cause?.message?.includes("cash_share_transaction_unavailable")
            ? "Uno de los movimientos ya se usó o cambió de turno. Actualiza la Caja y vuelve a seleccionarlo."
            : explainCashError(cause) || "No se pudo compartir el movimiento.";
        confirmButton.disabled = false;
      }
    });
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    document.body.appendChild(dialog);
    dialog.showModal();
  }

  async function unshareCashIncome(transactionId) {
    if (!canShareDeliveryIncome() || !data.session?.is_open) return;
    if (!window.confirm("¿Quitar este movimiento de la vista del repartidor?")) return;
    const { error } = await supabase.rpc("revoke_cash_income_share", {
      p_transaction_id: transactionId, p_location_id: selectedLocationId(),
    });
    if (error) {
      toast(error.message?.includes("cash_share_already_used")
        ? "El movimiento ya está asociado a un pedido y no se puede retirar."
        : explainCashError(error) || "No se pudo quitar el movimiento compartido.");
      return;
    }
    await loadTransactions(true);
    rerenderCashAware();
  }

  async function returnSharedCashIncome(transactionId) {
    if (state.cashView !== "courier" || !data.session?.is_open) return;
    if (!window.confirm("¿Devolver este ingreso compartido a Caja principal? Luego podrá usarse en Flujo de pedidos.")) return;
    const { error } = await supabase.rpc("return_shared_cash_income_to_main", { p_transaction_id: transactionId });
    if (error) {
      toast(error.message?.includes("cash_share_already_used")
        ? "El movimiento ya está asociado a un pedido y no se puede devolver."
        : explainCashError(error) || "No se pudo devolver el movimiento a Caja principal.");
      return;
    }
    toast("Movimiento devuelto a Caja principal.");
    await loadTransactions(true);
    rerenderCashAware();
  }

  function bind() {
    bindCashTableScroll();
    if (!cashStatusTimer) {
      const refreshVisibleCash = async () => {
        if (state.page !== "cash" || document.hidden) return;
        try {
          const wasOpen = Boolean(data.session?.is_open);
          const before = JSON.stringify([data.session, data.locationStates]);
          await Promise.all([refreshStatus(), ...(state.cashView === "courier" ? [] : [loadLocationStates(), loadAvailableDates()])]);
          const status = { _changed: before !== JSON.stringify([data.session, data.locationStates]) };
          if (status._changed) {
            await loadTransactions(true);
            if (wasOpen !== Boolean(data.session?.is_open)) rerenderCashAware();
            else updateCashOverviewDom();
          }
        } catch (error) {
          data.transactionError = explainCashError(error);
        }
      };
      cashStatusTimer = window.setInterval(refreshVisibleCash, 15_000);
      document.addEventListener("visibilitychange", refreshVisibleCash);
    }
    if (!cashTransactionsTimer) {
      cashTransactionsTimer = window.setInterval(() => {
        if (state.page === "cash" && !document.hidden) void loadTransactions(true);
      }, 5_000);
      document.addEventListener("visibilitychange", () => {
        if (state.page === "cash" && !document.hidden) void loadTransactions(true);
      });
    }
    document.querySelector("#cash-location-select")?.addEventListener("change", async (event) => {
      data.locationId = event.target.value;
      data.activityDate = "";
      data.transactionsLoaded = false;
      data.transactionsHaveSnapshot = false;
      data.transactionError = "";
      try { await Promise.all([refreshStatus(), ...(state.cashView === "courier" ? [] : [loadLocationStates(), loadAvailableDates()])]); await loadTransactions(true); }
      catch (error) { data.transactionError = explainCashError(error); }
      rerenderCashAware();
    });
    document.querySelector("#cash-open-date")?.addEventListener("click", () => openDateDialog());
    document.querySelector("#start-cash")?.addEventListener("click", () => dialog());
    document.querySelector("#close-cash")?.addEventListener("click", () => dialog({ closing: true }));
    document.querySelector("#create-cash-transaction")?.addEventListener("click", () => manualTransactionDialog());
    document.querySelector("#share-cash-incomes")?.addEventListener("click", () => void shareSelectedCashIncomes());
    document.querySelector("#refresh-cash-transactions")?.addEventListener("click", async () => {
      const button = document.querySelector("#refresh-cash-transactions");
      if (button) button.disabled = true;
      try { await Promise.all([refreshStatus(), ...(state.cashView === "courier" ? [] : [loadLocationStates(), loadAvailableDates()])]); await loadTransactions(true); }
      catch (error) { data.transactionError = explainCashError(error); }
      finally { if (button) button.disabled = false; }
      rerenderCashAware();
    });
    Promise.all([refreshStatus().catch((error) => { data.transactionError = explainCashError(error); return { _changed: false }; }), ...(state.cashView === "courier" ? [] : [loadLocationStates(), loadAvailableDates().catch((error) => { data.transactionError = explainCashError(error); })])])
      .then(() => loadTransactions(true))
      .then(() => { if (state.page === "cash") rerenderCashAware(); });
  }

  function prepareLocation() {
    const nextLocationId = (state.cashView === "courier" ? state.cashLocationId : "") || getSelectedLocationId() || state.locationId || locations()[0]?.id || "";
    data.transactionsLoaded = false;
    if (state.cashView === "courier" || data.locationId !== nextLocationId) data.shareSelection.clear();
    if (data.locationId !== nextLocationId) {
      data.transactions = [];
      data.transactionError = "";
      data.transactionsHaveSnapshot = false;
    }
    data.locationId = nextLocationId;
    if (state.cashView === "courier") state.cashLocationId = nextLocationId;
    return data.locationId;
  }

  function reset() {
    data.session = { is_open: false };
    data.locationId = "";
    state.cashSession = null;
    data.busy = false;
    data.transactions = [];
    data.shareSelection.clear();
    data.loadingTransactions = false;
    data.transactionError = "";
    data.transactionsLoaded = false;
    data.transactionsLocationId = "";
    data.activityDate = "";
    data.availableDates = [];
    data.locationStates = [];
    data.locationStatesError = "";
  }

  return { headerButton, render, bind, reset, ensureOpen, refreshStatus, prepareLocation, manualTransactionDialog };
}
