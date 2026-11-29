// Prototipo de Caja. El estado operativo vive solo en memoria hasta definir su persistencia.
export default function createCashier({ state, render: rerender, esc, money, verifyPassword, toast, goToOrders }) {
  const data = { isOpen: false, openedAt: null, openingAmount: 0, busy: false };

  function formatTimestamp(value) {
    if (!value) return "—";
    return new Intl.DateTimeFormat("es-PE", {
      timeZone: "America/Lima",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value));
  }

  function registerIcon() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9.5h18v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19.5v-10Z"/><path d="M2.5 9.5 4 4h16l1.5 5.5M7 13h4m-6 5h14M7 4v5.5m5-5.5v5.5m5-5.5v5.5"/></svg>';
  }

  function headerButton() {
    return `<button type="button" class="circular-on-header cash-header-button" id="open-cash" aria-label="Abrir Caja" title="Caja">${registerIcon()}</button>`;
  }

  function render() {
    const openedAt = formatTimestamp(data.openedAt);
    return `<section class="page-head cash-page-head"><div><div class="eyebrow">Flujo de pedidos</div><h1>Caja</h1><p class="desc">Consulta las transacciones y el estado de la caja.</p></div><button type="button" class="btn secondary" id="cash-back">Volver al flujo de pedidos</button></section>
      <div class="cash-prototype-banner"><strong>Prototipo de Caja</strong><span>El estado mostrado es temporal y no se guarda en la base de datos. Aún no se registran transacciones desde esta sección.</span></div>
      <div class="cash-layout"><section class="panel cash-state-panel"><div class="cash-state-top"><div><span class="meta">Estado de caja</span><div class="cash-status ${data.isOpen ? "is-open" : "is-closed"}"><i></i>${data.isOpen ? "Abierta" : "Cerrada"}</div></div>${data.isOpen ? `<button type="button" class="btn secondary" id="close-cash" ${data.busy ? "disabled" : ""}>Cerrar caja</button>` : `<button type="button" class="btn primary" id="start-cash" ${data.busy ? "disabled" : ""}>Abrir caja</button>`}</div>
          ${data.isOpen ? `<div class="cash-open-details"><article><span>Abierta por</span><strong>${esc(state.user || "—")}</strong></article><article><span>Abierta el</span><strong>${esc(openedAt)}</strong></article><article><span>Fondo inicial</span><strong>${money(data.openingAmount)}</strong></article></div><div class="cash-register-hint">El cierre se confirmará con contraseña. El arqueo y el registro persistente se definirán en la siguiente etapa.</div>` : `<div class="cash-closed-empty"><span class="cash-closed-icon">${registerIcon()}</span><strong>La caja está cerrada</strong><p>Ábrela con tu contraseña e indica el fondo inicial para comenzar el turno.</p></div>`}</section>
        <section class="panel cash-transactions-panel"><div class="panel-head"><div><div class="panel-title">Transacciones</div><div class="meta">Pagos automáticos recibidos y pagos manuales asociados a pedidos.</div></div><div class="cash-transaction-actions"><span class="cash-count">0</span><button type="button" class="btn secondary" disabled title="Todavía no está implementado">Registrar pago manual</button></div></div><div class="cash-transaction-empty"><span aria-hidden="true">↔</span><strong>Aún no hay transacciones para mostrar</strong><p>La arquitectura actual guarda los pagos dentro del pedido pagado. Esta tabla y su conciliación todavía están por implementar.</p></div></section></div>`;
  }

  function dialog({ closing = false } = {}) {
    const d = document.createElement("dialog");
    d.className = "cash-action-dialog";
    d.innerHTML = `<form method="dialog"><div class="cash-dialog-head"><div><div class="panel-title">${closing ? "Cerrar caja" : "Abrir caja"}</div><p class="meta">${closing ? "Confirma el cierre del turno con tu contraseña." : "La caja inicia cerrada. Ingresa tu contraseña y el fondo inicial."}</p></div><button type="button" class="dialog-close" data-cash-close aria-label="Cerrar">×</button></div>${closing ? '<label class="field">Contraseña<input name="password" type="password" autocomplete="current-password" required></label>' : '<label class="field">Fondo inicial (S/)<input name="opening-amount" type="number" min="0" step="0.01" inputmode="decimal" value="0.00" required></label><label class="field">Contraseña<input name="password" type="password" autocomplete="current-password" required></label>'}<p class="cash-dialog-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cash-close>Cancelar</button><button type="submit" class="btn primary" data-cash-confirm ${data.busy ? "disabled" : ""}>${closing ? "Confirmar cierre" : "Abrir caja"}</button></div></form>`;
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
      if (!password) {
        error.textContent = "Ingresa tu contraseña.";
        return;
      }
      const openingAmount = closing ? null : Number(form.get("opening-amount"));
      if (!closing && (!Number.isFinite(openingAmount) || openingAmount < 0)) {
        error.textContent = "Ingresa un fondo inicial válido.";
        return;
      }
      button.disabled = true;
      data.busy = true;
      try {
        await verifyPassword(password);
        if (closing) {
          data.isOpen = false;
          data.openedAt = null;
          data.openingAmount = 0;
          toast("Caja cerrada en este prototipo.");
        } else {
          data.isOpen = true;
          data.openedAt = new Date().toISOString();
          data.openingAmount = openingAmount;
          toast("Caja abierta en este prototipo.");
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
    document.querySelector("#cash-back")?.addEventListener("click", () => {
      goToOrders();
    });
    document.querySelector("#start-cash")?.addEventListener("click", () => dialog());
    document.querySelector("#close-cash")?.addEventListener("click", () => dialog({ closing: true }));
  }

  function reset() {
    data.isOpen = false;
    data.openedAt = null;
    data.openingAmount = 0;
    data.busy = false;
  }

  return { headerButton, render, bind, reset };
}
