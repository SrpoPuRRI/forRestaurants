export default function createCashier({ state, supabase, render: rerender, esc, money, verifyPassword, toast }) {
  const data = {
    isOpen: false,
    openedAt: null,
    openingAmount: 0,
    busy: false,
    transactions: [],
    loadingTransactions: false,
    transactionError: "",
    transactionsLoaded: false,
  };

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

  function sessionTransactions() {
    if (!data.openedAt) return data.transactions;
    const opened = new Date(data.openedAt).getTime();
    return data.transactions.filter((tx) => new Date(tx.occurred_at).getTime() >= opened);
  }

  function amountFor(source) {
    return sessionTransactions()
      .filter((tx) => tx.source === source)
      .reduce((sum, tx) => sum + (tx.direction === "out" ? -Number(tx.amount) : Number(tx.amount)), 0);
  }

  function sessionTotal() {
    return sessionTransactions().reduce(
      (sum, tx) => sum + (tx.direction === "out" ? -Number(tx.amount) : Number(tx.amount)),
      Number(data.openingAmount || 0),
    );
  }

  function render() {
    return `<section class="cash-page">
      <section class="cash-overview ${data.isOpen ? "is-open" : "is-closed"}">
        <div class="cash-overview-name"><strong>Caja</strong><span class="cash-state-pill">${data.isOpen ? "ABIERTA" : "CAJA CERRADA"}</span></div>
        ${data.isOpen ? `<div class="cash-summary"><article><span>Abierto por</span><strong>${esc(state.user || "—")}</strong></article><article><span>Abierta el</span><strong>${esc(formatTimestamp(data.openedAt))}</strong></article><article><span>Monto al iniciar</span><strong>${money(data.openingAmount)}</strong></article><article><span>Pagos automáticos</span><strong data-cash-summary="provider">${money(amountFor("provider"))}</strong></article><article><span>Pagos manuales</span><strong data-cash-summary="manual">${money(amountFor("manual"))}</strong></article><article><span>Pagos al registrar pedidos</span><strong data-cash-summary="order_payment">${money(amountFor("order_payment"))}</strong></article><article><span>Total</span><strong data-cash-summary="total">${money(sessionTotal())}</strong></article></div><button type="button" class="btn secondary cash-close-button" id="close-cash" ${data.busy ? "disabled" : ""}>Cerrar caja</button>` : `<button type="button" class="btn primary cash-open-button" id="start-cash" ${data.busy ? "disabled" : ""}>Abrir</button>`}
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
    document.querySelector('[data-cash-summary="provider"]')?.replaceChildren(document.createTextNode(money(amountFor("provider"))));
    document.querySelector('[data-cash-summary="manual"]')?.replaceChildren(document.createTextNode(money(amountFor("manual"))));
    document.querySelector('[data-cash-summary="order_payment"]')?.replaceChildren(document.createTextNode(money(amountFor("order_payment"))));
    document.querySelector('[data-cash-summary="total"]')?.replaceChildren(document.createTextNode(money(sessionTotal())));
  }

  async function loadTransactions(force = false) {
    if (!supabase || data.loadingTransactions || (data.transactionsLoaded && !force)) return;
    data.transactionsLoaded = false;
    data.loadingTransactions = true;
    data.transactionError = "";
    updateTransactionDom();
    try {
      const { data: rows, error } = await supabase.rpc("list_cash_transactions", {
        p_location_id: null,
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
          data.isOpen = false;
          data.openedAt = null;
          data.openingAmount = 0;
          toast("Caja cerrada.");
        } else {
          data.isOpen = true;
          data.openedAt = new Date().toISOString();
          data.openingAmount = openingAmount;
          toast("Caja abierta.");
        }
        d.close();
        data.busy = false;
        rerender();
      } catch (cause) {
        error.textContent = cause?.message || "No se pudo validar la contraseña.";
        button.disabled = false;
      } finally {
        data.busy = false;
      }
    });
    d.addEventListener("close", () => d.remove());
  }

  function bind() {
    document.querySelector("#start-cash")?.addEventListener("click", () => dialog());
    document.querySelector("#close-cash")?.addEventListener("click", () => dialog({ closing: true }));
    document.querySelector("#refresh-cash-transactions")?.addEventListener("click", () => loadTransactions(true));
    loadTransactions();
  }

  function reset() {
    data.isOpen = false;
    data.openedAt = null;
    data.openingAmount = 0;
    data.busy = false;
    data.transactions = [];
    data.loadingTransactions = false;
    data.transactionError = "";
    data.transactionsLoaded = false;
  }

  return { headerButton, render, bind, reset };
}
