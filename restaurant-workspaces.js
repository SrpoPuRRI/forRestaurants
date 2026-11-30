// Workspaces opcionales: CRM demostrativo, Delivery próximamente, KDS y mapa Salón.
export default function createRestaurantWorkspaces({ supabase, state, render: refreshView, toast, esc, money, navigate, refreshCatalog, hasActiveOrder, printTicket }) {
  const data = { page: "", loading: false, error: "", floors: [], tables: [], draftFloors: null, draftTables: null, mapBaseline: null, savingMap: false, kitchen: [], service: [], settings: {}, floorId: "", editingMap: false, poll: null, press: null, dragging: null, moveHighlightId: "", crmQuery: "", crmTab: "clientes" };
  const needs = () => state.restaurantNeeds || [];
  const has = (need) => needs().includes(need);
  const isAdmin = () => state.roleKey === "admin" || state.role === "Administrador";
  const isEmployee = () => state.roleKey === "employee" || state.role === "Empleado";
  const escText = (value) => esc(String(value ?? ""));
  const mapFloors = () => data.editingMap && data.draftFloors ? data.draftFloors : data.floors;
  const mapTables = () => data.editingMap && data.draftTables ? data.draftTables : data.tables;
  const mapSnapshot = (floors = mapFloors(), tables = mapTables()) => JSON.stringify({
    floors: floors.map(({ id, name, sort_order, grid_rows, grid_columns, seat_count, row_sizes, column_sizes }) => ({ id, name, sort_order, grid_rows, grid_columns, seat_count, row_sizes, column_sizes })),
    tables: tables.map(({ id, floor_id, table_number, grid_row, grid_column, row_span, column_span, fusion_group_id }) => ({ id, floor_id, table_number, grid_row, grid_column, row_span, column_span, fusion_group_id: fusion_group_id || null })),
  });
  const mapHasChanges = () => Boolean(data.mapBaseline && mapSnapshot() !== data.mapBaseline);
  const startMapEdit = () => {
    data.draftFloors = structuredClone(data.floors);
    data.draftTables = structuredClone(data.tables);
    data.mapBaseline = mapSnapshot(data.draftFloors, data.draftTables);
    data.editingMap = true;
    refreshView();
  };
  const formatTime = (value) => value ? new Intl.DateTimeFormat("es-PE", { hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" }).format(new Date(value)) : "";

  async function loadSettings() {
    if (!supabase || !state.restaurantId) return;
    const { data: row } = await supabase.from("restaurants").select("kitchen_entry_mode,salon_entry_mode,delivery_kitchen_after_virtual_payment,salon_waiter_map_edit,salon_host_map_edit,salon_show_seats").eq("id", state.restaurantId).maybeSingle();
    data.settings = row || {};
  }
  async function loadSalon() {
    if (!supabase || data.loading) return;
    data.loading = true; data.error = ""; refreshView();
    const [floors, tables, queue] = await Promise.all([
      supabase.from("salon_floors").select("id,name,sort_order,grid_rows,grid_columns,seat_count,row_sizes,column_sizes").order("sort_order"),
      supabase.from("salon_tables").select("id,floor_id,table_number,grid_row,grid_column,row_span,column_span,fusion_group_id,status").order("table_number"),
      supabase.from("salon_service_entries").select("id,kitchen_entry_id,source_order_id,source_order_kind,location_id,table_id,table_label,order_note,items,status,queued_at,delivered_at").eq("status","ready").order("queued_at"),
    ]);
    const failure = floors.error || tables.error || queue.error;
    if (failure) data.error = "No se pudo cargar Salón. Aplica la migración de espacios de trabajo y vuelve a intentarlo.";
    data.floors = floors.data || []; data.tables = tables.data || []; data.service = queue.data || [];
    if (!data.floorId || !mapFloors().some((x) => x.id === data.floorId)) data.floorId = mapFloors()[0]?.id || "";
    data.loading = false; refreshView();
  }
  async function loadKitchen({ prune = false } = {}) {
    if (!supabase || data.loading) return;
    data.loading = true; data.error = ""; refreshView();
    if (prune) {
      const { error: pruneError } = await supabase.rpc("workspace_prune_completed_queues");
      if (pruneError) data.error = "No se pudo depurar la cola de Cocina.";
    }
    const { data: queue, error } = await supabase.from("kitchen_queue_entries").select("id,source_order_id,source_order_kind,location_id,table_label,order_note,items,status,queued_at,completed_at").eq("status","queued").order("queued_at");
    if (error) data.error = "No se pudo cargar Cocina. Aplica la migración de espacios de trabajo y vuelve a intentarlo.";
    data.kitchen = queue || []; data.loading = false; refreshView();
  }
  async function enter(page) {
    data.page = page;
    clearInterval(data.poll); data.poll = null;
    clearTimeout(data.press?.timer);
    clearTimeout(data.press?.menuTimer);
    data.press = null;
    if (page === "salon" || page === "kitchen") {
      await loadSettings();
      if (page === "salon") {
        await loadSalon();
        data.poll = setInterval(loadSalon, 7000);
      } else {
        await loadKitchen({ prune: true });
        data.poll = setInterval(loadKitchen, 7000);
      }
    }
  }
  function cleanup() {
    clearInterval(data.poll);
    data.poll = null;
    clearTimeout(data.press?.timer);
    clearTimeout(data.press?.menuTimer);
    data.press = null;
    data.page = "";
    data.loading = false;
    data.error = "";
    data.floors = [];
    data.tables = [];
    data.kitchen = [];
    data.service = [];
    data.floorId = "";
    data.editingMap = false;
    data.draftFloors = null;
    data.draftTables = null;
    data.mapBaseline = null;
    data.savingMap = false;
    data.dragging = null;
    data.moveHighlightId = "";
    state.orderTableId = null;
    state.orderTableLabel = "";
  }

  function renderCrm() {
    const rows = [
      ["LM", "Lucía Mendoza", "Frecuente", "12 visitas", "Hoy, 10:42"],
      ["AR", "Andrés Rojas", "Nuevo", "1 visita", "Ayer, 18:16"],
      ["VP", "Valeria Paredes", "VIP", "28 visitas", "Ayer, 13:05"],
      ["CM", "Carlos Medina", "Frecuente", "8 visitas", "10 nov, 09:34"],
    ].filter((row) => row[1].toLowerCase().includes(data.crmQuery.toLowerCase()));
    return `<section class="page-head"><div><div class="eyebrow">Relaciones con clientes · Vista de muestra</div><h1>CRM</h1><p class="desc">Un vistazo a las visitas y preferencias de tus clientes.</p></div><button class="btn primary" type="button" data-crm-demo="campaign">＋ Nueva campaña</button></section><div class="crm-preview-banner"><span class="crm-preview-dot"></span>Prototipo visual · Los datos mostrados son de ejemplo y no se guardan</div><div class="crm-kpis"><article class="panel"><span class="meta">Clientes registrados</span><strong>1,284</strong><span class="crm-kpi-note">+8.4% este mes</span></article><article class="panel"><span class="meta">Clientes recurrentes</span><strong>62%</strong><span class="crm-kpi-note">Visitaron más de una vez</span></article><article class="panel"><span class="meta">Visitas este mes</span><strong>3,816</strong><span class="crm-kpi-note">En todas tus sedes</span></article><article class="panel"><span class="meta">Campañas activas</span><strong>3</strong><span class="crm-kpi-note">Una termina mañana</span></article></div><section class="panel crm-panel"><div class="crm-toolbar"><div class="crm-tabs"><button data-crm-tab="clientes" class="${data.crmTab === "clientes" ? "active" : ""}">Clientes</button><button data-crm-tab="campanas" class="${data.crmTab === "campanas" ? "active" : ""}">Campañas <span>3</span></button><button data-crm-tab="segmentos" class="${data.crmTab === "segmentos" ? "active" : ""}">Segmentos</button></div><input class="search" id="crm-search" placeholder="Buscar cliente" value="${escText(data.crmQuery)}"></div>${data.crmTab === "clientes" ? `<div class="crm-table-wrap"><table class="crm-table"><thead><tr><th>Cliente</th><th>Segmento</th><th>Visitas</th><th>Última visita</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr><td><span class="crm-avatar">${r[0]}</span><strong>${r[1]}</strong></td><td><span class="crm-tag ${r[2].toLowerCase()}">${r[2]}</span></td><td>${r[3]}</td><td>${r[4]}</td><td><button class="rowaction" data-crm-demo="profile">Ver perfil</button></td></tr>`).join("")}</tbody></table></div>` : `<div class="crm-campaigns">${(data.crmTab === "campanas" ? [["☕", "Vuelve por tu favorito", "WhatsApp · 128 clientes", "En curso"], ["🎉", "Cumpleaños de noviembre", "WhatsApp · 34 clientes", "Programada"], ["✨", "Novedades de temporada", "Instagram · 420 personas", "En curso"]] : [["Clientes frecuentes", "8 o más visitas en los últimos 60 días", "184 clientes"], ["Hace tiempo que no vienen", "Sin visitas en los últimos 30 días", "96 clientes"], ["Nuevos clientes", "Primera visita en los últimos 14 días", "73 clientes"]]).map((x) => `<article class="crm-campaign-card"><span class="crm-campaign-icon">${x[0]}</span><div><strong>${x[1]}</strong><p class="meta">${x[2]}</p></div><span class="crm-tag">${x[3]}</span></article>`).join("")}</div>`}</section>`;
  }
  function renderDelivery() {
    return `<section class="page-head"><div><div class="eyebrow">Espacio de trabajo</div><h1>Delivery</h1><p class="desc">Pedidos para entregar fuera del restaurante.</p></div></section><section class="panel coming-soon-panel"><div class="coming-soon-mark">↗</div><span class="coming-soon-pill">Próximamente</span><h2>Delivery está en camino</h2><p>Este espacio aparecerá aquí cuando activemos el flujo de entregas. El rol Repartidor está reservado para esta función.</p></section>`;
  }
  function renderKitchen() {
    const cards = data.kitchen.map((entry) => {
      const items = Array.isArray(entry.items) ? entry.items : [];
      return `<article class="panel kitchen-order-card"><header><div><div class="kitchen-order-ref">${entry.table_label ? escText(entry.table_label) : `Pedido ${escText(entry.source_order_id.slice(0, 8))}`}</div><div class="meta">Origen: ${entry.source_order_kind === "open" ? "pedido abierto" : "pedido pagado"} · Ingresó ${formatTime(entry.queued_at)}</div></div><button class="btn primary" data-kitchen-action="order_ready" data-entry="${entry.id}">Dar pedido como listo</button></header>${entry.order_note ? `<p class="kitchen-note">${escText(entry.order_note)}</p>` : ""}<div class="kitchen-items">${items.map((item, index) => {
        const units = Array.isArray(item.units) ? item.units : [];
        const hasPending = units.some((unit) => unit.status === "pending");
        const name = [item.name, item.variant_name].filter(Boolean).join(" · ");
        return `<section class="kitchen-item"><div class="kitchen-item-head"><div><strong>${escText(name)}</strong><span class="meta">${money(item.unit_price || 0)} c/u</span>${(item.addons || []).length ? `<span class="meta">${item.addons.map((addon) => `${addon.quantity || 1} × ${escText(addon.name || "Agregado")}`).join(", ")}</span>` : ""}</div><button class="rowaction" ${hasPending ? "" : "disabled"} data-kitchen-action="item_ready" data-entry="${entry.id}" data-item="${index}">Dar item como listo</button><button class="rowaction danger-action" ${hasPending ? "" : "disabled"} data-kitchen-action="item_out_of_stock" data-entry="${entry.id}" data-item="${index}">Quitar por fuera de stock</button>${item.product_id ? `<button class="rowaction danger-action" data-product-stock="${escText(item.product_id)}">Marcar producto fuera de stock</button>` : ""}</div><div class="kitchen-units">${units.map((unit, unitIndex) => `<button class="kitchen-unit ${unit.status !== "pending" ? `unit-${unit.status}` : ""}" ${unit.status !== "pending" ? "disabled" : ""} data-kitchen-unit="${entry.id}" data-item="${index}" data-unit="${unitIndex}" aria-label="Unidad ${unitIndex + 1}: ${unit.status}">${unit.status === "pending" ? `Unidad ${unitIndex + 1} · Listo` : unit.status === "ready" ? `✓ Lista · ${formatTime(unit.changed_at)}` : `Sin stock · ${formatTime(unit.changed_at)}`}</button><button class="kitchen-unit-stock" ${unit.status !== "pending" ? "disabled" : ""} data-kitchen-stock="${entry.id}" data-item="${index}" data-unit="${unitIndex}">Sin stock</button>`).join("")}</div></section>`;
      }).join("")}</div></article>`;
    }).join("");
    return `<section class="page-head"><div><div class="eyebrow">Espacio de trabajo</div><h1>Cocina</h1><p class="desc">Prepara los pedidos y marca cada artículo cuando esté listo.</p></div></section>${data.error ? `<div class="inline-error" role="alert">${escText(data.error)}</div>` : ""}${data.loading ? '<div class="stats-loading-bar">Actualizando cocina…</div>' : ""}<div class="kitchen-queue-head"><strong>Por preparar <span>${data.kitchen.length}</span></strong><span class="meta">Los pedidos listos se envían a Salón si está activo.</span></div><div class="kitchen-queue">${cards || '<section class="panel empty-panel"><div class="empty">No hay pedidos por preparar.</div></section>'}</div>`;
  }
  function renderSalon() {
    const floors = mapFloors();
    const floorTables = mapTables();
    const floor = floors.find((x) => x.id === data.floorId);
    const tables = floorTables.filter((x) => x.floor_id === floor?.id);
    const canEdit = isAdmin() || (isEmployee() && (data.settings.salon_waiter_map_edit || data.settings.salon_host_map_edit));
    const grid = floor ? `<div class="salon-map-grid ${data.editingMap ? "is-editing" : ""}" style="--map-cols:${floor.grid_columns};--map-rows:${floor.grid_rows};grid-template-columns:${(floor.column_sizes || Array(floor.grid_columns).fill(1)).map((x)=>`${Number(x)}fr`).join(" ")};grid-template-rows:${(floor.row_sizes || Array(floor.grid_rows).fill(1)).map((x)=>`${Number(x)}fr`).join(" ")}">${tables.map((table) => `<button type="button" class="salon-table ${data.editingMap ? "is-editing" : ""} ${table.status === "occupied" ? "is-occupied" : ""} ${table.fusion_group_id ? "is-fused" : ""} ${data.dragging === table.id ? "is-dragging" : ""} ${data.moveHighlightId === table.id ? "can-drag" : ""}" aria-label="Mesa ${table.table_number}, ${table.status === "occupied" ? "ocupada" : "libre"}" style="grid-row:${table.grid_row+1}/span ${table.row_span};grid-column:${table.grid_column+1}/span ${table.column_span}" data-table="${table.id}" data-number="${table.table_number}"><span class="salon-table-number">${table.table_number}</span>${data.settings.salon_show_seats && floor.seat_count != null ? '<span class="salon-chair-mark">·</span>' : ""}</button>`).join("")}</div>` : '<div class="empty salon-empty">Aún no hay pisos. Crea el primero para armar el mapa.</div>';
    return `${data.error ? `<div class="inline-error" role="alert">${escText(data.error)}</div>` : ""}${data.editingMap && mapHasChanges() ? '<div class="salon-unsaved-banner">Cambios del mapa sin guardar</div>' : ""}<div class="salon-layout"><section class="panel salon-map-panel"><div class="salon-floor-tabs">${floors.length > 1 ? floors.map((f) => `<button class="${f.id === data.floorId ? "active" : ""}" data-floor="${f.id}">${escText(f.name)}</button>`).join("") : floor ? `<span>${escText(floor.name)}</span>` : ""}<span class="meta">${floor ? `${floor.grid_rows} × ${floor.grid_columns}` : ""}${data.settings.salon_show_seats && floor?.seat_count != null ? ` · ${floor.seat_count} sillas` : ""}</span></div>${canEdit && data.editingMap ? `<div class="salon-head-actions salon-map-actions"><button class="btn secondary" id="salon-new-floor">＋ Piso</button><button class="btn secondary" id="salon-new-table" ${floor ? "" : "disabled"}>＋ Mesa</button><button class="btn secondary" id="salon-floor-settings" ${floor ? "" : "disabled"}>Ajustar piso</button></div>` : ""}${grid}<p class="salon-map-help">${data.editingMap ? "Mantén una mesa 3 segundos para moverla; espera 7 segundos para sus opciones. Guarda los cambios desde el encabezado." : "Vista del salón · Las mesas se organizan en el restaurante."}</p></section><section class="panel salon-service-panel"><div class="panel-head"><div><div class="panel-title">Listos para entregar</div><div class="meta">${data.service.length} pedidos esperan en Salón</div></div></div><div class="salon-service-list">${data.service.map((entry) => `<article class="salon-service-card"><div class="salon-service-title"><strong>${escText(entry.table_label || `Pedido ${entry.source_order_id.slice(0,8)}`)}</strong><span class="meta">${formatTime(entry.queued_at)}</span></div>${entry.order_note ? `<p>${escText(entry.order_note)}</p>` : ""}<ul>${(entry.items || []).map((item) => {
      const isKitchenOrder = entry.kitchen_entry_id && Array.isArray(item.units);
      const readyCount = isKitchenOrder ? item.units.filter((unit) => unit.status === "ready").length : Number(item.quantity || 0);
      const unavailableCount = isKitchenOrder ? item.units.filter((unit) => unit.status === "out_of_stock").length : 0;
      const name = escText([item.name, item.variant_name].filter(Boolean).join(" · "));
      return `<li>${readyCount > 0 ? `${readyCount} × ${name}` : `Sin unidades disponibles · ${name}`}${unavailableCount > 0 ? ` · ${unavailableCount} sin stock` : ""}</li>`;
    }).join("")}</ul><button class="btn primary" data-salon-delivered="${entry.id}">Marcar como entregado</button></article>`).join("") || '<div class="empty">No hay pedidos esperando entrega.</div>'}</div></section></div>`;
  }
  function headerButton() {
    if (state.page !== "salon") return "";
    const canEdit = isAdmin() || (isEmployee() && (data.settings.salon_waiter_map_edit || data.settings.salon_host_map_edit));
    if (!canEdit) return "";
    const label = data.editingMap ? "Volver a visualizar el salón" : "Editar mapa";
    const editToggle = `<button class="circular-on-header salon-edit-map-header ${data.editingMap ? "is-active" : ""}" id="salon-edit-map" type="button" aria-label="${label}" title="${label}">${data.editingMap ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15.8 5.2 3 3M4 20l4.2-.8L19 8.4a2.1 2.1 0 0 0-3-3L5.2 16.2 4 20Z"/><path d="M4 20h6"/></svg>'}</button>`;
    const saveButton = data.editingMap ? `<button class="circular-on-header salon-save-map-header" id="salon-save-map" type="button" aria-label="Guardar mapa" title="${data.savingMap ? "Guardando mapa" : "Guardar mapa"}" ${!mapHasChanges() || data.savingMap ? "disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h12l4 4v14H3V3h2Z"/><path d="M7 3v6h10V3M7 21v-7h10v7"/></svg></button>` : "";
    return editToggle + saveButton;
  }
  function renderWorkspace(page = data.page) {
    if (page === "crm") return renderCrm();
    if (page === "delivery") return renderDelivery();
    if (page === "bar") return `<section class="page-head"><div><div class="eyebrow">Espacio de trabajo</div><h1>Barra</h1><p class="desc">Área separada de preparación de bebidas.</p></div></section><section class="panel coming-soon-panel"><div class="coming-soon-mark">◉</div><h2>Barra separada</h2><p>El espacio está habilitado. La distribución automática de artículos entre Cocina y Barra aún no está definida.</p></section>`;
    if (page === "kitchen") return renderKitchen();
    if (page === "salon") return renderSalon();
    return '<section class="panel"><div class="empty">Espacio de trabajo no disponible.</div></section>';
  }
  function discardMapDraft() {
    data.editingMap = false;
    data.draftFloors = null;
    data.draftTables = null;
    data.mapBaseline = null;
    data.press = null;
    data.dragging = null;
    refreshView();
  }
  function requestMapExit() {
    if (data.savingMap) {
      toast("Espera a que termine el guardado antes de salir del editor.");
      return;
    }
    if (!mapHasChanges()) {
      discardMapDraft();
      return;
    }
    const d = document.createElement("dialog");
    d.className = "password-dialog salon-dialog salon-discard-dialog";
    d.innerHTML = `<div class="panel-title">Tienes cambios sin guardar</div><p class="meta">Si sales ahora, los cambios del mapa se descartarán.</p><div class="dialog-actions"><button type="button" class="btn secondary" data-continue>Continuar editando</button><button type="button" class="btn danger-action" data-discard>Salir sin guardar</button></div>`;
    document.body.append(d);
    d.showModal();
    d.querySelector("[data-continue]").onclick = () => d.close();
    d.querySelector("[data-discard]").onclick = () => { d.close(); discardMapDraft(); };
    d.addEventListener("close", () => d.remove());
  }
  async function saveMapDraft() {
    if (!data.editingMap || !mapHasChanges() || data.savingMap) return;
    data.savingMap = true;
    refreshView();
    try {
      const { error } = await supabase.rpc("salon_save_map", {
        p_floors: data.draftFloors.map(({ id, name, sort_order, grid_rows, grid_columns, seat_count, row_sizes, column_sizes }) => ({ id, name, sort_order, grid_rows, grid_columns, seat_count, row_sizes, column_sizes })),
        p_tables: data.draftTables.map(({ id, floor_id, table_number, grid_row, grid_column, row_span, column_span, fusion_group_id }) => ({ id, floor_id, table_number, grid_row, grid_column, row_span, column_span, fusion_group_id: fusion_group_id || null })),
      });
      if (error) throw error;
      data.floors = structuredClone(data.draftFloors);
      data.tables = structuredClone(data.draftTables);
      data.draftFloors = structuredClone(data.floors);
      data.draftTables = structuredClone(data.tables);
      data.mapBaseline = mapSnapshot(data.draftFloors, data.draftTables);
      toast("Mapa de Salón guardado.");
    } catch (error) {
      toast(mapErrorMessage(error));
    } finally {
      data.savingMap = false;
      refreshView();
    }
  }
  function mapErrorMessage(error) {
    const message = String(error?.message || error || "");
    if (message.includes("salon_table_in_use")) return "No se puede cambiar una mesa ocupada. Actualiza el mapa e inténtalo de nuevo.";
    if (message.includes("salon_map_conflict") || message.includes("salon_floor_would_cut_table")) return "El mapa se cruza o deja una mesa fuera del piso. Revisa las posiciones y dimensiones.";
    if (message.includes("salon_map_permission_denied")) return "Tu cuenta no tiene permiso para editar el mapa.";
    return message || "No se pudo guardar el mapa.";
  }
  function showDialog(title, body, onSave, { reload = true } = {}) {
    const d = document.createElement("dialog"); d.className = "password-dialog salon-dialog";
    d.innerHTML = `<form method="dialog"><div class="panel-title">${escText(title)}</div>${body}<p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-close>Cancelar</button><button type="submit" class="btn primary">Guardar</button></div></form>`;
    document.body.append(d); const f = d.querySelector("form"); d.showModal(); d.querySelector("[data-close]").onclick = () => d.close();
    f.onsubmit = async (e) => { e.preventDefault(); const b = f.querySelector('[type="submit"]'); b.disabled = true; try { await onSave(new FormData(f)); d.close(); if (reload) await loadSalon(); else refreshView(); } catch (error) { f.querySelector(".password-error").textContent = error.message || "No se pudo guardar."; b.disabled = false; } };
    d.addEventListener("close", () => d.remove());
  }
  async function salonOptions(table) {
    if (table.status === "occupied") return toast("No se puede editar una mesa ocupada.");
    const tables = mapTables();
    const neighbors = tables.filter((other) => other.id !== table.id && other.floor_id === table.floor_id && !other.fusion_group_id && other.status === "free" && (((table.grid_row+table.row_span===other.grid_row || other.grid_row+other.row_span===table.grid_row) && table.grid_column<other.grid_column+other.column_span && table.grid_column+table.column_span>other.grid_column) || ((table.grid_column+table.column_span===other.grid_column || other.grid_column+other.column_span===table.grid_column) && table.grid_row<other.grid_row+other.row_span && table.grid_row+table.row_span>other.grid_row)));
    const d = document.createElement("dialog"); d.className = "password-dialog salon-dialog";
    d.innerHTML = `<div class="panel-title">Mesa ${table.table_number}</div><div class="salon-option-list"><button data-rename>Renombrar</button><button data-resize>Redimensionar</button><button data-merge ${neighbors.length && !table.fusion_group_id && table.status === "free" ? "" : "disabled"}>Fusionar${neighbors.length && !table.fusion_group_id && table.status === "free" ? "" : " · requiere una mesa libre vecina"}</button>${table.fusion_group_id ? '<button data-unmerge>Deshacer fusión</button>' : ""}</div><div class="dialog-actions"><button class="btn secondary" data-close>Cerrar</button></div>`;
    document.body.append(d); d.showModal(); d.querySelector("[data-close]").onclick = () => d.close();
    d.querySelector("[data-rename]").onclick = () => { d.close(); showDialog("Renombrar mesa", `<label class="dialog-label">Número<select name="number">${Array.from({length:100},(_,i)=>i+1).filter((n)=>n===table.table_number||!tables.some((x)=>x.id!==table.id&&x.table_number===n)).map((n)=>`<option value="${n}" ${n===table.table_number?"selected":""}>Mesa ${n}</option>`).join("")}</select></label>`, async (form) => { const n=Number(form.get("number")); if (tables.some((x)=>x.id!==table.id&&x.table_number===n)) throw new Error("Ese número ya está ocupado."); table.table_number=n; }, { reload: false }); };
    d.querySelector("[data-resize]").onclick = () => { d.close(); showDialog("Redimensionar mesa", `<div class="settings-form-grid"><label class="dialog-label">Filas<input name="rows" type="number" min="1" max="10" required value="${table.row_span}"></label><label class="dialog-label">Columnas<input name="columns" type="number" min="1" max="10" required value="${table.column_span}"></label></div>`, async (form) => { const rowSpan=Number(form.get("rows")),columnSpan=Number(form.get("columns")),floor=mapFloors().find((item)=>item.id===table.floor_id); if(table.grid_row+rowSpan>floor.grid_rows||table.grid_column+columnSpan>floor.grid_columns)throw new Error("La mesa no cabe dentro del piso."); if(tables.some((other)=>other.id!==table.id&&other.floor_id===table.floor_id&&table.grid_row<other.grid_row+other.row_span&&table.grid_row+rowSpan>other.grid_row&&table.grid_column<other.grid_column+other.column_span&&table.grid_column+columnSpan>other.grid_column))throw new Error("Ese espacio ya está ocupado por otra mesa."); table.row_span=rowSpan;table.column_span=columnSpan; }, { reload: false }); };
    d.querySelector("[data-merge]").onclick = () => { if(!neighbors.length || table.fusion_group_id || table.status !== "free")return; d.close(); showDialog("Fusionar mesas", `<label class="dialog-label">Mesa vecina<select name="neighbor">${neighbors.map((n)=>`<option value="${n.id}">Mesa ${n.table_number}</option>`).join("")}</select></label><p class="meta">Se agruparán en el mapa y conservarán sus números. Puedes deshacerlo desde las opciones.</p>`, async(form)=>{const other=tables.find((item)=>item.id===form.get("neighbor"));if(!other||other.status!=="free")throw new Error("La mesa vecina ya no está disponible.");const groupId=crypto.randomUUID();table.fusion_group_id=groupId;other.fusion_group_id=groupId;}, { reload: false }); };
    d.querySelector("[data-unmerge]")?.addEventListener("click", async()=>{const groupId=table.fusion_group_id;tables.filter((item)=>item.fusion_group_id===groupId).forEach((item)=>item.fusion_group_id=null);d.close();refreshView();});
    d.addEventListener("close",()=>d.remove());
  }
  async function setKitchenProgress(entryId, action, itemIndex=null, unitIndex=null) {
    const entry = data.kitchen.find((item) => item.id === entryId);
    const { data: result, error } = await supabase.rpc("kitchen_set_progress", { p_entry_id: entryId, p_action: action, p_item_index: itemIndex, p_unit_index: unitIndex });
    if (error) return toast(error.message || "No se pudo actualizar la preparación.");
    if (result?.status === "completed" && entry && has("printing_systems"))
      await printTicket?.({ type: "kitchen_order_ready", data: { queue_entry_id: entry.id, source_order_id: entry.source_order_id, source_order_kind: entry.source_order_kind, location_id: entry.location_id, table_label: entry.table_label, note: entry.order_note, items: entry.items } });
    await loadKitchen();
    if (has("salon")) await loadSalon();
  }
  async function enqueueOrder(destination, order) {
    if (!supabase || !has(destination === "kitchen" ? "kitchen" : "salon")) return false;
    if (!(order.items || []).length) return false;
    const { error } = await supabase.rpc("workspace_enqueue_order", {
      p_destination: destination, p_source_order_id: order.id, p_source_order_kind: order.kind,
      p_location_id: order.location_id || null, p_table_id: state.orderTableId || null, p_table_label: order.table_label || null,
      p_order_note: order.note || "", p_items: order.items || [], p_open_order_id: order.source_open_order_id || null,
    });
    if (error) toast("El pedido se guardó, pero no pudo entrar a la cola: " + (error.message || "error"));
    return !error;
  }

  async function linkOpenOrder(openOrderId) {
    if (!state.orderTableId || !has("salon")) return true;
    const { error } = await supabase.rpc("salon_link_open_order", {
      p_open_order_id: openOrderId,
      p_table_id: state.orderTableId,
      p_table_label: state.orderTableLabel,
    });
    if (error) toast(error.message || "No se pudo vincular el pedido abierto con la mesa.");
    return !error;
  }

  async function getOpenOrderTable(openOrderId) {
    state.orderTableId = null;
    state.orderTableLabel = "";
    if (!has("salon")) return null;
    const { data: rows, error } = await supabase.rpc("salon_get_open_order_table", { p_open_order_id: openOrderId });
    if (error) {
      toast(error.message || "No se pudo recuperar la mesa del pedido.");
      return null;
    }
    const row = rows?.[0] || null;
    if (row) {
      state.orderTableId = row.table_id;
      state.orderTableLabel = row.table_label;
    }
    return row;
  }

  async function clearOpenOrderTable(openOrderId) {
    if (!openOrderId || !has("salon")) return true;
    const { error } = await supabase.rpc("salon_clear_open_order_table", { p_open_order_id: openOrderId });
    if (error) toast(error.message || "No se pudo liberar el vínculo de la mesa.");
    return !error;
  }

  async function hasOpenOrderQueue(openOrderId) {
    if (!openOrderId) return false;
    const checks = [];
    if (has("kitchen")) checks.push(supabase.from("kitchen_queue_entries").select("id").eq("source_order_id", openOrderId).eq("source_order_kind", "open").limit(1));
    if (has("salon")) checks.push(supabase.from("salon_service_entries").select("id").eq("source_order_id", openOrderId).eq("source_order_kind", "open").limit(1));
    const results = await Promise.all(checks);
    return results.some((result) => !result.error && result.data?.length);
  }

  async function cancelOrder(sourceOrderId, sourceOrderKind = "open") {
    if (!supabase || (!has("kitchen") && !has("salon"))) return;
    const { error } = await supabase.rpc("workspace_cancel_order", { p_source_order_id: sourceOrderId, p_source_order_kind: sourceOrderKind });
    if (error) toast("El pedido se canceló, pero no se pudo actualizar su cola.");
  }

  function gridTrackAt(coordinate, start, size, weights, gap) {
    const totalGap = gap * Math.max(0, weights.length - 1);
    const trackSpace = size - totalGap;
    const point = coordinate - start;
    if (point < 0 || point > size || trackSpace <= 0) return null;
    const totalWeight = weights.reduce((sum, value) => sum + Number(value || 1), 0);
    let cursor = 0;
    for (let index = 0; index < weights.length; index += 1) {
      const extent = trackSpace * Number(weights[index] || 1) / totalWeight;
      const midpoint = cursor + extent + gap / 2;
      if (point <= midpoint) return index;
      cursor += extent + gap;
    }
    return weights.length - 1;
  }

  function tableDropCell(event, grid, floor, table) {
    const rect = grid.getBoundingClientRect();
    const style = getComputedStyle(grid);
    const paddingLeft = parseFloat(style.paddingLeft) || 0;
    const paddingRight = parseFloat(style.paddingRight) || 0;
    const paddingTop = parseFloat(style.paddingTop) || 0;
    const paddingBottom = parseFloat(style.paddingBottom) || 0;
    const columnGap = parseFloat(style.columnGap) || 0;
    const rowGap = parseFloat(style.rowGap) || 0;
    const column = gridTrackAt(
      event.clientX,
      rect.left + paddingLeft,
      rect.width - paddingLeft - paddingRight,
      floor.column_sizes || Array(floor.grid_columns).fill(1),
      columnGap,
    );
    const row = gridTrackAt(
      event.clientY,
      rect.top + paddingTop,
      rect.height - paddingTop - paddingBottom,
      floor.row_sizes || Array(floor.grid_rows).fill(1),
      rowGap,
    );
    if (column == null || row == null) return null;
    return {
      column: Math.max(0, Math.min(floor.grid_columns - table.column_span, column - Math.floor(table.column_span / 2))),
      row: Math.max(0, Math.min(floor.grid_rows - table.row_span, row - Math.floor(table.row_span / 2))),
    };
  }

  function bind() {
    document.querySelectorAll("[data-crm-tab]").forEach((b)=>b.onclick=()=>{data.crmTab=b.dataset.crmTab;refreshView();});
    document.querySelectorAll("[data-crm-demo]").forEach((b)=>b.onclick=()=>toast("Esta pantalla CRM es una vista de muestra; todavía no guarda clientes ni campañas."));
    document.getElementById("crm-search")?.addEventListener("input",(e)=>{data.crmQuery=e.target.value;refreshView();document.getElementById("crm-search")?.focus();});
    document.querySelectorAll("[data-floor]").forEach((b)=>b.onclick=()=>{data.floorId=b.dataset.floor;refreshView();});
    document.querySelectorAll("[data-table]").forEach((el)=>el.onclick=()=>{if(data.editingMap)return;const table=data.tables.find((x)=>x.id===el.dataset.table);const floor=data.floors.find((x)=>x.id===table?.floor_id);if(!table)return;if(table.status==="occupied"){toast("Mesa ocupada. Revisa el pedido desde Flujo de pedidos.");return;}if(hasActiveOrder?.()){toast("Termina, publica o cancela el pedido actual antes de abrir otra mesa.");return;}state.orderTableId=table.id;state.orderTableLabel=data.floors.length>1?`${floor?.name || "Piso"} · Mesa ${table.table_number}`:`Mesa ${table.table_number}`;navigate("orders");});
    document.getElementById("salon-edit-map")?.addEventListener("click",()=>data.editingMap?requestMapExit():startMapEdit());
    document.getElementById("salon-save-map")?.addEventListener("click",saveMapDraft);
    document.getElementById("salon-new-floor")?.addEventListener("click",()=>showDialog("Crear piso",`<label class="dialog-label">Nombre<input name="name" maxlength="40" required placeholder="Ej. Segundo piso"></label><div class="settings-form-grid"><label class="dialog-label">Filas<input name="rows" type="number" min="3" max="30" value="8" required></label><label class="dialog-label">Columnas<input name="columns" type="number" min="3" max="30" value="8" required></label></div>`,async(form)=>{const name=String(form.get("name")).trim();if(mapFloors().some((floor)=>floor.name.trim().toLowerCase()===name.toLowerCase()))throw new Error("Ya existe un piso con ese nombre.");const rows=Number(form.get("rows")),columns=Number(form.get("columns")),id=crypto.randomUUID();data.draftFloors.push({id,name,sort_order:Math.max(-1,...mapFloors().filter((floor)=>floor.id!==id).map((floor)=>Number(floor.sort_order)||0))+1,grid_rows:rows,grid_columns:columns,seat_count:null,row_sizes:Array(rows).fill(1),column_sizes:Array(columns).fill(1)});data.floorId=id;}, {reload:false}));
    document.getElementById("salon-new-table")?.addEventListener("click",()=>{const floor=mapFloors().find((item)=>item.id===data.floorId);if(!floor)return;const tables=mapTables();const number=Array.from({length:100},(_,index)=>index+1).find((candidate)=>!tables.some((table)=>table.table_number===candidate));if(!number)return toast("El restaurante ya alcanzó el límite de 100 mesas.");let cell=null;for(let row=0;row<floor.grid_rows&&!cell;row++)for(let column=0;column<floor.grid_columns&&!cell;column++)if(!tables.some((table)=>table.floor_id===floor.id&&row<table.grid_row+table.row_span&&row+1>table.grid_row&&column<table.grid_column+table.column_span&&column+1>table.grid_column))cell={row,column};if(!cell)return toast("No hay espacio libre en este piso.");data.draftTables.push({id:crypto.randomUUID(),floor_id:floor.id,table_number:number,grid_row:cell.row,grid_column:cell.column,row_span:1,column_span:1,fusion_group_id:null,status:"free"});refreshView();});
    document.getElementById("salon-floor-settings")?.addEventListener("click", () => {
      const floor = mapFloors().find((item) => item.id === data.floorId);
      if (!floor) return;
      const rowFields = Array.from({ length: floor.grid_rows }, (_, index) =>
        `<label>Fila ${index + 1}<input name="row_size_${index}" type="number" min="0.5" max="4" step="0.25" value="${floor.row_sizes?.[index] ?? 1}"></label>`,
      ).join("");
      const columnFields = Array.from({ length: floor.grid_columns }, (_, index) =>
        `<label>Columna ${index + 1}<input name="column_size_${index}" type="number" min="0.5" max="4" step="0.25" value="${floor.column_sizes?.[index] ?? 1}"></label>`,
      ).join("");
      showDialog(
        "Ajustes del piso",
        `<div class="settings-form-grid"><label class="dialog-label">Filas<input name="rows" type="number" min="3" max="30" value="${floor.grid_rows}" required></label><label class="dialog-label">Columnas<input name="columns" type="number" min="3" max="30" value="${floor.grid_columns}" required></label><label class="dialog-label">Sillas en este piso<input name="seats" type="number" min="0" max="500" value="${floor.seat_count ?? 0}" required></label></div><p class="meta">Ajusta el ancho y alto relativo de cada línea. Un cambio no puede dejar mesas fuera de la grilla.</p><div class="grid-size-controls"><div><strong>Alto de filas</strong>${rowFields}</div><div><strong>Ancho de columnas</strong>${columnFields}</div></div>`,
        async (form) => {
          const rows = Number(form.get("rows"));
          const columns = Number(form.get("columns"));
          const rowSizes = Array.from({ length: rows }, (_, index) => Number(form.get(`row_size_${index}`) || 1));
          const columnSizes = Array.from({ length: columns }, (_, index) => Number(form.get(`column_size_${index}`) || 1));
          if (mapTables().some((table)=>table.floor_id===floor.id&&(table.grid_row+table.row_span>rows||table.grid_column+table.column_span>columns)))throw new Error("El nuevo tamaño dejaría una mesa fuera del piso.");
          Object.assign(floor,{grid_rows:rows,grid_columns:columns,seat_count:Number(form.get("seats")),row_sizes:rowSizes,column_sizes:columnSizes});
        },
        {reload:false},
      );
    });
    document.querySelectorAll("[data-kitchen-action]").forEach((b)=>b.onclick=()=>setKitchenProgress(b.dataset.entry,b.dataset.kitchenAction,b.hasAttribute("data-item")?Number(b.dataset.item):null,null));
    document.querySelectorAll("[data-kitchen-unit]").forEach((b)=>b.onclick=()=>setKitchenProgress(b.dataset.kitchenUnit,"unit_ready",Number(b.dataset.item),Number(b.dataset.unit)));
    document.querySelectorAll("[data-kitchen-stock]").forEach((b)=>b.onclick=()=>setKitchenProgress(b.dataset.kitchenStock,"unit_out_of_stock",Number(b.dataset.item),Number(b.dataset.unit)));
    document.querySelectorAll("[data-product-stock]").forEach((b)=>b.onclick=async()=>{const {error}=await supabase.rpc("set_catalog_stock_availability",{p_entity:"product",p_entity_id:b.dataset.productStock,p_is_available:false});if(error)toast(error.message||"No se pudo marcar fuera de stock.");else{toast("Producto marcado fuera de stock.");await refreshCatalog?.();}});
    document.querySelectorAll("[data-salon-delivered]").forEach((b)=>b.onclick=async()=>{const entry=data.service.find((item)=>item.id===b.dataset.salonDelivered);const {error}=await supabase.rpc("salon_mark_delivered",{p_entry_id:b.dataset.salonDelivered});if(error)toast(error.message);else{if(entry&&has("printing_systems"))await printTicket?.({type:"salon_order_delivered",data:{queue_entry_id:entry.id,source_order_id:entry.source_order_id,source_order_kind:entry.source_order_kind,location_id:entry.location_id,table_label:entry.table_label,note:entry.order_note,items:entry.items}});toast("Pedido marcado como entregado.");await loadSalon();}});
    if (data.editingMap) document.querySelectorAll("[data-table]").forEach((el) => {
      const table = mapTables().find((item) => item.id === el.dataset.table);
      if (!table) return;
      el.onpointerdown = (event) => {
        if (table.status === "occupied") { toast("No se puede mover una mesa ocupada."); return; }
        const previousPress = data.press;
        clearTimeout(data.press?.timer);
        clearTimeout(data.press?.menuTimer);
        if (previousPress) document.querySelector(`[data-table="${previousPress.id}"]`)?.classList.remove("can-drag", "is-dragging");
        el.setPointerCapture?.(event.pointerId);
        const press = { id: table.id, x: event.clientX, y: event.clientY, movable: false, dragged: false, timer: null, menuTimer: null };
        data.press = press;
        press.timer = setTimeout(() => {
          if (data.press !== press) return;
          press.movable = true;
          el.classList.add("can-drag");
          press.menuTimer = setTimeout(() => {
            if (data.press !== press || press.dragged) return;
            el.classList.remove("can-drag");
            data.press = null;
            salonOptions(table);
          }, 4000);
        }, 3000);
      };
      el.onpointermove = (event) => {
        const press = data.press;
        if (!press || press.id !== table.id || !press.movable) return;
        if (Math.abs(event.clientX - press.x) + Math.abs(event.clientY - press.y) < 8) return;
        press.dragged = true;
        clearTimeout(press.menuTimer);
        data.dragging = table.id;
        el.classList.add("is-dragging");
        el.style.setProperty("--drag-x", `${event.clientX - press.x}px`);
        el.style.setProperty("--drag-y", `${event.clientY - press.y}px`);
      };
      el.onpointerup = async (event) => {
        const press = data.press;
        if (!press || press.id !== table.id) return;
        clearTimeout(press.timer);
        clearTimeout(press.menuTimer);
        data.press = null;
        el.classList.remove("can-drag", "is-dragging");
        el.style.removeProperty("--drag-x");
        el.style.removeProperty("--drag-y");
        if (!press.dragged) return;
        const floor = mapFloors().find((item) => item.id === table.floor_id);
        const grid = el.closest(".salon-map-grid");
        const cell = floor && grid ? tableDropCell(event, grid, floor, table) : null;
        if (!cell) {
          data.dragging = null;
          return;
        }
        data.dragging = null;
        const collision = mapTables().some((other)=>other.id!==table.id&&other.floor_id===table.floor_id&&cell.row<other.grid_row+other.row_span&&cell.row+table.row_span>other.grid_row&&cell.column<other.grid_column+other.column_span&&cell.column+table.column_span>other.grid_column);
        if (collision) { toast("Ese espacio está ocupado por otra mesa."); return; }
        table.grid_row=cell.row;table.grid_column=cell.column;refreshView();
      };
      el.onpointercancel = () => {
        clearTimeout(data.press?.timer);
        clearTimeout(data.press?.menuTimer);
        data.press = null;
        data.dragging = null;
        el.classList.remove("can-drag", "is-dragging");
        el.style.removeProperty("--drag-x");
        el.style.removeProperty("--drag-y");
      };
    });
  }
  return { enter, cleanup, render: renderWorkspace, bind, headerButton, enqueueOrder, cancelOrder, linkOpenOrder, getOpenOrderTable, clearOpenOrderTable, hasOpenOrderQueue, has, state: data };
}
