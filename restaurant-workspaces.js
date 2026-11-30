// Workspaces opcionales: CRM demostrativo, Delivery próximamente, KDS y mapa Salón.
export default function createRestaurantWorkspaces({ supabase, state, render: refreshView, toast, esc, money, navigate, refreshCatalog, hasActiveOrder, printTicket }) {
  const data = { page: "", loading: false, error: "", floors: [], tables: [], draftFloors: null, draftTables: null, mapBaseline: null, savingMap: false, kitchen: [], service: [], settings: {}, floorId: "", editingMap: false, selectedTableId: "", editorTool: "select", placingDoor: false, deletingTableIds: [], deletingFloorIds: [], poll: null, press: null, dragging: null, resizingTrack: null, moveHighlightId: "", crmQuery: "", crmTab: "clientes" };
  const needs = () => state.restaurantNeeds || [];
  const has = (need) => needs().includes(need);
  const isAdmin = () => state.roleKey === "admin" || state.role === "Administrador";
  const isEmployee = () => state.roleKey === "employee" || state.role === "Empleado";
  const escText = (value) => esc(String(value ?? ""));
  const mapFloors = () => data.editingMap && data.draftFloors ? data.draftFloors : data.floors;
  const mapTables = () => data.editingMap && data.draftTables ? data.draftTables : data.tables;
  const mapSnapshot = (floors = mapFloors(), tables = mapTables()) => JSON.stringify({
    floors: floors.map(({ id, name, sort_order, grid_rows, grid_columns, seat_count, row_sizes, column_sizes, doors }) => ({ id, name, sort_order, grid_rows, grid_columns, seat_count, row_sizes, column_sizes, doors: doors || [] })),
    tables: tables.map(({ id, floor_id, table_number, grid_row, grid_column, row_span, column_span, fusion_group_id }) => ({ id, floor_id, table_number, grid_row, grid_column, row_span, column_span, fusion_group_id: fusion_group_id || null })),
  });
  const mapHasChanges = () => Boolean(data.mapBaseline && mapSnapshot() !== data.mapBaseline);
  const updateMapSaveState = () => {
    const button = document.getElementById("salon-save-map");
    if (!button) return;
    const changed = mapHasChanges();
    button.disabled = !changed || data.savingMap;
    button.classList.toggle("is-active", changed && !data.savingMap);
    button.title = data.savingMap ? "Guardando cambios" : "Guardar cambios";
  };
  const startMapEdit = () => {
    data.draftFloors = structuredClone(data.floors);
    data.draftTables = structuredClone(data.tables);
    data.deletingTableIds = [];
    data.deletingFloorIds = [];
    data.selectedTableId = "";
    data.editorTool = "select";
    data.placingDoor = false;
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
    data.loading = true; data.error = ""; if (!data.editingMap) refreshView();
    const [floors, tables, queue] = await Promise.all([
      supabase.from("salon_floors").select("id,name,sort_order,grid_rows,grid_columns,seat_count,row_sizes,column_sizes,doors").order("sort_order"),
      supabase.from("salon_tables").select("id,floor_id,table_number,grid_row,grid_column,row_span,column_span,fusion_group_id,status").order("table_number"),
      supabase.from("salon_service_entries").select("id,kitchen_entry_id,source_order_id,source_order_kind,location_id,table_id,table_label,order_note,items,status,queued_at,delivered_at").eq("status","ready").order("queued_at"),
    ]);
    const failure = floors.error || tables.error || queue.error;
    if (failure) data.error = "No se pudo cargar Salón. Aplica la migración de espacios de trabajo y vuelve a intentarlo.";
    data.floors = floors.data || []; data.tables = tables.data || []; data.service = queue.data || [];
    if (!data.floorId || !mapFloors().some((x) => x.id === data.floorId)) data.floorId = mapFloors()[0]?.id || "";
    data.loading = false; if (!data.editingMap) refreshView();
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
    data.selectedTableId = "";
    data.editorTool = "select";
    data.placingDoor = false;
    data.deletingTableIds = [];
    data.deletingFloorIds = [];
    data.dragging = null;
    data.resizingTrack = null;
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
    const tracks = (axis) => {
      const values = axis === "row" ? (floor?.row_sizes || []) : (floor?.column_sizes || []);
      const total = values.reduce((sum, value) => sum + Number(value || 1), 0) || 1;
      let running = 0;
      return values.slice(0, -1).map((value, index) => { running += Number(value || 1); return `<button type="button" class="salon-track-handle salon-track-handle-${axis}" data-resize-axis="${axis}" data-resize-index="${index}" style="${axis === "row" ? `top:${(running / total * 100).toFixed(3)}%` : `left:${(running / total * 100).toFixed(3)}%`}" aria-label="Ajustar ${axis === "row" ? `alto de fila ${index + 1}` : `ancho de columna ${index + 1}`}"><span>${axis === "row" ? "↕" : "↔"}</span></button>`; }).join("");
    };
    const doors = (floor?.doors || []).map((door, index) => {
      const horizontal = door.edge === "top" || door.edge === "bottom";
      const placement = horizontal ? `left:${((door.index + .5) / floor.grid_columns * 100).toFixed(2)}%;top:${door.edge === "top" ? "0" : "100%"}` : `top:${((door.index + .5) / floor.grid_rows * 100).toFixed(2)}%;left:${door.edge === "left" ? "0" : "100%"}`;
      return `<button type="button" class="salon-door salon-door-${door.edge}" style="${placement}" data-door-index="${index}" aria-label="Puerta en borde ${door.edge}, posición ${door.index + 1}"></button>`;
    }).join("");
    const doorSlots = data.editingMap && data.placingDoor ? [["top", floor?.grid_columns || 0], ["bottom", floor?.grid_columns || 0], ["left", floor?.grid_rows || 0], ["right", floor?.grid_rows || 0]].map(([edge, count]) => Array.from({ length: count }, (_, index) => { const position = edge === "top" || edge === "bottom" ? `left:${((index + .5) / floor.grid_columns * 100).toFixed(2)}%;top:${edge === "top" ? "0" : "100%"}` : `top:${((index + .5) / floor.grid_rows * 100).toFixed(2)}%;left:${edge === "left" ? "0" : "100%"}`; const active = (floor.doors || []).some((door) => door.edge === edge && door.index === index); return `<button type="button" class="salon-door-slot ${active ? "is-active" : ""} salon-door-slot-${edge}" style="${position}" data-door-edge="${edge}" data-door-position="${index}" aria-label="${active ? "Quitar" : "Colocar"} puerta en ${edge}, segmento ${index + 1}"></button>`; }).join("")).join("") : "";
    const grid = floor ? `<div class="salon-map-stage ${data.editingMap ? "is-editing" : ""}"><div class="salon-map-grid ${data.editingMap ? "is-editing" : ""}" style="--map-cols:${floor.grid_columns};--map-rows:${floor.grid_rows};grid-template-columns:${(floor.column_sizes || Array(floor.grid_columns).fill(1)).map((x)=>`${Number(x)}fr`).join(" ")};grid-template-rows:${(floor.row_sizes || Array(floor.grid_rows).fill(1)).map((x)=>`${Number(x)}fr`).join(" ")}">${tables.map((table) => `<button type="button" class="salon-table ${data.editingMap ? "is-editing" : ""} ${table.status === "occupied" ? "is-occupied" : ""} ${table.fusion_group_id ? "is-fused" : ""} ${data.selectedTableId === table.id ? "is-selected" : ""} ${data.dragging === table.id ? "is-dragging" : ""}" aria-label="Mesa ${table.table_number}, ${table.status === "occupied" ? "ocupada" : "libre"}" style="grid-row:${table.grid_row+1}/span ${table.row_span};grid-column:${table.grid_column+1}/span ${table.column_span}" data-table="${table.id}" data-number="${table.table_number}"><span class="salon-table-number">${table.table_number}</span></button>`).join("")}</div>${data.editingMap ? `${tracks("row")}${tracks("column")}${doors}${doorSlots}<button class="salon-edge-add salon-edge-add-column" data-add-track="column" type="button" aria-label="Agregar columna"></button><button class="salon-edge-add salon-edge-add-row" data-add-track="row" type="button" aria-label="Agregar fila"></button>` : doors}</div>` : '<div class="empty salon-empty">Crea un piso desde la lista de pisos para empezar.</div>';
    const mapHead = `<header class="salon-canvas-head"><strong>${escText(floor?.name || "Salón")}</strong><span>${floor ? `${floor.grid_rows} × ${floor.grid_columns}${data.settings.salon_show_seats && floor.seat_count != null ? ` · ${floor.seat_count} sillas` : ""}` : "Sin pisos"}</span></header>`;
    const editorTools = `<nav class="salon-tool-rail" aria-label="Herramientas del mapa"><button class="salon-tool ${data.editorTool === "select" ? "is-active" : ""}" data-salon-tool="select" type="button" aria-label="Editar mesa seleccionada" title="Editar mesa seleccionada" ${floorTables.some((item) => item.id === data.selectedTableId && item.status !== "occupied") ? "" : "disabled"}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 20 4.5-.9L20 7.6 16.4 4 4.9 15.5 4 20Z"/><path d="m14.8 5.7 3.5 3.5"/></svg></button><button class="salon-tool ${data.editorTool === "table" ? "is-active" : ""}" data-salon-tool="table" type="button" aria-label="Agregar mesa" title="Agregar mesa"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16M6 8l1 12m11-12-1 12M8 12h8"/><path d="M12 3v4m-2-2h4"/></svg></button><button class="salon-tool ${data.editorTool === "door" ? "is-active" : ""}" data-salon-tool="door" type="button" aria-label="Colocar puerta" title="Colocar o quitar puerta"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V3h14v18M8 21V6l8 2v13M13 14h.1"/></svg></button><button class="salon-tool" data-salon-tool="seats" type="button" aria-label="Cantidad de sillas" title="Cantidad de sillas"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4a2 2 0 1 1 4 0v4H7V4Zm6 0a2 2 0 1 1 4 0v4h-4V4ZM6 9h12v5H6zM8 14l-1 6m10-6 1 6m-6-6v6"/></svg></button><button class="salon-tool" data-salon-tool="grid" type="button" aria-label="Filas y columnas" title="Filas y columnas"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v16H4zM4 10h16M10 4v16M16 4v16M4 16h16"/></svg></button><button class="salon-tool" data-salon-tool="floors" type="button" aria-label="Lista de pisos" title="Lista de pisos"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12M3 6h.1M3 12h.1M3 18h.1"/></svg></button></nav>`;
    const viewer = `<div class="salon-layout"><section class="panel salon-map-panel">${mapHead}${grid}</section><section class="panel salon-service-panel"><div class="panel-head"><div><div class="panel-title">Listos para entregar</div><div class="meta">${data.service.length} pedidos esperan en Salón</div></div></div><div class="salon-service-list">${data.service.map((entry) => `<article class="salon-service-card"><div class="salon-service-title"><strong>${escText(entry.table_label || `Pedido ${entry.source_order_id.slice(0,8)}`)}</strong><span class="meta">${formatTime(entry.queued_at)}</span></div>${entry.order_note ? `<p>${escText(entry.order_note)}</p>` : ""}<ul>${(entry.items || []).map((item) => {
      const isKitchenOrder = entry.kitchen_entry_id && Array.isArray(item.units);
      const readyCount = isKitchenOrder ? item.units.filter((unit) => unit.status === "ready").length : Number(item.quantity || 0);
      const unavailableCount = isKitchenOrder ? item.units.filter((unit) => unit.status === "out_of_stock").length : 0;
      const name = escText([item.name, item.variant_name].filter(Boolean).join(" · "));
      return `<li>${readyCount > 0 ? `${readyCount} × ${name}` : `Sin unidades disponibles · ${name}`}${unavailableCount > 0 ? ` · ${unavailableCount} sin stock` : ""}</li>`;
    }).join("")}</ul><button class="btn primary" data-salon-delivered="${entry.id}">Marcar como entregado</button></article>`).join("") || '<div class="empty">No hay pedidos esperando entrega.</div>'}</div></section></div>`;
    const editor = `<div class="salon-editor-layout"><section class="panel salon-editor-canvas">${mapHead}${data.placingDoor ? '<p class="salon-map-hint">Selecciona un segmento del borde para colocar o quitar una puerta.</p>' : data.editorTool === "table" ? '<p class="salon-map-hint">Selecciona una celda vacía para colocar la mesa.</p>' : ""}${grid}</section>${editorTools}</div>`;
    return `${data.error ? `<div class="inline-error" role="alert">${escText(data.error)}</div>` : ""}${data.editingMap && mapHasChanges() ? '<div class="salon-unsaved-banner">Cambios del mapa sin guardar</div>' : ""}${data.loading ? '<div class="stats-loading-bar">Actualizando Salón…</div>' : ""}${data.editingMap ? editor : viewer}`;
  }
  function headerButton() {
    if (state.page !== "salon") return "";
    const canEdit = isAdmin() || (isEmployee() && (data.settings.salon_waiter_map_edit || data.settings.salon_host_map_edit));
    if (!canEdit) return "";
    const label = data.editingMap ? "Ver mapa" : "Editar mapa";
    const editToggle = `<button class="circular-on-header salon-edit-map-header ${!data.editingMap ? "is-active" : ""}" id="salon-edit-map" type="button" aria-label="${label}" title="${label}">${data.editingMap ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15.8 5.2 3 3M4 20l4.2-.8L19 8.4a2.1 2.1 0 0 0-3-3L5.2 16.2 4 20Z"/><path d="M4 20h6"/></svg>'}</button>`;
    const changed = mapHasChanges();
    const saveButton = data.editingMap ? `<button class="circular-on-header salon-save-map-header ${changed && !data.savingMap ? "is-active" : ""}" id="salon-save-map" type="button" aria-label="Guardar cambios" title="${data.savingMap ? "Guardando cambios" : "Guardar cambios"}" ${!changed || data.savingMap ? "disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h12l4 4v14H3V3h2Z"/><path d="M7 3v6h10V3M7 21v-7h10v7"/></svg></button>` : "";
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
    data.resizingTrack = null;
    data.selectedTableId = "";
    data.deletingTableIds = [];
    data.deletingFloorIds = [];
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
      const { error } = await supabase.rpc("salon_save_map_v2", {
        p_floors: data.draftFloors.map(({ id, name, sort_order, grid_rows, grid_columns, seat_count, row_sizes, column_sizes, doors }) => ({ id, name, sort_order, grid_rows, grid_columns, seat_count, row_sizes, column_sizes, doors: doors || [] })),
        p_tables: data.draftTables.map(({ id, floor_id, table_number, grid_row, grid_column, row_span, column_span, fusion_group_id }) => ({ id, floor_id, table_number, grid_row, grid_column, row_span, column_span, fusion_group_id: fusion_group_id || null })),
        p_delete_floor_ids: data.deletingFloorIds,
        p_delete_table_ids: data.deletingTableIds,
      });
      if (error) throw error;
      data.floors = structuredClone(data.draftFloors);
      data.tables = structuredClone(data.draftTables);
      data.draftFloors = structuredClone(data.floors);
      data.draftTables = structuredClone(data.tables);
      data.mapBaseline = mapSnapshot(data.draftFloors, data.draftTables);
      data.deletingFloorIds = [];
      data.deletingTableIds = [];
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
    if (message.includes("salon_table_has_activity")) return "No se puede eliminar una mesa vinculada a pedidos abiertos o pendientes.";
    if (message.includes("salon_floor_has_tables")) return "Elimina las mesas del piso antes de eliminarlo.";
    if (message.includes("salon_map_conflict") || message.includes("salon_floor_would_cut_table")) return "El mapa se cruza o deja una mesa fuera del piso. Revisa las posiciones y dimensiones.";
    if (message.includes("salon_door_invalid")) return "Una puerta quedó fuera del borde del mapa. Corrige la grilla y vuelve a guardar.";
    if (message.includes("salon_floor_dimensions_invalid") || message.includes("salon_table_dimensions_invalid") || message.includes("salon_map_payload_invalid")) return "El mapa tiene dimensiones inválidas. Revisa el piso y sus mesas.";
    if (message.includes("salon_floor_name_taken")) return "Ya existe un piso con ese nombre.";
    if (message.includes("salon_map_permission_denied")) return "Tu cuenta no tiene permiso para editar el mapa.";
    return message || "No se pudo guardar el mapa.";
  }
  function addDraftFloor({ name = "", rows = 8, columns = 8 } = {}) {
    const cleanName = String(name).trim();
    if (!cleanName) throw new Error("Escribe el nombre del piso.");
    if (mapFloors().some((floor) => floor.name.trim().toLowerCase() === cleanName.toLowerCase())) throw new Error("Ya existe un piso con ese nombre.");
    const id = crypto.randomUUID();
    data.draftFloors.push({ id, name: cleanName, sort_order: Math.max(-1, ...mapFloors().map((floor) => Number(floor.sort_order) || 0)) + 1, grid_rows: rows, grid_columns: columns, seat_count: null, row_sizes: Array(rows).fill(1), column_sizes: Array(columns).fill(1), doors: [] });
    data.floorId = id;
    data.selectedTableId = "";
  }
  function addDraftTableAt(row = 0, column = 0) {
    const floor = mapFloors().find((item) => item.id === data.floorId);
    if (!floor) return toast("Crea o selecciona un piso primero.");
    const tables = mapTables();
    const number = Array.from({ length: 100 }, (_, index) => index + 1).find((candidate) => !tables.some((table) => table.table_number === candidate));
    if (!number) return toast("El restaurante ya alcanzó el límite de 100 mesas.");
    const collision = (r, c) => tables.some((table) => table.floor_id === floor.id && r < table.grid_row + table.row_span && r + 1 > table.grid_row && c < table.grid_column + table.column_span && c + 1 > table.grid_column);
    let cell = { row, column };
    if (cell.row < 0 || cell.row >= floor.grid_rows || cell.column < 0 || cell.column >= floor.grid_columns || collision(cell.row, cell.column)) {
      cell = null;
      for (let r = 0; r < floor.grid_rows && !cell; r += 1) for (let c = 0; c < floor.grid_columns && !cell; c += 1) if (!collision(r, c)) { cell = { row: r, column: c }; break; }
    }
    if (!cell) return toast("No hay una celda libre para agregar una mesa.");
    const table = { id: crypto.randomUUID(), floor_id: floor.id, table_number: number, grid_row: cell.row, grid_column: cell.column, row_span: 1, column_span: 1, fusion_group_id: null, status: "free" };
    data.draftTables.push(table);
    data.selectedTableId = table.id;
    data.editorTool = "select";
    refreshView();
  }
  function updateGridStyle(floor) {
    const grid = document.querySelector(".salon-map-grid");
    if (!grid || !floor) return;
    grid.style.gridTemplateRows = (floor.row_sizes || Array(floor.grid_rows).fill(1)).map((value) => `${Number(value || 1)}fr`).join(" ");
    grid.style.gridTemplateColumns = (floor.column_sizes || Array(floor.grid_columns).fill(1)).map((value) => `${Number(value || 1)}fr`).join(" ");
  }
  function resizeGridTrack(axis, index, delta) {
    const floor = mapFloors().find((item) => item.id === data.floorId);
    if (!floor) return;
    const key = axis === "row" ? "row_sizes" : "column_sizes";
    const sizes = floor[key] || Array(axis === "row" ? floor.grid_rows : floor.grid_columns).fill(1);
    const element = document.querySelector(".salon-map-grid");
    const rect = element?.getBoundingClientRect();
    const basis = axis === "row" ? rect?.height : rect?.width;
    if (!basis || index < 0 || index + 1 >= sizes.length) return;
    const a = Number(sizes[index] || 1), b = Number(sizes[index + 1] || 1), scale = sizes.reduce((sum, value) => sum + Number(value || 1), 0);
    const proposed = delta / basis * scale;
    const change = Math.max(-Math.min(a - .5, 4 - b), Math.min(4 - a, b - .5, proposed));
    if (Math.abs(change) < .002) return;
    sizes[index] = Number((a + change).toFixed(3));
    sizes[index + 1] = Number((b - change).toFixed(3));
    floor[key] = sizes;
    updateGridStyle(floor);
    updateMapSaveState();
  }
  function changeGridCount(axis, delta) {
    const floor = mapFloors().find((item) => item.id === data.floorId);
    if (!floor) return toast("Selecciona un piso primero.");
    const dimension = axis === "row" ? "grid_rows" : "grid_columns";
    const sizeKey = axis === "row" ? "row_sizes" : "column_sizes";
    const next = floor[dimension] + delta;
    if (next < 3 || next > 30) return toast("La grilla debe tener entre 3 y 30 filas o columnas.");
    if (delta < 0) {
      const outside = mapTables().some((table) => table.floor_id === floor.id && (axis === "row" ? table.grid_row + table.row_span > next : table.grid_column + table.column_span > next));
      if (outside) return toast(`Mueve o elimina las mesas de la última ${axis === "row" ? "fila" : "columna"} antes de quitarla.`);
    }
    floor[dimension] = next;
    floor[sizeKey] = [...(floor[sizeKey] || Array(next - delta).fill(1))];
    if (delta > 0) floor[sizeKey].push(1); else floor[sizeKey].pop();
    if (delta < 0) floor.doors = (floor.doors || []).filter((door) => !(axis === "row" ? ["left", "right"].includes(door.edge) && door.index >= next : ["top", "bottom"].includes(door.edge) && door.index >= next));
    refreshView();
  }
  function openGridDialog() {
    const floor = mapFloors().find((item) => item.id === data.floorId);
    if (!floor) return toast("Selecciona un piso primero.");
    const d = document.createElement("dialog"); d.className = "password-dialog salon-dialog salon-grid-dialog";
    d.innerHTML = `<div class="panel-title">Filas y columnas</div><div class="salon-grid-counts"><div><span>Filas</span><button type="button" data-count="row" data-delta="1" aria-label="Agregar fila">+</button><strong data-count-value="row">${floor.grid_rows}</strong><button type="button" data-count="row" data-delta="-1" aria-label="Quitar última fila">−</button></div><div><span>Columnas</span><button type="button" data-count="column" data-delta="1" aria-label="Agregar columna">+</button><strong data-count-value="column">${floor.grid_columns}</strong><button type="button" data-count="column" data-delta="-1" aria-label="Quitar última columna">−</button></div></div><div class="dialog-actions"><button type="button" class="btn secondary" data-close>Cerrar</button></div>`;
    document.body.append(d); d.showModal();
    d.querySelectorAll("[data-count]").forEach((button) => button.onclick = () => { changeGridCount(button.dataset.count, Number(button.dataset.delta)); const current = mapFloors().find((item) => item.id === data.floorId); if (!current) return; d.querySelector('[data-count-value="row"]').textContent = current.grid_rows; d.querySelector('[data-count-value="column"]').textContent = current.grid_columns; });
    d.querySelector("[data-close]").onclick = () => d.close(); d.addEventListener("close", () => d.remove());
  }
  function openSeatDialog() {
    const floor = mapFloors().find((item) => item.id === data.floorId);
    if (!floor) return toast("Selecciona un piso primero.");
    showDialog("Cantidad de sillas", `<input class="salon-seat-input" name="seats" type="number" inputmode="numeric" min="0" max="500" step="1" value="${floor.seat_count ?? 0}" required aria-label="Cantidad de sillas">`, async (form) => { const value = Number(form.get("seats")); if (!Number.isInteger(value) || value < 0 || value > 500) throw new Error("Ingresa un número entero entre 0 y 500."); floor.seat_count = value; }, { reload: false, bare: true });
  }
  function openFloorsDialog() {
    const d = document.createElement("dialog"); d.className = "password-dialog salon-dialog salon-floors-dialog";
    const rows = () => mapFloors().map((floor) => { const count = mapTables().filter((table) => table.floor_id === floor.id).length; return `<div class="salon-floor-row"><button type="button" class="salon-floor-choice ${floor.id === data.floorId ? "is-active" : ""}" data-select-floor="${floor.id}"><strong>${escText(floor.name)}</strong><span>${count} ${count === 1 ? "mesa" : "mesas"} · ${floor.grid_rows} × ${floor.grid_columns}</span></button><button type="button" class="salon-floor-delete" data-delete-floor="${floor.id}" aria-label="Eliminar ${escText(floor.name)}" title="${count ? "Elimina sus mesas primero" : "Eliminar piso"}" ${count ? "disabled" : ""}>×</button></div>`; }).join("") || '<p class="meta salon-floor-empty">Aún no hay pisos.</p>';
    const draw = () => { d.innerHTML = `<div class="panel-title">Pisos</div><div class="salon-floor-list">${rows()}</div><div class="dialog-actions"><button type="button" class="btn secondary" data-close>Cerrar</button><button type="button" class="btn primary" data-add-floor>＋ Agregar piso</button></div>`; d.querySelector("[data-close]").onclick = () => d.close(); d.querySelector("[data-add-floor]").onclick = () => { d.close(); showDialog("Agregar piso", '<label class="dialog-label">Nombre del piso<input name="name" maxlength="40" required placeholder="Ej. Primer piso"></label><div class="settings-form-grid"><label class="dialog-label">Filas<input name="rows" type="number" min="3" max="30" value="8" required></label><label class="dialog-label">Columnas<input name="columns" type="number" min="3" max="30" value="8" required></label></div>', async (form) => addDraftFloor({ name: form.get("name"), rows: Number(form.get("rows")), columns: Number(form.get("columns")) }), { reload: false }); }; d.querySelectorAll("[data-select-floor]").forEach((button) => button.onclick = () => { data.floorId = button.dataset.selectFloor; data.selectedTableId = ""; d.close(); refreshView(); }); d.querySelectorAll("[data-delete-floor]").forEach((button) => button.onclick = () => { const id = button.dataset.deleteFloor; const floor = mapFloors().find((item) => item.id === id); if (!floor || mapTables().some((table) => table.floor_id === id)) return; data.draftFloors = mapFloors().filter((item) => item.id !== id); if (data.floors.some((item) => item.id === id)) data.deletingFloorIds.push(id); data.floorId = data.draftFloors[0]?.id || ""; draw(); refreshView(); }); };
    draw(); document.body.append(d); d.showModal(); d.addEventListener("close", () => d.remove());
  }
  function openTableEditor(table) {
    if (!table || table.status === "occupied") return toast("No se puede editar una mesa ocupada.");
    const allTables = mapTables();
    const neighbors = allTables.filter((other) => other.id !== table.id && other.floor_id === table.floor_id && !other.fusion_group_id && other.status === "free" && (((table.grid_row + table.row_span === other.grid_row || other.grid_row + other.row_span === table.grid_row) && table.grid_column < other.grid_column + other.column_span && table.grid_column + table.column_span > other.grid_column) || ((table.grid_column + table.column_span === other.grid_column || other.grid_column + other.column_span === table.grid_column) && table.grid_row < other.grid_row + other.row_span && table.grid_row + table.row_span > other.grid_row)));
    const d = document.createElement("dialog"); d.className = "password-dialog salon-dialog salon-table-dialog";
    d.innerHTML = `<form method="dialog"><div class="panel-title">Mesa ${table.table_number}</div><div class="settings-form-grid"><label class="dialog-label">Número<select name="number">${Array.from({ length: 100 }, (_, index) => index + 1).filter((number) => number === table.table_number || !allTables.some((item) => item.id !== table.id && item.table_number === number)).map((number) => `<option value="${number}" ${number === table.table_number ? "selected" : ""}>Mesa ${number}</option>`).join("")}</select></label><label class="dialog-label">Filas<input name="rows" type="number" min="1" max="10" value="${table.row_span}" required></label><label class="dialog-label">Columnas<input name="columns" type="number" min="1" max="10" value="${table.column_span}" required></label>${neighbors.length ? `<label class="dialog-label">Fusionar con<select name="neighbor"><option value="">No fusionar</option>${neighbors.map((item) => `<option value="${item.id}">Mesa ${item.table_number}</option>`).join("")}</select></label>` : table.fusion_group_id ? '<button type="button" class="rowaction" data-unfuse>Deshacer fusión</button>' : '<p class="meta">Para fusionar, otra mesa libre debe tocar uno de sus lados.</p>'}</div><p class="password-error" role="alert"></p><div class="dialog-actions salon-table-actions"><button type="button" class="btn danger-action" data-delete>Eliminar mesa</button><span></span><button type="button" class="btn secondary" data-close>Cancelar</button><button type="submit" class="btn primary">Guardar cambios</button></div></form>`;
    document.body.append(d); d.showModal(); const form = d.querySelector("form");
    d.querySelector("[data-close]").onclick = () => d.close();
    d.querySelector("[data-delete]").onclick = () => { const group = table.fusion_group_id; if (group) allTables.filter((item) => item.fusion_group_id === group && item.id !== table.id).forEach((item) => { item.fusion_group_id = null; }); data.draftTables = allTables.filter((item) => item.id !== table.id); if (data.tables.some((item) => item.id === table.id)) data.deletingTableIds.push(table.id); data.selectedTableId = ""; d.close(); refreshView(); };
    d.querySelector("[data-unfuse]")?.addEventListener("click", () => { allTables.filter((item) => item.fusion_group_id === table.fusion_group_id).forEach((item) => { item.fusion_group_id = null; }); d.close(); refreshView(); });
    form.onsubmit = (event) => { event.preventDefault(); const number = Number(new FormData(form).get("number")), rowSpan = Number(new FormData(form).get("rows")), columnSpan = Number(new FormData(form).get("columns")), neighborId = new FormData(form).get("neighbor"), floor = mapFloors().find((item) => item.id === table.floor_id); const error = form.querySelector(".password-error"); error.textContent = ""; if (allTables.some((item) => item.id !== table.id && item.table_number === number)) { error.textContent = "Ese número ya está ocupado."; return; } if (!floor || table.grid_row + rowSpan > floor.grid_rows || table.grid_column + columnSpan > floor.grid_columns) { error.textContent = "La mesa no cabe dentro del piso."; return; } if (allTables.some((other) => other.id !== table.id && other.floor_id === table.floor_id && table.grid_row < other.grid_row + other.row_span && table.grid_row + rowSpan > other.grid_row && table.grid_column < other.grid_column + other.column_span && table.grid_column + columnSpan > other.grid_column)) { error.textContent = "Ese espacio está ocupado por otra mesa."; return; } if (table.fusion_group_id) allTables.filter((item) => item.fusion_group_id === table.fusion_group_id).forEach((item) => { item.fusion_group_id = null; }); table.table_number = number; table.row_span = rowSpan; table.column_span = columnSpan; if (neighborId) { const neighbor = allTables.find((item) => item.id === neighborId); if (neighbor) { const groupId = crypto.randomUUID(); table.fusion_group_id = groupId; neighbor.fusion_group_id = groupId; } } d.close(); refreshView(); };
    d.addEventListener("close", () => d.remove());
  }
  function showDialog(title, body, onSave, { reload = true, bare = false } = {}) {
    const d = document.createElement("dialog"); d.className = `password-dialog salon-dialog${bare ? " salon-dialog-bare" : ""}`;
    d.innerHTML = `<form method="dialog"><div class="panel-title">${escText(title)}</div>${body}<p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-close>Cancelar</button><button type="submit" class="btn primary">Guardar</button></div></form>`;
    document.body.append(d); const f = d.querySelector("form"); d.showModal(); d.querySelector("[data-close]").onclick = () => d.close();
    f.onsubmit = async (e) => { e.preventDefault(); const b = f.querySelector('[type="submit"]'); b.disabled = true; try { await onSave(new FormData(f)); d.close(); if (reload) await loadSalon(); else refreshView(); } catch (error) { f.querySelector(".password-error").textContent = error.message || "No se pudo guardar."; b.disabled = false; } };
    d.addEventListener("close", () => d.remove());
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
    document.querySelectorAll("[data-table]").forEach((el)=>el.onclick=()=>{const table=(data.editingMap?mapTables():data.tables).find((item)=>item.id===el.dataset.table);if(!table)return;if(data.editingMap){if(data.editorTool==="table"){toast("Elige una celda libre para agregar una mesa.");return;}data.selectedTableId=table.id;refreshView();return;}const floor=data.floors.find((item)=>item.id===table.floor_id);if(table.status==="occupied"){toast("Mesa ocupada. Revisa el pedido desde Flujo de pedidos.");return;}if(hasActiveOrder?.()){toast("Termina, publica o cancela el pedido actual antes de abrir otra mesa.");return;}state.orderTableId=table.id;state.orderTableLabel=data.floors.length>1?`${floor?.name || "Piso"} · Mesa ${table.table_number}`:`Mesa ${table.table_number}`;navigate("orders");});
    document.getElementById("salon-edit-map")?.addEventListener("click",()=>data.editingMap?requestMapExit():startMapEdit());
    document.getElementById("salon-save-map")?.addEventListener("click",saveMapDraft);
    document.querySelectorAll("[data-salon-tool]").forEach((button) => button.onclick = () => { const tool = button.dataset.salonTool; if (tool === "select") { openTableEditor(mapTables().find((table) => table.id === data.selectedTableId)); return; } if (tool === "seats") { openSeatDialog(); return; } if (tool === "grid") { openGridDialog(); return; } if (tool === "floors") { openFloorsDialog(); return; } data.placingDoor = tool === "door" ? !data.placingDoor : false; data.editorTool = data.placingDoor ? "door" : tool; refreshView(); });
    document.querySelectorAll("[data-add-track]").forEach((button) => button.onclick = () => changeGridCount(button.dataset.addTrack, 1));
    document.querySelectorAll("[data-door-edge]").forEach((button) => button.onclick = () => { const floor = mapFloors().find((item) => item.id === data.floorId); if (!floor) return; const door = { edge: button.dataset.doorEdge, index: Number(button.dataset.doorPosition) }; const doors = floor.doors || []; const existing = doors.findIndex((item) => item.edge === door.edge && item.index === door.index); if (existing >= 0) doors.splice(existing, 1); else doors.push(door); floor.doors = doors; refreshView(); });
    document.querySelectorAll("[data-resize-axis]").forEach((handle) => {
      handle.onpointerdown = (event) => { event.preventDefault(); event.stopPropagation(); const axis = handle.dataset.resizeAxis; const index = Number(handle.dataset.resizeIndex); const floor = mapFloors().find((item) => item.id === data.floorId); const sizes = axis === "row" ? floor?.row_sizes : floor?.column_sizes; if (!sizes) return; data.resizingTrack = { pointerId: event.pointerId, axis, index, start: axis === "row" ? event.clientY : event.clientX, last: axis === "row" ? event.clientY : event.clientX }; handle.setPointerCapture?.(event.pointerId); };
      handle.onpointermove = (event) => { const resize = data.resizingTrack; if (!resize || resize.pointerId !== event.pointerId) return; const current = resize.axis === "row" ? event.clientY : event.clientX; resizeGridTrack(resize.axis, resize.index, current - resize.last); resize.last = current; };
      handle.onpointerup = (event) => { if (data.resizingTrack?.pointerId !== event.pointerId) return; data.resizingTrack = null; refreshView(); };
      handle.onpointercancel = () => { data.resizingTrack = null; refreshView(); };
    });
    document.querySelector(".salon-map-grid.is-editing")?.addEventListener("click", (event) => { const grid = event.currentTarget; if (event.target.closest("[data-table], [data-door-edge], [data-resize-axis]")) return; if (data.editorTool !== "table") return; const floor = mapFloors().find((item) => item.id === data.floorId); if (!floor) return; const cell = tableDropCell(event, grid, floor, { row_span: 1, column_span: 1 }); if (cell) addDraftTableAt(cell.row, cell.column); });
    document.querySelectorAll("[data-table]").forEach((el) => {
      const table = mapTables().find((item) => item.id === el.dataset.table);
      if (!table || !data.editingMap) return;
      el.onpointerdown = (event) => { if (table.status === "occupied") return; event.preventDefault(); el.setPointerCapture?.(event.pointerId); data.press = { id: table.id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, dragged: false }; };
      el.onpointermove = (event) => { const press = data.press; if (!press || press.id !== table.id || press.pointerId !== event.pointerId) return; const dx = event.clientX - press.x, dy = event.clientY - press.y; if (!press.dragged && Math.abs(dx) + Math.abs(dy) < 5) return; press.dragged = true; data.dragging = table.id; el.classList.add("is-dragging"); el.style.setProperty("--drag-x", `${dx}px`); el.style.setProperty("--drag-y", `${dy}px`); };
      el.onpointerup = (event) => { const press = data.press; if (!press || press.id !== table.id || press.pointerId !== event.pointerId) return; data.press = null; if (!press.dragged) { data.selectedTableId = table.id; data.editorTool = "select"; refreshView(); return; } const floor = mapFloors().find((item) => item.id === table.floor_id); const grid = el.closest(".salon-map-grid"); const cell = floor && grid ? tableDropCell(event, grid, floor, table) : null; el.style.removeProperty("--drag-x"); el.style.removeProperty("--drag-y"); data.dragging = null; if (!cell) return refreshView(); const collision = mapTables().some((other) => other.id !== table.id && other.floor_id === table.floor_id && cell.row < other.grid_row + other.row_span && cell.row + table.row_span > other.grid_row && cell.column < other.grid_column + other.column_span && cell.column + table.column_span > other.grid_column); if (collision) { toast("Ese espacio está ocupado por otra mesa."); refreshView(); return; } table.grid_row = cell.row; table.grid_column = cell.column; data.selectedTableId = table.id; refreshView(); };
      el.onpointercancel = () => { if (data.press?.id === table.id) data.press = null; data.dragging = null; el.style.removeProperty("--drag-x"); el.style.removeProperty("--drag-y"); refreshView(); };
    });
    document.querySelectorAll("[data-kitchen-action]").forEach((b)=>b.onclick=()=>setKitchenProgress(b.dataset.entry,b.dataset.kitchenAction,b.hasAttribute("data-item")?Number(b.dataset.item):null,null));
    document.querySelectorAll("[data-kitchen-unit]").forEach((b)=>b.onclick=()=>setKitchenProgress(b.dataset.kitchenUnit,"unit_ready",Number(b.dataset.item),Number(b.dataset.unit)));
    document.querySelectorAll("[data-kitchen-stock]").forEach((b)=>b.onclick=()=>setKitchenProgress(b.dataset.kitchenStock,"unit_out_of_stock",Number(b.dataset.item),Number(b.dataset.unit)));
    document.querySelectorAll("[data-product-stock]").forEach((b)=>b.onclick=async()=>{const {error}=await supabase.rpc("set_catalog_stock_availability",{p_entity:"product",p_entity_id:b.dataset.productStock,p_is_available:false});if(error)toast(error.message||"No se pudo marcar fuera de stock.");else{toast("Producto marcado fuera de stock.");await refreshCatalog?.();}});
    document.querySelectorAll("[data-salon-delivered]").forEach((b)=>b.onclick=async()=>{const entry=data.service.find((item)=>item.id===b.dataset.salonDelivered);const {error}=await supabase.rpc("salon_mark_delivered",{p_entry_id:b.dataset.salonDelivered});if(error)toast(error.message);else{if(entry&&has("printing_systems"))await printTicket?.({type:"salon_order_delivered",data:{queue_entry_id:entry.id,source_order_id:entry.source_order_id,source_order_kind:entry.source_order_kind,location_id:entry.location_id,table_label:entry.table_label,note:entry.order_note,items:entry.items}});toast("Pedido marcado como entregado.");await loadSalon();}});
  }
  return { enter, cleanup, render: renderWorkspace, bind, headerButton, enqueueOrder, cancelOrder, linkOpenOrder, getOpenOrderTable, clearOpenOrderTable, hasOpenOrderQueue, has, state: data };
}
