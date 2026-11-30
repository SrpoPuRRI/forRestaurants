export default function createCashier({ state, supabase, render: rerender, esc, money, verifyPassword, toast, getLocations = () => [], getSelectedLocationId = () => "", onCashClosed = () => {} }) {
  const data = {
    session: { is_open: false },
    busy: false,
    transactions: [],
    loadingTransactions: false,
    transactionError: "",
    transactionsLoaded: false,
    locationId: "",
  };

  const locations = () => Array.isArray(getLocations()) ? getLocations() : [];
  const selectedLocationId = () => state.page !== "cash"
    ? getSelectedLocationId() || state.locationId || locations()[0]?.id || ""
    : data.locationId || state.locationId || getSelectedLocationId() || locations()[0]?.id || "";

  function formatTimestamp(value) {
    if (!value) return "—";
    return new Intl.DateTimeFormat("es-PE", {
      timeZone: "America/Lima",
      dateStyle: "short",
      timeStyle: "medium",
    }).format(new Date(value));
  }

  function cajaIcon() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="6" width="18" height="14" rx="2"/><path d="M7 6V4h10v2M3 11h18M7 15h4"/><circle cx="17" cy="15" r="1.5"/></svg>';
  }

  function ordersIcon() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.5h8l4 4V20a1 1 0 0 1-1 1H7a2 2 0 0 1-2-2V5.5a2 2 0 0 1 2-2Z"/><path d="M15 3.5v5h4M9 12h6M9 16h6"/></svg>';
  }

  function headerButton() {
    const returning = state.page === "cash";
    return `<button type="button" class="circular-on-header cash-header-button" id="cash-nav" aria-label="${returning ? "Volver al flujo de pedidos" : "Abrir Caja"}" title="${returning ? "Flujo de pedidos" : "Caja"}">${returning ? ordersIcon() : cajaIcon()}</button>`;
  }

  function render() {
    const session = data.session || { is_open: false };
    const isOpen = Boolean(session.is_open);
    const locationControl = state.roleKey === "admin"
      ? `<label class="cash-location-select"><span>Sede</span><select id="cash-location-select">${locations().map((location) => `<option value="${esc(location.id)}" ${location.id === selectedLocationId() ? "selected" : ""}>${esc(location.name)}</option>`).join("")}</select></label>`
      : `<span class="cash-location-label">${esc(session.location_name || state.site || "Sede")}</span>`;
    return `<section class="cash-page">
      <section class="cash-overview ${isOpen ? "is-open" : "is-closed"}">
        <div class="cash-overview-name"><strong>Caja</strong>${locationControl}<span class="cash-state-pill">${isOpen ? `ABIERTA · TURNO ${Number(session.shift_number) || 1}` : "CAJA CERRADA"}</span></div>
        ${isOpen ? `<div class="cash-summary"><article><span>Abierto por</span><strong>${esc(session.opened_by || "—")}</strong></article><article><span>Abierta el</span><strong>${esc(formatTimestamp(session.opened_at))}</strong></article><article><span>Monto al iniciar</span><strong>${money(session.opening_amount)}</strong></article><article><span>Pedidos pagados</span><strong>${money(session.sales_total)}</strong></article><article><span>Movimientos netos</span><strong>${money(session.net_movements)}</strong></article><article><span>Efectivo esperado</span><strong>${money(session.cash_balance)}</strong></article></div><button type="button" class="btn secondary cash-close-button" id="close-cash" ${data.busy ? "disabled" : ""}>Cerrar caja</button>` : `<button type="button" class="btn primary cash-open-button" id="start-cash" ${data.busy ? "disabled" : ""}>Abrir</button>`}
      </section>
      <section class="panel cash-transactions-panel"><div class="panel-head"><div><div class="panel-title">Transacciones</div><div class="meta">Pagos automáticos recibidos y pagos manuales asociados a pedidos.</div></div><div class="cash-transaction-actions"><span class="cash-count">${data.transactions.length}</span><button type="button" class="btn secondary cash-refresh-button" id="refresh-cash-transactions" aria-label="Actualizar transacciones" title="Actualizar transacciones">↻</button><button type="button" class="btn secondary" disabled title="El registro manual desde Caja aún no está habilitado">Registrar pago manual</button></div></div>
        <div class="cash-table-wrap"><table class="cash-transactions-table"><thead><tr><th>Fecha y hora</th><th>Tipo</th><th>Detalle</th><th>Sede</th><th>Pedido</th><th>Registrado por</th><th class="numeric">Importe</th></tr></thead><tbody id="cash-transactions-body">${renderRows()}</tbody></table></div>
      </section>
    </section>`;
  }

  function renderRows() {
    if (data.loadingTransactions) return '<tr><td class="cash-table-message" colspan="7">Cargando transacciones…</td></tr>';
    if (data.transactionError) return `<tr><td class="cash-table-message error" colspan="7">${esc(data.transactionError)}</td></tr>`;
    if (!data.transactions.length) return '<tr><td class="cash-table-message" colspan="7"><span class="cash-empty-mark">↔</span><strong>Aún no hay transacciones para mostrar</strong><span>Los pagos registrados al pagar pedidos aparecerán aquí.</span></td></tr>';
    return data.transactions.map((tx) => {
      const types = { order_payment: "Pago de pedido", income: "Ingreso", expense: "Egreso", refund: "Devolución", manual: "Pago manual", provider: "Pago automático" };
      const typeLabel = types[tx.transaction_type] || "Transacción";
      const methodLabel = tx.payment_method_label || tx.payment_method_key || "—";
      const signed = tx.direction === "out" ? -Number(tx.amount) : Number(tx.amount);
      return `<tr><td>${esc(formatTimestamp(tx.occurred_at))}</td><td><span class="cash-type-pill ${tx.direction === "out" ? "out" : "in"}">${esc(typeLabel)}</span></td><td>${esc(methodLabel)}${tx.payment_mode ? ` · ${esc(tx.payment_mode === "automatic" ? "Automático" : "Manual")}` : ""}</td><td>${esc(tx.location_name || "—")}</td><td>${tx.paid_order_id ? `<span title="${esc(tx.paid_order_id)}">${esc(String(tx.paid_order_id).slice(0, 8))}</span>` : "—"}</td><td>${esc(tx.operator_name_snapshot || "—")}</td><td class="numeric ${signed < 0 ? "negative" : ""}">${money(signed)}</td></tr>`;
    }).join("");
  }

  function updateTransactionDom() {
    const body = document.querySelector("#cash-transactions-body");
    if (body) body.innerHTML = renderRows();
    const count = document.querySelector(".cash-count");
    if (count) count.textContent = String(data.transactions.length);
  }

  function explainCashError(error) {
    const message = String(error?.message || error || "");
    if (message.includes("cash_session_closed")) return "Abre la caja antes de crear o pagar pedidos.";
    if (message.includes("cash_session_already_open")) return "La caja ya está abierta en esta sede.";
    if (message.includes("cash_opening_amount_invalid")) return "Ingresa un monto inicial válido.";
    if (message.includes("cash_location_required")) return "Selecciona una sede para consultar su Caja.";
    if (message.includes("cash_location_invalid")) return "La sede seleccionada no está disponible.";
    if (message.includes("cash_location_forbidden")) return "No tienes permiso para operar la Caja de esa sede.";
    if (message.includes("cash_location_schedule_unconfigured")) return "Configura al menos un día abierto con un horario válido para poder abrir la Caja.";
    if (message.includes("cash_location_schedule_invalid") || message.includes("location_schedule_invalid")) return "El horario de esta sede tiene días abiertos incompletos o periodos que se cruzan. Corrígelo antes de abrir la Caja.";
    if (message.includes("cash_outside_location_hours")) return "Solo puedes abrir la Caja dentro del horario vigente de esta sede.";
    if (message.includes("salon_tables_required")) return "Configura al menos una mesa en Salón antes de tomar pedidos.";
    if (message.includes("cash_permission_denied")) return "Tu rol no tiene permiso para operar la caja.";
    if (message.includes("active_account_required")) return "Tu cuenta no está activa en este restaurante.";
    return message || "No se pudo completar la operación de caja.";
  }

  async function refreshStatus() {
    if (!supabase) throw new Error("No hay conexión con la base de datos.");
    const locationId = selectedLocationId();
    if (!locationId) throw new Error("cash_location_required");
    const { data: status, error } = await supabase.rpc("get_cashier_status", { p_location_id: locationId });
    if (error) throw error;
    const prior = JSON.stringify(data.session);
    data.session = status && typeof status === "object" ? status : { is_open: false };
    state.cashSession = data.session;
    return { ...data.session, _changed: prior !== JSON.stringify(data.session) };
  }

  async function ensureOpen() {
    let session;
    try { session = await refreshStatus(); }
    catch (error) { throw new Error(explainCashError(error)); }
    if (!session.is_open) throw new Error("Abre la caja antes de crear o pagar pedidos.");
    if (session.salon_required && !session.salon_tables_configured) throw new Error("Configura al menos una mesa en Salón antes de tomar pedidos.");
    return session;
  }

  async function loadTransactions(force = false) {
    if (!supabase || data.loadingTransactions || (data.transactionsLoaded && !force)) return;
    data.transactionsLoaded = false;
    data.loadingTransactions = true;
    data.transactionError = "";
    updateTransactionDom();
    try {
      const { data: rows, error } = await supabase.rpc("list_cash_transactions", {
        p_location_id: selectedLocationId() || null,
        p_limit: 100,
      });
      if (error) throw error;
      data.transactions = Array.isArray(rows) ? rows : [];
    } catch (error) {
      data.transactionError = error?.message || "No se pudieron cargar las transacciones.";
    } finally {
      data.transactionsLoaded = true;
      data.loadingTransactions = false;
      updateTransactionDom();
    }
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
        await loadTransactions(true);
        d.close();
        data.busy = false;
        rerender();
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

  function bind() {
    document.querySelector("#cash-location-select")?.addEventListener("change", async (event) => {
      data.locationId = event.target.value;
      data.transactionsLoaded = false;
      data.transactionError = "";
      try { await Promise.all([refreshStatus(), loadTransactions(true)]); }
      catch (error) { data.transactionError = explainCashError(error); }
      rerender();
    });
    document.querySelector("#start-cash")?.addEventListener("click", () => dialog());
    document.querySelector("#close-cash")?.addEventListener("click", () => dialog({ closing: true }));
    document.querySelector("#refresh-cash-transactions")?.addEventListener("click", async () => {
      const button = document.querySelector("#refresh-cash-transactions");
      if (button) button.disabled = true;
      try { await Promise.all([refreshStatus(), loadTransactions(true)]); }
      catch (error) { data.transactionError = explainCashError(error); }
      finally { if (button) button.disabled = false; }
      rerender();
    });
    Promise.all([refreshStatus().catch((error) => { data.transactionError = explainCashError(error); return { _changed: false }; }), loadTransactions()]).then(([status]) => {
      if (state.page === "cash" && status?._changed) rerender();
    });
  }

  function prepareLocation() {
    data.locationId = getSelectedLocationId() || state.locationId || locations()[0]?.id || "";
    return data.locationId;
  }

  function reset() {
    data.session = { is_open: false };
    data.locationId = "";
    state.cashSession = null;
    data.busy = false;
    data.transactions = [];
    data.loadingTransactions = false;
    data.transactionError = "";
    data.transactionsLoaded = false;
  }

  return { headerButton, render, bind, reset, ensureOpen, refreshStatus, prepareLocation };
}
