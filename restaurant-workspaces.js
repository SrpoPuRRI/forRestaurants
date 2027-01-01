import { mountDeliveryAddressEditor, readDeliveryAddressReference } from "./delivery-address.js?v=delivery-address-v2";
import createCrmWorkspace from "./crm-workspace.js?v=crm-phone-digits-v2";
// Workspaces opcionales: CRM, Delivery, KDS y mapa Salón.
export default function createRestaurantWorkspaces({ supabase, state, render: refreshView, toast, esc, money, navigate, refreshCatalog, hasActiveOrder, printTicket, payDeliveryOrder, registerDeliveryMovement }) {
  const data = { page: "", loading: false, loadedSalonRestaurantId: null, error: "", floors: [], tables: [], draftFloors: null, draftTables: null, mapBaseline: null, savingMap: false, kitchen: [], service: [], servicePaymentStates: {}, settings: {}, locations: [], locationsLoaded: false, locationsAccessKey: null, locationId: null, locationIndex: 1, floorId: "", editingMap: false, selectedTableId: "", editorTool: "select", placingDoor: false, cellMenu: null, doorMenu: null, deletingTableIds: [], deletingFloorIds: [], poll: null, press: null, dragging: null, resizingTrack: null, layoutObserver: null, moveHighlightId: "", crmQuery: "", crmTab: "clientes", deliveryTasks: [], deliveryLocations: [], deliveryLocationId: "", deliveryLoading: false, deliveryRefreshQueued: false, deliveryError: "", deliveryPaymentDialog: null, deliveryPaymentTimer: null, deliveryPaymentLoading: false, deliveryPaymentRows: [], deliveryPaymentError: "", deliveryRealtimeChannel: null, deliveryRealtimeDebounce: null };
  const needs = () => state.restaurantNeeds || [];
  const has = (need) => needs().includes(need);
  const isAdmin = () => state.roleKey === "admin" || state.role === "Administrador";
  const hasRole = (key) => (state.roleKeys || []).includes(key) || state.roleKey === key;
  const canEditSalonMap = () => Boolean(data.locationId) && (isAdmin() ||
    (hasRole("waiter") && data.settings.salon_waiter_map_edit) ||
    (hasRole("host") && data.settings.salon_host_map_edit));
  const escText = (value) => esc(String(value ?? ""));
  const crm = createCrmWorkspace({ supabase, state, refresh: refreshView, esc, toast });
  const mapFloors = () => data.editingMap && data.draftFloors ? data.draftFloors : data.floors;
  const mapTables = () => data.editingMap && data.draftTables ? data.draftTables : data.tables;
  const cellKey = (row, column) => `${row}:${column}`;
  const isInsetCell = (floor, row, column) => (floor?.inset_cells || []).some((cell) => Number(cell.row) === row && Number(cell.column) === column);
  const normalizeDoor = (door, floor) => {
    if (door.side) return { row: Number(door.row), column: Number(door.column), side: door.side, span: Math.max(1, Number(door.span) || 1) };
    const edge = door.edge;
    const index = Number(door.index);
    if (edge === "top") return { row: 0, column: index, side: "top", span: 1 };
    if (edge === "bottom") return { row: Number(floor.grid_rows) - 1, column: index, side: "bottom", span: 1 };
    if (edge === "left") return { row: index, column: 0, side: "left", span: 1 };
    if (edge === "right") return { row: index, column: Number(floor.grid_columns) - 1, side: "right", span: 1 };
    return null;
  };
  const doorKey = (door) => `${door.row}:${door.column}:${door.side}:${door.span || 1}`;
  function floorPerimeter(floor) {
    if (!floor) return [];
    const sides = [[-1, 0, "top"], [0, 1, "right"], [1, 0, "bottom"], [0, -1, "left"]];
    const result = [];
    for (let row = 0; row < floor.grid_rows; row += 1) for (let column = 0; column < floor.grid_columns; column += 1) {
      if (isInsetCell(floor, row, column)) continue;
      for (const [dr, dc, side] of sides) {
        const neighborRow = row + dr, neighborColumn = column + dc;
        if (neighborRow < 0 || neighborRow >= floor.grid_rows || neighborColumn < 0 || neighborColumn >= floor.grid_columns || isInsetCell(floor, neighborRow, neighborColumn)) result.push({ row, column, side });
      }
    }
    return result;
  }
  const trackPercent = (floor, axis, index, center = true) => {
    const sizes = axis === "column" ? floor.column_sizes || Array(floor.grid_columns).fill(1) : floor.row_sizes || Array(floor.grid_rows).fill(1);
    const total = sizes.reduce((sum, value) => sum + Number(value || 1), 0) || 1;
    return ((sizes.slice(0, index).reduce((sum, value) => sum + Number(value || 1), 0) + (center ? Number(sizes[index] || 1) / 2 : 0)) / total * 100).toFixed(3);
  };
  const trackSpanPercent = (floor, axis, index, span) => {
    const sizes = axis === "column" ? floor.column_sizes || Array(floor.grid_columns).fill(1) : floor.row_sizes || Array(floor.grid_rows).fill(1);
    const total = sizes.reduce((sum, value) => sum + Number(value || 1), 0) || 1;
    return (sizes.slice(index, index + span).reduce((sum, value) => sum + Number(value || 1), 0) / total * 100).toFixed(3);
  };
  const doorSegments = (door) => Array.from({ length: Math.max(1, Number(door.span) || 1) }, (_, offset) => ({ row: door.row + (door.side === "left" || door.side === "right" ? offset : 0), column: door.column + (door.side === "top" || door.side === "bottom" ? offset : 0), side: door.side }));
  const doorHasSegment = (door, segment) => doorSegments(door).some((item) => item.row === segment.row && item.column === segment.column && item.side === segment.side);
  const mapSnapshot = (floors = mapFloors(), tables = mapTables()) => JSON.stringify({
    floors: floors.map(({ id, name, sort_order, grid_rows, grid_columns, seat_count, row_sizes, column_sizes, doors, inset_cells }) => ({ id, name, sort_order, grid_rows, grid_columns, seat_count, row_sizes, column_sizes, doors: doors || [], inset_cells: inset_cells || [] })),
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
    data.editorTool = "none";
    data.placingDoor = false;
    data.cellMenu = null;
    data.doorMenu = null;
    data.mapBaseline = mapSnapshot(data.draftFloors, data.draftTables);
    data.editingMap = true;
    refreshView();
  };
  const formatTime = (value) => value ? new Intl.DateTimeFormat("es-PE", { hour: "2-digit", minute: "2-digit", timeZone: "America/Lima" }).format(new Date(value)) : "";

  async function loadSettings() {
    if (!supabase || !state.restaurantId) return;
    const { data: row } = await supabase.from("restaurants").select("kitchen_entry_mode,salon_entry_mode,delivery_kitchen_after_virtual_payment,salon_waiter_map_edit,salon_host_map_edit,salon_show_seats").eq("id", state.restaurantId).maybeSingle();
    const { data: deliverySetting } = await supabase.from("restaurants").select("delivery_ready_payment_requirement").eq("id", state.restaurantId).maybeSingle();
    data.settings = { ...(row || {}), ...(deliverySetting || {}) };
  }
  async function loadSalon() {
    if (!supabase || data.loading) return;
    data.loading = true; data.error = ""; if (!data.editingMap) refreshView();
    const locationAccessKey = `${state.authUserId || ""}:${state.restaurantId}:${isAdmin() ? "admin" : "assigned"}:${state.locationId || ""}`;
    if (!data.locationsLoaded || data.locationsAccessKey !== locationAccessKey) {
      let locationQuery = supabase.from("locations").select("id,name,is_active").eq("restaurant_id", state.restaurantId).eq("is_active", true).order("created_at").order("name");
      if (!isAdmin()) locationQuery = state.locationId ? locationQuery.eq("id", state.locationId) : locationQuery.limit(0);
      const locationsResult = await locationQuery;
      if (locationsResult.error) { data.loading = false; data.error = "No se pudieron cargar las sedes de Salón."; if (!data.editingMap) refreshView(); return; }
      const allLocations = locationsResult.data || [];
      data.locations = isAdmin() ? allLocations : allLocations.filter((location) => location.id === state.locationId);
      if (!data.locations.length && state.locationId && !isAdmin()) data.locations = [{ id: state.locationId, name: "Mi sede", is_active: true }];
      data.locationsLoaded = true;
      data.locationsAccessKey = locationAccessKey;
    }
    if (!data.locations.length) {
      data.floors = []; data.tables = []; data.service = []; data.loading = false;
      data.error = "No hay una sede asignada y activa para mostrar el mapa de Salón.";
      if (!data.editingMap) refreshView();
      return;
    }
    if (!data.locations.some((location) => location.id === data.locationId)) data.locationId = data.locations.find((location) => location.id === state.locationId)?.id || data.locations[0]?.id || null;
    data.locationIndex = Math.max(1, data.locations.findIndex((location) => location.id === data.locationId) + 1);
    const scoped = (query) => data.locationId ? query.eq("location_id", data.locationId) : query.is("location_id", null);
    const [floors, tables, queue] = await Promise.all([
      scoped(supabase.from("salon_floors").select("id,name,sort_order,grid_rows,grid_columns,seat_count,row_sizes,column_sizes,doors,inset_cells,location_id")).order("sort_order"),
      scoped(supabase.from("salon_tables").select("id,floor_id,table_number,grid_row,grid_column,row_span,column_span,fusion_group_id,status,location_id")).order("table_number"),
      scoped(supabase.from("salon_service_entries").select("id,kitchen_entry_id,source_order_id,source_order_kind,shift_order_number,workspace_cleared_at,location_id,table_id,table_label,order_note,items,status,queued_at,delivered_at").eq("status","ready").is("workspace_cleared_at",null)).order("queued_at"),
    ]);
    const failure = floors.error || tables.error || queue.error;
    if (failure) data.error = "No se pudo cargar Salón. Aplica la migración de espacios de trabajo y vuelve a intentarlo.";
    data.floors = (floors.data || []).map((floor) => ({ ...floor, doors: (floor.doors || []).map((door) => normalizeDoor(door, floor)), inset_cells: floor.inset_cells || [] })); data.tables = tables.data || []; data.service = queue.data || [];
    const openServiceOrderIds = [...new Set(data.service.filter((entry) => entry.source_order_kind === "open").map((entry) => entry.source_order_id))];
    data.servicePaymentStates = Object.fromEntries(data.service.filter((entry) => entry.source_order_kind === "paid").map((entry) => [entry.source_order_id, "paid"]));
    if (openServiceOrderIds.length) {
      const { data: openOrders } = await supabase.rpc("workspace_salon_payment_states", { p_source_order_ids: openServiceOrderIds });
      for (const order of openOrders || []) data.servicePaymentStates[order.source_order_id] = order.is_paid ? "paid" : "open";
    }
    if (!data.floorId || !mapFloors().some((x) => x.id === data.floorId)) data.floorId = mapFloors()[0]?.id || "";
    if (data.floors.length) data.loadedSalonRestaurantId = state.restaurantId;
    data.loading = false; if (!data.editingMap) refreshView();
  }
  async function loadKitchen({ prune = false } = {}) {
    if (!supabase || data.loading) return;
    data.loading = true; data.error = ""; refreshView();
    if (prune) {
      const { error: pruneError } = await supabase.rpc("workspace_prune_completed_queues");
      if (pruneError) data.error = "No se pudo depurar la cola de Cocina.";
    }
    const { data: queue, error } = await supabase.from("kitchen_queue_entries").select("id,source_order_id,source_order_kind,shift_order_number,workspace_cleared_at,location_id,table_label,order_note,items,status,queued_at,completed_at").eq("status","queued").is("workspace_cleared_at",null).order("queued_at");
    if (error) data.error = "No se pudo cargar Cocina. Aplica la migración de espacios de trabajo y vuelve a intentarlo.";
    data.kitchen = queue || []; data.loading = false; refreshView();
  }
  const deliveryRoleEnabled = (key) => {
    if (hasRole(key)) return true;
    if (!hasRole("employee")) return false;
    const available = new Set((state.availableRoleIds || []).map(String));
    return (state.availableRoles || []).some((role) => role.key === key && available.has(String(role.id)));
  };
  const canOperateDelivery = () => isAdmin() || (deliveryRoleEnabled("cashier") && deliveryRoleEnabled("courier"));
  const courierDeliveryView = () => !isAdmin() && !canOperateDelivery() && deliveryRoleEnabled("courier");
  const canUseDeliveryPayments = () => isAdmin() || deliveryRoleEnabled("courier");
  data.deliveryOrderStatuses = {};
  async function loadDelivery({ silent = false } = {}) {
    if (!supabase || !state.restaurantId) return;
    if (data.deliveryLoading) { data.deliveryRefreshQueued = true; return; }
    const previous = JSON.stringify([data.deliveryLocations, data.deliveryTasks, data.deliveryOrderStatuses, data.deliveryError, data.deliveryLocationId]);
    data.deliveryLoading = true;
    if (!silent) { data.deliveryError = ""; refreshView(); }
    const finish = () => {
      data.deliveryLoading = false;
      const changed = previous !== JSON.stringify([data.deliveryLocations, data.deliveryTasks, data.deliveryOrderStatuses, data.deliveryError, data.deliveryLocationId]);
      if (data.page === "delivery" && (!silent || changed)) refreshView();
      if (data.deliveryPaymentDialog?.open && changed) renderDeliveryPayments();
      if (data.deliveryRefreshQueued) {
        data.deliveryRefreshQueued = false;
        setTimeout(() => { if (data.page === "delivery") void loadDelivery({ silent: true }); }, 0);
      }
    };
    let locationQuery = supabase.from("locations").select("id,name,is_active").eq("restaurant_id",state.restaurantId).eq("is_active",true).order("name");
    if (!isAdmin()) locationQuery = state.locationId ? locationQuery.eq("id",state.locationId) : locationQuery.limit(0);
    const locationsResult = await locationQuery;
    if (locationsResult.error) {
      data.deliveryError = "No se pudieron cargar las sedes de Delivery. Revisa la conexión y la migración local.";
      if (!silent) { data.deliveryTasks = []; data.deliveryLocations = []; }
      finish(); return;
    }
    data.deliveryLocations = locationsResult.data || [];
    if (!data.deliveryLocations.some((location) => location.id === data.deliveryLocationId))
      data.deliveryLocationId = data.deliveryLocations.find((location) => location.id === state.locationId)?.id || data.deliveryLocations[0]?.id || "";
    let taskQuery = supabase.from("delivery_tasks")
      .select("id,location_id,customer_id,customer_name_snapshot,customer_phone_snapshot,delivery_address,address_reference,expected_order,order_note,status,linked_open_order_id,created_by_name_snapshot,created_at,updated_at,ready_at")
      .eq("restaurant_id",state.restaurantId).is("workspace_cleared_at",null).order("created_at",{ascending:false}).limit(200);
    if (!isAdmin() && state.locationId) taskQuery = taskQuery.eq("location_id",state.locationId);
    if (courierDeliveryView()) taskQuery = taskQuery.in("status", ["ready_for_delivery", "in_delivery"]);
    const taskResult = await taskQuery;
    if (taskResult.error) {
      data.deliveryError = taskResult.error.code === "42P01" || taskResult.error.message?.includes("delivery_tasks")
        ? "Delivery local todavía no está disponible. Aplica la migración 202612240019_delivery_tasks.sql a tu base local."
        : "No se pudieron cargar las tareas de envío.";
      data.deliveryTasks = [];
    } else {
      data.deliveryError = "";
      data.deliveryTasks = taskResult.data || [];
      const ids = [...new Set(data.deliveryTasks.map((task) => task.linked_open_order_id).filter(Boolean))];
      data.deliveryOrderStatuses = {};
      if (ids.length) {
        const { data: orders } = await supabase.from("open_orders").select("id,status").eq("restaurant_id",state.restaurantId).in("id",ids);
        data.deliveryOrderStatuses = Object.fromEntries((orders || []).map((order) => [order.id, order.status]));
      }
    }
    finish();
  }
  async function enter(page) {
    data.page = page;
    if (page === "crm") { await crm.load(); return; }
    clearInterval(data.poll); data.poll = null;
    clearTimeout(data.press?.timer);
    clearTimeout(data.press?.menuTimer);
    data.press = null;
    if (page === "salon" || page === "kitchen" || page === "delivery") {
      await loadSettings();
      if (page === "salon") {
        await loadSalon();
        data.poll = setInterval(loadSalon, 7000);
      } else if (page === "kitchen") {
        await loadKitchen({ prune: true });
        data.poll = setInterval(loadKitchen, 7000);
      } else {
        await loadDelivery();
        startDeliveryRealtime();
        data.poll = setInterval(() => loadDelivery({ silent: true }), 5000);
      }
    }
  }
  function cleanup() {
    clearInterval(data.poll);
    if (data.deliveryRealtimeChannel) void supabase?.removeChannel(data.deliveryRealtimeChannel);
    data.deliveryRealtimeChannel = null;
    clearTimeout(data.deliveryRealtimeDebounce);
    data.deliveryRealtimeDebounce = null;
    data.layoutObserver?.disconnect();
    data.layoutObserver = null;
    if (data.handleContextEscape) document.removeEventListener("keydown", data.handleContextEscape);
    if (data.handleContextClick) document.removeEventListener("click", data.handleContextClick);
    data.handleContextEscape = null;
    data.handleContextClick = null;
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
    data.deliveryTasks = [];
    data.deliveryOrderStatuses = {};
    data.deliveryRefreshQueued = false;
    data.deliveryLocations = [];
    data.deliveryLocationId = "";
    data.deliveryError = "";
    clearInterval(data.deliveryPaymentTimer);
    data.deliveryPaymentTimer = null;
    data.deliveryPaymentDialog?.close();
    data.deliveryPaymentDialog = null;
    data.deliveryPaymentRows = [];
    data.deliveryPaymentError = "";
    data.floorId = "";
    data.editingMap = false;
    data.draftFloors = null;
    data.draftTables = null;
    data.mapBaseline = null;
    data.savingMap = false;
    data.selectedTableId = "";
    data.editorTool = "select";
    data.placingDoor = false;
    data.cellMenu = null;
    data.doorMenu = null;
    data.deletingTableIds = [];
    data.deletingFloorIds = [];
    data.dragging = null;
    data.resizingTrack = null;
    data.moveHighlightId = "";
    state.orderTableId = null;
    state.orderTableLabel = "";
  }

  const deliveryStatusLabel = (status) => ({
    waiting_order: "Esperando pedido",
    order_linked: "Pedido enlazado",
    ready_for_delivery: "Lista para entregar",
    in_delivery: "En entrega",
    completed: "Completada",
    cancelled: "Cancelada",
  }[status] || "Estado desconocido");
  const normalizeDeliveryName = (value) => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toLocaleLowerCase("es-PE").replace(/\s+/g," ");
  function deliveryOrderMatches(task, order, productsById = new Map()) {
    const expected = Array.isArray(task.expected_order) ? task.expected_order : [];
    const actual = (Array.isArray(order.items) ? order.items : [])
      .filter((line) => line.product_kind !== "expense" && line.line_kind !== "expense" && productsById.get(line.product_id)?.product_kind !== "expense" && line.promotion_part !== "discount")
      .map((line) => ({ key: line.product_id || normalizeDeliveryName(line.product_name || line.product_name_snapshot || line.name || productsById.get(line.product_id)?.name), variantId: line.variant_id || "", quantity: Number(line.quantity || 1) }));
    const expectedByProduct = new Map();
    const actualByProduct = new Map();
    const addLine = (map, line, isExpected = false) => {
      const product = map.get(line.key) || { total: 0, variants: new Map(), hasVariantRequirement: false };
      product.total += line.quantity;
      if (line.variantId) {
        product.variants.set(line.variantId, (product.variants.get(line.variantId) || 0) + line.quantity);
        if (isExpected) product.hasVariantRequirement = true;
      }
      map.set(line.key, product);
    };
    expected.forEach((line) => addLine(expectedByProduct, { key: line.product_id || normalizeDeliveryName(line.name), variantId: line.variant_id || "", quantity: Number(line.quantity || 1) }, true));
    actual.forEach((line) => addLine(actualByProduct, line));
    if (!expectedByProduct.size || expectedByProduct.size !== actualByProduct.size) return false;
    return [...expectedByProduct].every(([key, expectedProduct]) => {
      const actualProduct = actualByProduct.get(key);
      if (!actualProduct || expectedProduct.total !== actualProduct.total) return false;
      if (!expectedProduct.hasVariantRequirement) return true;
      return expectedProduct.variants.size === actualProduct.variants.size
        && [...expectedProduct.variants].every(([variantId, quantity]) => actualProduct.variants.get(variantId) === quantity);
    });
  }
  const deliveryExpectedMarkup = (items) => `<ul class="delivery-expected-list">${(Array.isArray(items) ? items : []).map((item) => `<li><span>${Number(item.quantity || 1)} ×</span> ${escText([item.name || "Ítem", item.variant_name].filter(Boolean).join(" · "))}</li>`).join("") || "<li>Sin detalle capturado</li>"}</ul>`;
  function renderDelivery() {
    const canOperate = canOperateDelivery();
    const courier = courierDeliveryView();
    const visibleTasks = data.deliveryTasks.filter((task) => isAdmin() ? task.location_id === data.deliveryLocationId : task.location_id === state.locationId);
    const statuses = courier
      ? [["ready_for_delivery", "Lista para entregar"], ["in_delivery", "En entrega"]]
      : [["waiting_order", "Esperando pedido"], ["order_linked", "Pedido enlazado"], ["ready_for_delivery", "Lista para entregar"], ["in_delivery", "En entrega"], ["completed", "Completada"], ["cancelled", "Cancelada"]];
    const rows = statuses.map(([status, label]) => {
      const columnTasks = visibleTasks.filter((task) => task.status === status);
      if (!columnTasks.length) return "";
      return `<section class="delivery-pipeline-row delivery-row-${status}" data-delivery-status-row="${status}"><header class="delivery-pipeline-row-head"><h2>${label}</h2><span>${columnTasks.length}</span></header><div class="delivery-pipeline-cards">${columnTasks.map((task) => {
      const orderStatus = data.deliveryOrderStatuses[task.linked_open_order_id];
      const actions = canOperate && task.status === "waiting_order"
        ? `<button class="btn primary" type="button" data-delivery-link="${escText(task.id)}">Enlazar pedido</button>`
        : task.status === "order_linked" && canOperate && !has("kitchen") && !has("salon")
          ? `<button class="btn primary" type="button" data-delivery-ready="${escText(task.id)}">Marcar lista para entregar</button>`
          : task.status === "order_linked" && has("salon") && has("kitchen")
            ? '<span class="meta delivery-waiting-kitchen">Esperando que Cocina prepare y Salón entregue el pedido al repartidor</span>'
            : task.status === "order_linked" && has("salon")
              ? '<span class="meta delivery-waiting-kitchen">Esperando que Salón entregue el pedido al repartidor</span>'
            : task.status === "order_linked" && has("kitchen")
              ? '<span class="meta delivery-waiting-kitchen">Esperando que Cocina marque el pedido como preparado</span>' : "";
      return `<article class="delivery-task-card delivery-task-compact"><h3>${escText(task.customer_name_snapshot)}</h3><span class="delivery-status delivery-status-${escText(task.status)}">${deliveryStatusLabel(task.status)}</span><div class="delivery-task-actions">${actions}
      ${(courier || canOperate) && task.status === "ready_for_delivery" ? `<button class="btn primary" type="button" data-delivery-start="${escText(task.id)}">Iniciar entrega</button>` : ""}
      ${orderStatus === "paid" ? '<span class="delivery-match-badge">Pedido pagado</span>' : ""}
      ${(canOperate || courier) && task.status === "in_delivery" ? `<button class="btn primary" type="button" data-delivery-finish="${escText(task.id)}">Marcar como entregado</button>` : ""}
      ${canOperate && task.status === "waiting_order" && !task.linked_open_order_id ? `<button class="btn danger" type="button" data-delivery-delete="${escText(task.id)}">Eliminar tarea</button>` : ""}
      <button type="button" class="btn secondary" data-delivery-details="${escText(task.id)}">Ver detalle</button></div></article>`;
      }).join("")}</div></section>`;
    }).join("");
    return `<section class="page-head delivery-page-head"><div><div class="eyebrow">Espacio de trabajo</div><h1>Servicio de Delivery</h1></div><div class="delivery-head-actions">
      ${isAdmin() && data.deliveryLocations.length ? `<label class="delivery-location-picker"><span class="meta">Sede</span><select id="delivery-location-select">${data.deliveryLocations.map((location) => `<option value="${escText(location.id)}" ${location.id === data.deliveryLocationId ? "selected" : ""}>${escText(location.name)}</option>`).join("")}</select></label>` : ""}
      ${canOperate && data.deliveryLocationId ? '<button class="btn primary" type="button" data-delivery-create>＋ Crear Tarea de Envío</button>' : ""}
      </div></section>${data.deliveryError ? `<div class="inline-error" role="alert">${escText(data.deliveryError)}</div>` : ""}
      <section class="delivery-pipeline ${courier ? "is-courier-pipeline" : ""}" aria-label="Pipeline de tareas de envío">${rows || `<article class="panel delivery-empty"><h2>${courier ? "No hay pedidos listos para entregar" : "No hay tareas de envío"}</h2>${canOperate && data.deliveryLocationId ? '<button class="btn secondary" type="button" data-delivery-create>Crear primera tarea de envío</button>' : ""}</article>`}</section>`;
  }
  function openDeliveryTaskDetails(taskId) {
    const task = data.deliveryTasks.find((item) => item.id === taskId);
    if (!task) return;
    const dialog = document.createElement("dialog");
    dialog.className = "password-dialog delivery-dialog delivery-details-dialog";
    const orderStatus = data.deliveryOrderStatuses[task.linked_open_order_id];
    dialog.innerHTML = `<header class="delivery-details-head"><div><div class="panel-title">Detalle de la tarea de envío</div><span class="delivery-status delivery-status-${escText(task.status)}">${deliveryStatusLabel(task.status)}</span></div><button type="button" class="dialog-close" data-details-close aria-label="Cerrar">×</button></header>
      <div class="delivery-details-section"><h3>Cliente</h3><dl><div><dt>Nombre</dt><dd>${escText(task.customer_name_snapshot)}</dd></div><div><dt>Teléfono</dt><dd>${escText(task.customer_phone_snapshot || "Sin teléfono")}</dd></div></dl></div>
      <div class="delivery-details-section"><h3>Registro</h3><dl><div><dt>Fecha y hora</dt><dd>${escText(formatTime(task.created_at))}</dd></div><div><dt>Registró</dt><dd>${escText(task.created_by_name_snapshot)}</dd></div></dl></div>
      <div class="delivery-details-section"><h3>Dirección</h3><button type="button" class="btn secondary" data-delivery-address-details="${escText(task.id)}">Ver dirección</button></div>
      <div class="delivery-details-section delivery-order-detail-link"><h3>Pedido</h3><button type="button" class="btn secondary" data-delivery-order-details="${escText(task.id)}">Ver pedido</button></div>
      ${task.linked_open_order_id ? `<div class="delivery-details-section"><h3>Pedido vinculado</h3><p>Pedido ${escText(task.linked_open_order_id.slice(0, 8))} · ${orderStatus === "paid" ? "Pagado" : orderStatus === "open" ? "Pendiente de pago" : "Estado no disponible"}</p></div>` : ""}`;
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector("[data-details-close]").onclick = () => dialog.close();
    dialog.querySelector("[data-delivery-address-details]").onclick = () => openDeliveryAddress(task.id);
    dialog.querySelector("[data-delivery-order-details]").onclick = () => openDeliveryTaskOrder(task.id);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
  }
  function openDeliveryTaskOrder(taskId) {
    const task = data.deliveryTasks.find((item) => item.id === taskId);
    if (!task) return;
    const dialog = document.createElement("dialog");
    dialog.className = "password-dialog delivery-dialog delivery-order-details-dialog";
    dialog.innerHTML = `<header class="delivery-details-head"><div><div class="eyebrow">Pedido esperado</div><h2>${escText(task.customer_name_snapshot)}</h2></div><button type="button" class="dialog-close" data-order-close aria-label="Cerrar">×</button></header>${deliveryExpectedMarkup(task.expected_order)}${task.order_note ? `<section class="delivery-details-section"><h3>Nota del pedido</h3><p class="delivery-task-note">${escText(task.order_note)}</p></section>` : ""}`;
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector("[data-order-close]").onclick = () => dialog.close();
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
  }
  function openDeliveryAddress(taskId) {
    const task = data.deliveryTasks.find((item) => item.id === taskId);
    if (!task) return;
    const { reference, location } = readDeliveryAddressReference(task.address_reference);
    const dialog = document.createElement("dialog");
    dialog.className = "password-dialog delivery-dialog delivery-address-details-dialog";
    dialog.innerHTML = `<header class="delivery-details-head"><div><div class="eyebrow">Dirección de entrega</div><h2>${escText(task.customer_name_snapshot)}</h2></div><button type="button" class="dialog-close" data-address-close aria-label="Cerrar">×</button></header><div class="delivery-address-detail">${escText(task.delivery_address)}${reference ? `<p><span class="delivery-field-label">Referencia</span><br>${escText(reference)}</p>` : ""}${location ? `<a class="btn secondary" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&amp;query=${location.lat},${location.lng}">Abrir ubicación en Google Maps</a>` : ""}</div>`;
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector("[data-address-close]").onclick = () => dialog.close();
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
  }
  function deliveryPaymentLocationId() {
    return isAdmin() ? data.deliveryLocationId : state.locationId;
  }
  function deliveryToday() {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  }
  async function refreshDeliveryPayments() {
    const locationId = deliveryPaymentLocationId();
    if (!locationId || data.deliveryPaymentLoading) return;
    data.deliveryPaymentLoading = true;
    try {
      const { data: rows, error } = await supabase.rpc("list_cash_transactions_for_date", {
        p_location_id: locationId, p_activity_date: deliveryToday(), p_limit: 60,
      });
      if (error) throw error;
      data.deliveryPaymentRows = Array.isArray(rows) ? rows : [];
      data.deliveryPaymentError = "";
    } catch (error) {
      data.deliveryPaymentRows = [];
      data.deliveryPaymentError = error.message?.includes("cash_transactions_permission_denied")
        ? "Tu cuenta necesita permiso para consultar los movimientos de cobro."
        : "No se pudieron actualizar los movimientos de cobro.";
    } finally {
      data.deliveryPaymentLoading = false;
      renderDeliveryPayments();
    }
  }
  function startDeliveryRealtime() {
    if (!supabase || data.deliveryRealtimeChannel || !state.restaurantId) return;
    const restaurantId = state.restaurantId;
    const refresh = () => {
      clearTimeout(data.deliveryRealtimeDebounce);
      data.deliveryRealtimeDebounce = setTimeout(() => {
        if (data.page !== "delivery" || state.restaurantId !== restaurantId) return;
        void loadDelivery({ silent: true });
        if (data.deliveryPaymentDialog?.open) void refreshDeliveryPayments();
      }, 180);
    };
    data.deliveryRealtimeChannel = supabase.channel(`delivery-live-${restaurantId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "delivery_tasks", filter: `restaurant_id=eq.${restaurantId}` }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "open_orders", filter: `restaurant_id=eq.${restaurantId}` }, refresh)
      .on("postgres_changes", { event: "*", schema: "public", table: "cash_transactions", filter: `restaurant_id=eq.${restaurantId}` }, refresh)
      .subscribe();
  }
  function renderDeliveryPayments() {
    const dialog = data.deliveryPaymentDialog;
    if (!dialog?.open) return;
    const locationId = deliveryPaymentLocationId();
    const tasks = data.deliveryTasks.filter((task) => task.location_id === locationId
      && ["ready_for_delivery", "in_delivery"].includes(task.status)
      && data.deliveryOrderStatuses[task.linked_open_order_id] === "open");
    const recent = data.deliveryPaymentRows.slice(0, 20);
    const content = dialog.querySelector("[data-delivery-payment-content]");
    if (!content) return;
    content.innerHTML = `${data.deliveryPaymentError ? `<p class="inline-error" role="alert">${escText(data.deliveryPaymentError)}</p>` : ""}
      <section class="delivery-payment-section"><header><h3>Pedidos por cobrar</h3><span>${tasks.length}</span></header>${tasks.length ? `<div class="delivery-payment-orders">${tasks.map((task) => `<article><div><strong>${escText(task.customer_name_snapshot)}</strong><span>Pedido ${escText(String(task.linked_open_order_id).slice(0, 8))} · ${deliveryStatusLabel(task.status)}</span></div><button type="button" class="btn primary" data-delivery-pay="${escText(task.linked_open_order_id)}">Cobrar pedido</button></article>`).join("")}</div>` : '<p class="delivery-payment-empty">No hay pedidos pendientes de cobro listos para Delivery.</p>'}</section>
      <section class="delivery-payment-section"><header><h3>Movimientos recientes</h3><span>${recent.length}</span></header>${recent.length ? `<div class="delivery-payment-movements">${recent.map((row) => `<article><span><strong>${escText(row.payment_method_label || row.payment_method_key || "Movimiento")}</strong><small>${escText(row.transaction_type === "provider" ? "Terminal" : row.payment_mode === "automatic" ? "Cobro automático" : row.note || "Movimiento de Caja")} · ${escText(formatTime(row.occurred_at))}</small></span><strong>${money(row.direction === "out" ? -Number(row.amount) : Number(row.amount))}</strong></article>`).join("")}</div>` : '<p class="delivery-payment-empty">Todavía no hay movimientos de hoy en esta sede.</p>'}</section>`;
    content.querySelectorAll("[data-delivery-pay]").forEach((button) => button.onclick = () => payDeliveryOrder(button.dataset.deliveryPay, async () => {
      await loadDelivery({ silent: true });
      await refreshDeliveryPayments();
    }));
  }
  function openDeliveryPayments() {
    if (!canUseDeliveryPayments() || !deliveryPaymentLocationId()) return;
    if (data.deliveryPaymentDialog?.open) return;
    const dialog = document.createElement("dialog");
    dialog.className = "password-dialog delivery-dialog delivery-payments-dialog";
    dialog.innerHTML = `<header class="delivery-payments-head"><div><div class="panel-title">Cobro Delivery</div><p class="meta">Pedidos y movimientos de cobro de esta sede. Se actualiza automáticamente.</p></div><button type="button" class="dialog-close" data-delivery-payment-close aria-label="Cerrar">×</button></header><div class="delivery-payment-toolbar"><span>${escText(data.deliveryLocations.find((item) => item.id === deliveryPaymentLocationId())?.name || state.site || "Sede")}</span><button type="button" class="btn secondary" data-delivery-payment-refresh>Actualizar</button><button type="button" class="btn primary" data-delivery-payment-manual>Movimiento manual</button></div><div data-delivery-payment-content><div class="stats-loading-bar">Cargando cobros…</div></div>`;
    data.deliveryPaymentDialog = dialog;
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector("[data-delivery-payment-close]").onclick = () => dialog.close();
    dialog.querySelector("[data-delivery-payment-refresh]").onclick = async () => {
      await loadDelivery({ silent: true });
      await refreshDeliveryPayments();
    };
    dialog.querySelector("[data-delivery-payment-manual]").onclick = () => registerDeliveryMovement(deliveryPaymentLocationId(), refreshDeliveryPayments);
    dialog.addEventListener("close", () => {
      clearInterval(data.deliveryPaymentTimer);
      data.deliveryPaymentTimer = null;
      data.deliveryPaymentDialog = null;
      dialog.remove();
    }, { once: true });
    void refreshDeliveryPayments();
    data.deliveryPaymentTimer = setInterval(() => {
      if (!document.hidden && data.deliveryPaymentDialog?.open) {
        void loadDelivery({ silent: true });
        void refreshDeliveryPayments();
      }
    }, 5000);
  }
  function deliveryHeaderButton() {
    if (state.page !== "delivery" || !canUseDeliveryPayments()) return "";
    return `<button type="button" class="circular-on-header delivery-payment-header" id="delivery-payment-header" aria-label="Cobro Delivery" title="Cobro Delivery"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 9h18M7 14h4m4 0h2"/></svg></button>`;
  }
  async function pickSavedDeliveryCustomer(locationId) {
    const { data: customers, error } = await supabase.rpc("delivery_list_saved_customers", {
      p_location_id: locationId,
    });
    if (error) throw error;

    return new Promise((resolve) => {
      const picker = document.createElement("dialog");
      picker.className = "password-dialog delivery-dialog";
      picker.innerHTML = `<div class="panel-title">Clientes guardados</div><label class="dialog-label">Buscar cliente<input type="search" data-customer-search placeholder="Nombre o teléfono"></label><div class="picker-list" data-customer-results></div><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-close>Cancelar</button></div>`;
      document.body.append(picker);
      const results = picker.querySelector("[data-customer-results]");
      const search = picker.querySelector("[data-customer-search]");
      const draw = () => {
        const query = normalizeDeliveryName(search.value);
        const matches = (customers || []).filter((customer) =>
          normalizeDeliveryName(`${customer.full_name} ${customer.phone}`).includes(query),
        );
        results.innerHTML = matches.map((customer) =>
          `<button type="button" class="delivery-order-candidate" data-saved-customer="${escText(customer.id)}"><strong>${escText(customer.full_name)}</strong><span>${escText(customer.phone || "Sin teléfono")}</span></button>`,
        ).join("") || '<p class="meta">No hay clientes guardados en esta sede.</p>';
        results.querySelectorAll("[data-saved-customer]").forEach((button) => {
          button.onclick = () => {
            const selected = customers.find((customer) => customer.id === button.dataset.savedCustomer);
            picker.close();
            resolve(selected || null);
          };
        });
      };
      search.addEventListener("input", draw);
      picker.querySelector("[data-close]").onclick = () => picker.close();
      picker.addEventListener("close", () => { picker.remove(); resolve(null); }, { once: true });
      picker.showModal();
      draw();
      search.focus();
    });
  }

  async function pickSavedDeliveryAddress(locationId, customerId) {
    const { data: addresses, error } = await supabase.rpc("delivery_list_saved_customer_addresses", {
      p_location_id: locationId,
      p_customer_id: customerId,
    });
    if (error) throw error;

    return new Promise((resolve) => {
      const picker = document.createElement("dialog");
      picker.className = "password-dialog delivery-dialog";
      picker.innerHTML = `<div class="panel-title">Direcciones guardadas</div><div class="picker-list" data-address-results></div><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-close>Cancelar</button></div>`;
      document.body.append(picker);
      const results = picker.querySelector("[data-address-results]");
      results.innerHTML = (addresses || []).map((address) =>
        `<button type="button" class="delivery-order-candidate" data-saved-address="${escText(address.id)}"><strong>${escText(address.address_name)}</strong><span>${escText(address.formatted_address)}</span></button>`,
      ).join("") || '<p class="meta">Este cliente todavía no tiene direcciones guardadas.</p>';
      results.querySelectorAll("[data-saved-address]").forEach((button) => {
        button.onclick = () => {
          const selected = addresses.find((address) => address.id === button.dataset.savedAddress);
          picker.close();
          resolve(selected || null);
        };
      });
      picker.querySelector("[data-close]").onclick = () => picker.close();
      picker.addEventListener("close", () => { picker.remove(); resolve(null); }, { once: true });
      picker.showModal();
    });
  }

  function openDeliveryTaskDialog() {
    if (!canOperateDelivery() || !data.deliveryLocationId) return toast("Selecciona una sede activa para crear la tarea de envío.");
    const locationId = data.deliveryLocationId;
    const draft = { customer_name: "", customer_phone: "", crm_customer_id: null, customer_address_id: null, address_name: "", delivery_address: "", address_reference: "", delivery_map: null, order_note: "", items: [] };
    const dialog = document.createElement("dialog");
    dialog.className = "password-dialog delivery-dialog delivery-cards-dialog";
    dialog.innerHTML = `<div class="delivery-cards-form"><div class="panel-title">Nueva tarea de envío</div>
      <div class="delivery-config-cards"></div><p class="password-error" role="alert"></p>
      <div class="dialog-actions"><button type="button" class="btn secondary" data-close>Cerrar</button><button type="button" class="btn primary" data-save disabled>Crear tarea de envío</button></div></div>`;
    document.body.append(dialog);
    dialog.showModal();
    const cards = dialog.querySelector(".delivery-config-cards");
    const save = dialog.querySelector("[data-save]");
    const errorBox = dialog.querySelector(".password-error");
    let saving = false;
    const labels = ["Agregar cliente", "Agregar dirección", "Definir pedido"];
    const complete = () => [
      Boolean(draft.customer_name.trim()),
      Boolean(draft.address_name.trim() && draft.delivery_address.trim()),
      draft.items.length > 0 && draft.items.every((item) => Number.isInteger(item.quantity) && item.quantity >= 1 && item.quantity <= 15)
        && draft.items.reduce((sum, item) => sum + item.quantity, 0) <= 35
    ];
    const drawCards = () => {
      const done = complete();
      const summaries = [
        draft.customer_name,
        draft.address_name ? draft.address_name + ": " + draft.delivery_address : draft.delivery_address,
        draft.items.length ? draft.items.reduce((sum,item) => sum + item.quantity,0) + " unidades" : ""
      ];
      cards.innerHTML = labels.map((label,index) => `<button type="button" class="delivery-config-card ${done[index] ? "is-complete" : ""}" data-config-card="${index}">
        <strong>${escText(label)}</strong>${done[index] ? `<span>${escText(summaries[index])}</span>` : ""}</button>`).join("");
      save.disabled = !done.every(Boolean);
      cards.querySelectorAll("[data-config-card]").forEach((button) => button.onclick = () => { if (!saving) editCard(Number(button.dataset.configCard)); });
    };
    function editCard(index) {
      const editor = document.createElement("dialog");
      editor.className = "password-dialog delivery-dialog" + (index === 2 ? " delivery-builder-dialog" : "");
      const field = (key,label,limit,placeholder,multiline = false) => `<label class="dialog-label">${label}${
        multiline ? `<textarea name="${key}" maxlength="${limit}" placeholder="${placeholder}">${escText(draft[key])}</textarea>`
          : `<input name="${key}" maxlength="${limit}" placeholder="${placeholder}" value="${escText(draft[key])}">`
      }</label>`;
      editor.innerHTML = `<form class="delivery-task-form"><div class="panel-title">${escText(labels[index])}</div>
        ${index === 0 ? field("customer_name","Nombre del cliente",120,"Nombre y apellido") + `<label class="dialog-label">Teléfono<input name="customer_phone" type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="9" pattern="9[0-9]{8}" title="Ingresa 9 dígitos y empieza con 9" placeholder="9XXXXXXXX" value="${escText(draft.customer_phone)}"></label>` + (has("crm") ? '<div class="dialog-actions"><button type="button" class="btn secondary" data-pick-saved-customer>Ver clientes guardados</button><button type="button" class="btn secondary" data-clear-saved-customer hidden>Usar cliente nuevo</button></div>' : "") : ""}
        ${index === 1 ? `<section class="delivery-address-editor" data-address-editor>
          <label class="dialog-label">Nombre de la dirección<input name="address_name" maxlength="80" placeholder="Casa, trabajo, etc." value="${escText(draft.address_name)}"></label>
          <label class="dialog-label">Dirección de entrega<input data-address-text maxlength="300" placeholder="Calle y número"></label>
          <label class="dialog-label">Referencias<textarea data-address-reference maxlength="500" rows="3" placeholder="Piso, departamento, color de fachada o indicaciones para llegar"></textarea></label>
          <label class="dialog-label">Buscar dirección<input type="search" data-address-search placeholder="Calle, número o lugar" autocomplete="off"></label>
          <div class="delivery-address-results" data-address-results hidden></div>
          <div class="delivery-map-frame"><div class="delivery-map" data-address-map></div><svg class="delivery-map-pin" viewBox="0 0 24 32" aria-hidden="true"><path d="M12 1a11 11 0 0 0-11 11c0 8 11 19 11 19s11-11 11-19A11 11 0 0 0 12 1Z" fill="#c63d42" stroke="#fff" stroke-width="1.5"/><circle cx="12" cy="12" r="4" fill="#fff"/></svg></div>
          <span class="meta" data-address-notice role="status"></span>
        </section>` : ""}
        ${index === 2 ? `<section class="delivery-order-builder"><label class="dialog-label">Catálogo<input type="search" data-search placeholder="Buscar producto" aria-label="Buscar producto"></label><div class="delivery-product-results" data-results>Cargando catálogo…</div><div class="delivery-order-summary"><strong>Pedido seleccionado</strong><button type="button" class="btn secondary delivery-note-button" data-note-open aria-label="Nota de pedido"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h14v18H5zM8 8h8M8 12h8M8 16h5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg><span>Nota de pedido</span></button></div><div class="delivery-selected-products" data-selected></div><input type="hidden" name="order_note" data-order-note></section>` : ""}
        <p class="password-error" role="alert"></p><div class="dialog-actions delivery-task-form-actions">${index === 1 && has("crm") && draft.crm_customer_id ? '<button type="button" class="btn secondary delivery-saved-address-action" data-pick-saved-address>Usar dirección guardada</button><button type="button" class="btn secondary delivery-saved-address-action" data-clear-saved-address hidden>Ingresar otra dirección</button>' : ""}<button type="button" class="btn secondary" data-close>Cerrar</button><button type="submit" class="btn primary" data-save>Guardar</button></div></form>`;
      document.body.append(editor);
      editor.showModal();
      const form = editor.querySelector("form");
      const submit = form.querySelector("[data-save]");
      const message = form.querySelector(".password-error");
      const phoneInput = form.querySelector('[name="customer_phone"]');
      phoneInput?.addEventListener("input", () => {
        phoneInput.value = phoneInput.value.replace(/[^0-9]/g, "").slice(0, 9);
        if (phoneInput.value && !phoneInput.value.startsWith("9")) phoneInput.value = "";
        phoneInput.setCustomValidity("");
      });
      const addressEditor = index === 1 ? mountDeliveryAddressEditor(form.querySelector("[data-address-editor]"), {
        address: draft.delivery_address, reference: draft.address_reference, location: draft.delivery_map
      }) : null;
      const items = new Map(draft.items.map((item) => [item.product_id,{ ...item }]));
      const total = () => [...items.values()].reduce((sum,item) => sum + item.quantity,0);
      const sync = () => {
        const values = new FormData(form);
        const addressName = form.querySelector('[name="address_name"]')?.value || draft.address_name;
        submit.disabled = index === 0 ? !(draft.crm_customer_id || String(values.get("customer_name") || "").trim())
          : index === 1 ? !addressEditor.isValid() || !String(addressName || "").trim() : !items.size;
      };
      if (index === 2) {
        const note = form.querySelector("[data-order-note]");
        note.value = draft.order_note;
        form.querySelector("[data-note-open]").onclick = () => {
          const popup = document.createElement("dialog");
          popup.className = "password-dialog delivery-dialog";
          popup.innerHTML = '<form class="delivery-task-form"><div class="panel-title">Nota de pedido</div><label class="dialog-label">Indicaciones<textarea maxlength="1000" rows="5"></textarea></label><div class="dialog-actions"><button type="button" class="btn secondary" data-close>Cerrar</button><button class="btn primary">Guardar</button></div></form>';
          const noteHint = document.createElement("p");
          noteHint.className = "meta";
          noteHint.textContent = "Si el cliente solicita RUC en su comprobante, agrega ... seguido inmediatamente por los 8 dígitos de su DNI. El DNI no se imprimirá; se calculará el RUC.";
          popup.querySelector(".dialog-label").after(noteHint);
          document.body.append(popup); popup.showModal();
          popup.querySelector("textarea").value = note.value;
          popup.querySelector("[data-close]").onclick = () => popup.close();
          popup.querySelector("form").onsubmit = (event) => { event.preventDefault(); note.value = popup.querySelector("textarea").value.trim(); popup.close(); };
          popup.addEventListener("close", () => popup.remove(), { once: true });
        };
        const search = form.querySelector("[data-search]");
        const results = form.querySelector("[data-results]");
        const selected = form.querySelector("[data-selected]");
        let products = [];
        const variantsByProduct = new Map();
        let loaded = false;
        const itemKey = (productId, variantId) => `${productId}:${variantId}`;
        const addVariant = (product, variant) => {
          if (total() >= 35) return;
          const key = itemKey(product.id, variant.id);
          const item = items.get(key);
          if (item && item.quantity < 15) item.quantity++;
          else if (!item) items.set(key, { product_id: product.id, name: product.name, variant_id: variant.id, variant_name: variant.name, quantity: 1 });
          draw();
        };
        const chooseVariant = (product) => {
          const choices = variantsByProduct.get(product.id) || [];
          if (!choices.length || total() >= 35) return;
          if (choices.length === 1) { addVariant(product, choices[0]); return; }
          const picker = document.createElement("dialog");
          picker.className = "password-dialog delivery-dialog delivery-variant-dialog";
          picker.innerHTML = `<form class="delivery-task-form"><div class="panel-title">Elige la variante</div><p class="meta">${escText(product.name)} · Selecciona una variante para agregar el producto.</p><fieldset class="delivery-variant-options"><legend>Variante obligatoria</legend>${choices.map((variant) => `<label class="delivery-variant-option"><input type="radio" name="delivery_variant" value="${escText(variant.id)}" required><span>${escText(variant.name)}</span><strong>${money(variant.price)}</strong></label>`).join("")}</fieldset><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-variant-cancel>Volver</button><button type="submit" class="btn primary">Agregar variante</button></div></form>`;
          document.body.append(picker);
          picker.showModal();
          picker.querySelector("[data-variant-cancel]").onclick = () => picker.close();
          picker.querySelector("form").onsubmit = (event) => {
            event.preventDefault();
            const variant = choices.find((item) => item.id === new FormData(event.currentTarget).get("delivery_variant"));
            if (!variant) { picker.querySelector(".password-error").textContent = "Elige una variante para continuar."; return; }
            picker.close();
            addVariant(product, variant);
          };
          picker.addEventListener("close", () => picker.remove(), { once: true });
        };
        const draw = () => {
          if (!loaded) return;
          const matches = products.filter((product) => (variantsByProduct.get(product.id) || []).length && normalizeDeliveryName(product.name).includes(normalizeDeliveryName(search.value))).slice(0,30);
          results.innerHTML = matches.map((product) => `<button type="button" class="delivery-order-candidate" data-add="${escText(product.id)}" ${total() >= 35 ? "disabled" : ""}>${escText(product.name)} <span>${(variantsByProduct.get(product.id) || []).length > 1 ? "Elegir variante" : "＋"}</span></button>`).join("") || '<span class="meta">No hay productos disponibles que coincidan.</span>';
          selected.innerHTML = [...items.entries()].map(([key,item]) => `<div class="delivery-selected-product"><strong>${escText(item.name)} · ${escText(item.variant_name)}</strong><div><button type="button" data-change="-1" data-key="${escText(key)}" aria-label="Restar uno">−</button><span>${item.quantity}</span><button type="button" data-change="1" data-key="${escText(key)}" aria-label="Sumar uno" ${item.quantity >= 15 || total() >= 35 ? "disabled" : ""}>＋</button></div></div>`).join("") || '<p class="meta">Añade productos del catálogo y elige su variante.</p>';
          results.querySelectorAll("[data-add]").forEach((button) => button.onclick = () => {
            const product = products.find((entry) => entry.id === button.dataset.add);
            if (product) chooseVariant(product);
          });
          selected.querySelectorAll("[data-change]").forEach((button) => button.onclick = () => {
            const key = button.dataset.key;
            const item = items.get(key);
            if (!item) return;
            const change = Number(button.dataset.change);
            if (item.quantity + change < 1) items.delete(key);
            else if (item.quantity + change <= 15 && (change < 0 || total() < 35)) item.quantity += change;
            draw();
          });
          sync();
        };
        search.addEventListener("input", draw);
        Promise.all([
          supabase.from("products").select("id,name").eq("restaurant_id",state.restaurantId).eq("product_kind","standard").eq("is_active",true).order("name"),
          supabase.from("variants").select("id,product_id,name,price,is_active").order("name"),
          supabase.from("variant_locations").select("variant_id,is_available").eq("location_id",locationId),
        ]).then(([productResult, variantResult, locationResult]) => {
          if (!editor.open) return;
          if (productResult.error || variantResult.error || locationResult.error) { results.textContent = "No se pudo cargar el catálogo y sus variantes."; return; }
          products = productResult.data || [];
          const available = new Set((locationResult.data || []).filter((row) => row.is_available).map((row) => row.variant_id));
          for (const variant of variantResult.data || []) {
            if (variant.is_active && available.has(variant.id)) variantsByProduct.set(variant.product_id, [...(variantsByProduct.get(variant.product_id) || []), variant]);
          }
          loaded = true; draw();
        }).catch(() => { if (editor.open) results.textContent = "No se pudo cargar el catálogo."; });
      }
      if (index === 0 && has("crm")) {
        const name = form.querySelector('[name="customer_name"]');
        const phone = form.querySelector('[name="customer_phone"]');
        const pick = form.querySelector("[data-pick-saved-customer]");
        const clear = form.querySelector("[data-clear-saved-customer]");
        const setSelected = (selected) => {
          if (draft.crm_customer_id !== (selected?.id || null)) {
            draft.customer_address_id = null;
            draft.address_name = "";
            draft.delivery_address = "";
            draft.address_reference = "";
            draft.delivery_map = null;
          }
          draft.crm_customer_id = selected?.id || null;
          draft.customer_name = selected?.full_name || "";
          draft.customer_phone = selected?.phone || "";
          name.value = draft.customer_name;
          phone.value = draft.customer_phone;
          name.disabled = Boolean(selected);
          phone.disabled = Boolean(selected);
          pick.hidden = Boolean(selected);
          clear.hidden = !selected;
          sync();
        };
        pick.onclick = async () => {
          try {
            const selected = await pickSavedDeliveryCustomer(locationId);
            if (selected) setSelected(selected);
          } catch (error) {
            message.textContent = error.message || "No se pudieron cargar los clientes guardados.";
          }
        };
        clear.onclick = () => setSelected(null);
      }
      if (index === 1 && has("crm") && draft.crm_customer_id) {
        const section = form.querySelector("[data-address-editor]");
        const pick = form.querySelector("[data-pick-saved-address]");
        const clear = form.querySelector("[data-clear-saved-address]");
        const name = section.querySelector('[name="address_name"]');
        const addressSearch = section.querySelector("[data-address-search]");
        const addressText = section.querySelector("[data-address-text]");
        const addressReference = section.querySelector("[data-address-reference]");
        const setAddressLocked = (locked) => {
          [name, addressSearch, addressText, addressReference].forEach((input) => { input.disabled = locked; });
          section.querySelector("[data-address-map]").style.pointerEvents = locked ? "none" : "";
          pick.hidden = locked;
          clear.hidden = !locked;
        };
        pick.onclick = async () => {
          try {
            const selected = await pickSavedDeliveryAddress(locationId, draft.crm_customer_id);
            if (!selected) return;
            draft.customer_address_id = selected.id;
            draft.address_name = selected.address_name;
            draft.delivery_address = selected.formatted_address;
            draft.address_reference = selected.reference || "";
            draft.delivery_map = selected.latitude == null || selected.longitude == null
              ? null
              : { lat: selected.latitude, lng: selected.longitude, placeId: selected.geoapify_place_id || "" };
            name.value = draft.address_name;
            addressEditor.setValue({
              address: draft.delivery_address,
              reference: draft.address_reference,
              location: draft.delivery_map,
            });
            setAddressLocked(true);
            sync();
          } catch (error) {
            message.textContent = error.message || "No se pudieron cargar las direcciones guardadas.";
          }
        };
        clear.onclick = () => {
          draft.customer_address_id = null;
          draft.address_name = "";
          draft.delivery_address = "";
          draft.address_reference = "";
          draft.delivery_map = null;
          name.value = "";
          addressEditor.setValue({});
          setAddressLocked(false);
          sync();
        };
      }
      form.addEventListener("input", sync);
      form.querySelector("[data-close]").onclick = () => editor.close();
      form.onsubmit = (event) => {
        event.preventDefault(); sync();
        if (submit.disabled) return;
        if (phoneInput) {
          phoneInput.setCustomValidity(phoneInput.value && !/^9[0-9]{8}$/.test(phoneInput.value.trim())
            ? "Ingresa exactamente 9 dígitos y empieza con 9." : "");
          if (!form.reportValidity()) return;
        }
        const values = new FormData(form);
        for (const key of ["customer_name","customer_phone","address_name","delivery_address","address_reference","order_note"])
          if (values.has(key)) draft[key] = String(values.get(key) || "").trim();
        if (addressEditor) {
          const value = addressEditor.value();
          draft.delivery_address = value.address; draft.address_reference = value.reference; draft.delivery_map = value.location;
        }
        if (index === 2) draft.items = [...items.values()];
        editor.close(); drawCards();
      };
      editor.addEventListener("close", () => { addressEditor?.destroy(); editor.remove(); }, { once: true });
      sync();
    }
    dialog.querySelector("[data-close]").onclick = () => { if (!saving) dialog.close(); };
    dialog.addEventListener("cancel", (event) => { if (saving) event.preventDefault(); });
    save.onclick = async () => {
      if (!complete().every(Boolean) || save.disabled) return;
      saving = true; save.disabled = true; errorBox.textContent = "";
      try {
        const { error } = await supabase.rpc("delivery_create_manual_task_with_customer", {
          p_location_id: locationId, p_customer_name: draft.customer_name, p_customer_phone: draft.customer_phone,
          p_delivery_address: draft.delivery_address, p_address_reference: draft.address_reference,
          p_expected_order: draft.items, p_order_note: draft.order_note, p_address_name: draft.address_name,
          p_latitude: draft.delivery_map?.lat ?? null, p_longitude: draft.delivery_map?.lng ?? null,
          p_geoapify_place_id: draft.delivery_map?.placeId || "",
          p_crm_customer_id: draft.crm_customer_id,
          p_customer_address_id: draft.customer_address_id,
        });
        if (error) throw error;
        dialog.close(); toast("Tarea de envío creada."); await loadDelivery();
      } catch (error) {
        saving = false;
        errorBox.textContent = String(error?.message || "").includes("customer_document_note_ambiguous")
          ? "La nota contiene más de un DNI. Deja un solo marcador ... seguido por ocho dígitos."
          : "No se pudo crear la tarea de envío. Revisa los datos e inténtalo de nuevo.";
        save.disabled = !complete().every(Boolean);
      }
    };
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    drawCards();
  }
  async function openDeliveryOrderPicker(taskId) {
    const task = data.deliveryTasks.find((item) => item.id === taskId);
    if (!task || !canOperateDelivery()) return;
    const dialog = document.createElement("dialog");
    dialog.className = "password-dialog delivery-dialog delivery-order-picker-dialog";
    dialog.innerHTML = `<div class="panel-title">Enlazar pedido a la tarea de envío</div><p class="meta">Solo se muestran pedidos de la misma sede que coinciden con la orden esperada. El vínculo no modifica el pedido.</p><div class="delivery-order-candidates"><div class="stats-loading-bar">Buscando pedidos…</div></div><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-delivery-close>Cerrar</button></div>`;
    document.body.append(dialog); dialog.showModal(); dialog.querySelector("[data-delivery-close]").onclick = () => dialog.close();
    dialog.addEventListener("close", () => dialog.remove());
    const candidates = dialog.querySelector(".delivery-order-candidates");
    const result = await supabase.rpc("delivery_list_linkable_orders",{p_task_id:taskId});
    if (!dialog.open) return;
    if (result.error) {
      candidates.innerHTML = `<div class="empty">No se pudieron consultar los pedidos de esta sede.</div>`;
      return;
    }
    const productsResult = await supabase.from("products").select("id,name,product_kind").eq("restaurant_id",state.restaurantId);
    if (productsResult.error) {
      candidates.innerHTML = `<div class="empty">No se pudo comparar el pedido esperado con el menú actual.</div>`;
      return;
    }
    const productsById = new Map((productsResult.data || []).map((product) => [product.id,product]));
    const alreadyLinked = new Set(data.deliveryTasks.map((item) => item.linked_open_order_id).filter(Boolean));
    const matches = (result.data || []).filter((order) => !alreadyLinked.has(order.id) && deliveryOrderMatches(task,order,productsById));
    candidates.innerHTML = matches.length ? matches.map((order) => `<button class="delivery-order-candidate" type="button" data-delivery-link-order="${escText(order.id)}"><span><strong>Pedido ${escText(order.id.slice(0,8))}</strong><small>${escText(order.operator_name_snapshot || "Equipo")} · ${formatTime(order.updated_at)} · ${order.status === "paid" ? "Pagado" : "Abierto"}</small></span><span class="delivery-match-badge">Coincide</span></button>`).join("") : `<div class="delivery-no-match"><strong>No hay coincidencias disponibles</strong><p>El pedido debe estar en la misma sede y contener los mismos productos y cantidades que la tarea de envío.</p></div>`;
    candidates.querySelectorAll("[data-delivery-link-order]").forEach((button) => button.onclick = async () => {
      button.disabled = true;
      const { error } = await supabase.rpc("delivery_link_open_order",{p_task_id:taskId,p_open_order_id:button.dataset.deliveryLinkOrder});
      if (error) {
        dialog.querySelector(".password-error").textContent = error.message?.includes("delivery_order_already_linked") ? "Ese pedido ya está enlazado a otra Tarea de Envío." : error.message?.includes("delivery_order_does_not_match_expected") ? "El detalle del pedido ya no coincide con la orden esperada." : "El pedido cambió o ya no se puede enlazar. Actualiza Delivery e inténtalo de nuevo.";
        button.disabled = false; return;
      }
      dialog.close(); toast("Pedido enlazado con la tarea de envío."); await loadDelivery();
    });
  }
  async function markDeliveryReady(taskId) {
    if (!canOperateDelivery() || has("kitchen")) return;
    const button = document.querySelector(`[data-delivery-ready="${CSS.escape(taskId)}"]`);
    if (button) button.disabled = true;
    const { error } = await supabase.rpc("delivery_mark_ready",{p_task_id:taskId});
    if (error) {
      const message = String(error.message || "");
      toast(message.includes("delivery_payment_required") ? "Esta tarea de envío requiere que el pedido esté pagado antes de marcarlo listo." : "No se pudo marcar la tarea de envío lista. Actualiza Delivery y revisa el estado del pedido.");
    } else toast("Tarea de Envío marcada como lista para entregar.");
    await loadDelivery();
  }
  async function startDelivery(taskId) {
    const button = document.querySelector(`[data-delivery-start="${CSS.escape(taskId)}"]`);
    if (button) button.disabled = true;
    const { error } = await supabase.rpc("delivery_start_task", { p_task_id: taskId });
    if (error) {
      toast(error.message?.includes("delivery_task_not_ready_to_start")
        ? "La tarea cambió de estado. Actualiza Delivery e inténtalo de nuevo."
        : "No se pudo iniciar la entrega. Actualiza Delivery e inténtalo de nuevo.");
      if (button) button.disabled = false;
      await loadDelivery({ silent: true });
      return;
    }
    await loadDelivery();
  }
  function closeDeliveryTask(taskId, cancel) {
    if (!canOperateDelivery() && !(courierDeliveryView() && !cancel)) return;
    const dialog = document.createElement("dialog");
    dialog.className = "password-dialog delivery-dialog";
    dialog.innerHTML = `<form class="delivery-task-form"><div class="panel-title">${cancel ? "Cancelar Tarea de Envío" : "Confirmar entrega"}</div><p class="meta">${cancel ? "Indica por qué se cancela esta entrega." : "Confirma que el pedido fue entregado al cliente."}</p>${cancel ? '<label class="dialog-label">Motivo<textarea name="reason" required maxlength="500" rows="3"></textarea></label>' : ""}<p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-close>Volver</button><button type="submit" class="btn primary">${cancel ? "Cancelar Tarea de Envío" : "Confirmar entrega"}</button></div></form>`;
    document.body.append(dialog); dialog.showModal();
    dialog.querySelector("[data-close]").onclick = () => dialog.close();
    dialog.addEventListener("close", () => dialog.remove());
    const form = dialog.querySelector("form");
    form.onsubmit = async (event) => {
      event.preventDefault();
      const button = form.querySelector('[type="submit"]');
      if (button.disabled) return;
      const reason = String(new FormData(form).get("reason") || "").trim();
      if (cancel && !reason) { form.querySelector(".password-error").textContent = "Escribe el motivo de cancelación."; return; }
      button.disabled = true;
      const { error } = await supabase.rpc("delivery_finish_task",{p_task_id:taskId,p_cancel:cancel,p_reason:reason});
      if (error) { form.querySelector(".password-error").textContent = "No se pudo cerrar la tarea de envío. Actualiza Delivery y vuelve a intentarlo."; button.disabled = false; return; }
      dialog.close(); toast(cancel ? "Tarea de Envío cancelada." : "Entrega confirmada."); await loadDelivery();
    };
  }
  async function deleteUnlinkedDeliveryTask(taskId) {
    const task = data.deliveryTasks.find((item) => item.id === taskId);
    if (!task || task.status !== "waiting_order" || task.linked_open_order_id || !canOperateDelivery()) return;
    if (!confirm("¿Eliminar esta tarea de envío? Solo se eliminará la tarea sin pedido enlazado.")) return;
    const { error } = await supabase.rpc("delivery_delete_unlinked_task", { p_task_id: taskId });
    if (error) {
      toast(error.message?.includes("delivery_task_not_deletable")
        ? "La tarea ya tiene pedido o cambió de estado. Actualiza Delivery."
        : "No se pudo eliminar la tarea. Actualiza Delivery e inténtalo de nuevo.");
      return;
    }
    toast("Tarea de envío eliminada.");
    await loadDelivery();
  }
  function renderKitchen() {
    const cards = data.kitchen.map((entry) => {
      const items = Array.isArray(entry.items) ? entry.items : [];
      return `<article class="panel kitchen-order-card"><header><div><div class="kitchen-order-ref">Pedido ${entry.shift_order_number ? `N.° ${entry.shift_order_number}` : ""}${entry.table_label ? ` · ${escText(entry.table_label)}` : ""}</div><div class="meta">Origen: ${entry.source_order_kind === "open" ? "pedido abierto" : "pedido pagado"} · Ingresó ${formatTime(entry.queued_at)}</div></div><button class="btn primary" data-kitchen-action="order_ready" data-entry="${entry.id}">Dar pedido como listo</button></header>${entry.order_note ? `<p class="kitchen-note">${escText(entry.order_note)}</p>` : ""}<div class="kitchen-items">${items.map((item, index) => {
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
    const canEdit = canEditSalonMap();
    const tracks = (axis) => {
      const values = axis === "row" ? (floor?.row_sizes || []) : (floor?.column_sizes || []);
      const total = values.reduce((sum, value) => sum + Number(value || 1), 0) || 1;
      let running = 0;
      return values.slice(0, -1).map((value, index) => { running += Number(value || 1); return `<button type="button" class="salon-track-handle salon-track-handle-${axis}" data-resize-axis="${axis}" data-resize-index="${index}" style="${axis === "row" ? `top:${(running / total * 100).toFixed(3)}%` : `left:${(running / total * 100).toFixed(3)}%`}" aria-label="Ajustar ${axis === "row" ? `alto de fila ${index + 1}` : `ancho de columna ${index + 1}`}"><span>${axis === "row" ? "↕" : "↔"}</span></button>`; }).join("");
    };
    const doorSlotsData = floor ? floorPerimeter(floor) : [];
    const perimeterCells = new Set(doorSlotsData.map((cell) => cellKey(cell.row, cell.column)));
    const doors = (floor?.doors || []).map((raw) => {
      const door = normalizeDoor(raw, floor);
      const segments = doorSegments(door);
      if (!segments.every((segment) => doorSlotsData.some((edge) => edge.row === segment.row && edge.column === segment.column && edge.side === segment.side))) return "";
      const horizontal = door.side === "top" || door.side === "bottom";
      const left = door.side === "left" ? trackPercent(floor, "column", door.column, false) : door.side === "right" ? trackPercent(floor, "column", door.column + 1, false) : Number(trackPercent(floor, "column", door.column, false)) + Number(trackSpanPercent(floor, "column", door.column, door.span)) / 2;
      const top = door.side === "top" ? trackPercent(floor, "row", door.row, false) : door.side === "bottom" ? trackPercent(floor, "row", door.row + 1, false) : Number(trackPercent(floor, "row", door.row, false)) + Number(trackSpanPercent(floor, "row", door.row, door.span)) / 2;
      const width = horizontal ? `${trackSpanPercent(floor, "column", door.column, door.span)}%` : "11px";
      const height = horizontal ? "11px" : `${trackSpanPercent(floor, "row", door.row, door.span)}%`;
      return `<button type="button" class="salon-door salon-door-${door.side}" style="left:${left}%;top:${top}%;width:${width};height:${height}" data-door-cell="${door.row}:${door.column}:${door.side}" data-door-span="${door.span}" aria-label="Puerta ${door.side}" title="Puerta"></button>`;
    }).join("");
    const doorSlots = data.editingMap && data.editorTool === "door" ? doorSlotsData.map((segment) => {
      const active = (floor.doors || []).some((door) => doorHasSegment(normalizeDoor(door, floor), segment));
      const x = segment.side === "left" ? trackPercent(floor,"column",segment.column,false) : segment.side === "right" ? trackPercent(floor,"column",segment.column+1,false) : trackPercent(floor,"column",segment.column); const y = segment.side === "top" ? trackPercent(floor,"row",segment.row,false) : segment.side === "bottom" ? trackPercent(floor,"row",segment.row+1,false) : trackPercent(floor,"row",segment.row); const position = `left:${x}%;top:${y}%`;
      return `<button type="button" class="salon-door-slot salon-door-slot-${segment.side} ${active ? "is-active" : ""}" style="${position}" data-door-cell="${segment.row}:${segment.column}:${segment.side}" aria-label="${active ? "Puerta colocada" : "Colocar puerta"}"></button>`;
    }).join("") : "";
    const mapCells = floor ? Array.from({ length: floor.grid_rows }, (_, row) => Array.from({ length: floor.grid_columns }, (_, column) => { if (isInsetCell(floor, row, column)) return ""; const cls = perimeterCells.has(cellKey(row, column)) ? "is-perimeter" : ""; const attrs = `style="grid-row:${row+1};grid-column:${column+1}" data-map-cell="${row}:${column}"`; return data.editingMap ? `<button type="button" class="salon-map-cell ${cls}" ${attrs} aria-label="Celda ${row+1}, ${column+1}"></button>` : `<div class="salon-map-cell ${cls}" ${attrs} aria-hidden="true"></div>`; }).join("")).join("") : "";
    const cellMenu = data.cellMenu && data.cellMenu.floorId === floor?.id ? `<div class="salon-map-context" style="left:${trackPercent(floor, "column", data.cellMenu.column)}%;top:${trackPercent(floor, "row", data.cellMenu.row)}%"><button type="button" data-inset-action="${data.cellMenu.restore ? "restore" : "inset"}">${data.cellMenu.restore ? "Restaurar" : "Tragar borde"}</button></div>` : "";
    const doorMenu = data.doorMenu && data.doorMenu.floorId === floor?.id ? `<div class="salon-map-context salon-door-menu" style="left:${trackPercent(floor, "column", data.doorMenu.segment.column)}%;top:${trackPercent(floor, "row", data.doorMenu.segment.row)}%"><button type="button" data-door-action="delete">Eliminar</button>${data.doorMenu.directions.map((direction) => `<button type="button" data-door-action="merge" data-direction="${direction}">Fusionar ${direction === "left" ? "a la izquierda" : direction === "right" ? "a la derecha" : direction === "up" ? "arriba" : "abajo"}</button>`).join("")}</div>` : "";
    const voidCells = floor ? (floor.inset_cells || []).map((cell) => { const attrs = `style="grid-row:${Number(cell.row)+1};grid-column:${Number(cell.column)+1}" data-map-cell="${Number(cell.row)}:${Number(cell.column)}"`; return data.editingMap ? `<button type="button" class="salon-grid-void" ${attrs} aria-label="Espacio vacío del borde"></button>` : `<div class="salon-grid-void" ${attrs} aria-hidden="true"></div>`; }).join("") : "";
    const grid = floor ? `<div class="salon-map-stage ${data.editingMap ? "is-editing" : ""}"><div class="salon-map-grid ${data.editingMap ? "is-editing" : ""}" data-editor-tool="${data.editingMap ? data.editorTool : "none"}" style="--map-cols:${floor.grid_columns};--map-rows:${floor.grid_rows};grid-template-columns:${(floor.column_sizes || Array(floor.grid_columns).fill(1)).map((x)=>`${Number(x)}fr`).join(" ")};grid-template-rows:${(floor.row_sizes || Array(floor.grid_rows).fill(1)).map((x)=>`${Number(x)}fr`).join(" ")}">${voidCells}${mapCells}${tables.map((table) => `<button type="button" class="salon-table ${data.editingMap ? "is-editing" : ""} ${table.status === "occupied" ? "is-occupied" : ""} ${table.fusion_group_id ? "is-fused" : ""} ${data.selectedTableId === table.id ? "is-selected" : ""} ${data.dragging === table.id ? "is-dragging" : ""}" aria-label="Mesa ${table.table_number}, ${table.status === "occupied" ? "ocupada" : "libre"}" style="grid-row:${table.grid_row+1}/span ${table.row_span};grid-column:${table.grid_column+1}/span ${table.column_span}" data-table="${table.id}" data-number="${table.table_number}"><span class="salon-table-number">${table.table_number}</span></button>`).join("")}</div>${data.editingMap ? `${tracks("row")}${tracks("column")}${doors}${doorSlots}${cellMenu}${doorMenu}<button class="salon-edge-add salon-edge-add-column" data-add-track="column" type="button" aria-label="Agregar columna"></button><button class="salon-edge-add salon-edge-add-row" data-add-track="row" type="button" aria-label="Agregar fila"></button>` : doors}</div>` : '<div class="empty salon-empty">Crea un piso desde la lista de pisos para empezar.</div>';
    const mapHead = `<header class="salon-canvas-head"><strong>${escText(floor?.name || "Salón")}</strong><span>${floor ? `${floor.grid_rows} × ${floor.grid_columns}${data.settings.salon_show_seats && floor.seat_count != null ? ` · ${floor.seat_count} sillas` : ""}` : "Sin pisos"}</span></header>`;
    const editorTools = `<nav class="salon-tool-rail" aria-label="Herramientas del mapa"><button class="salon-tool ${data.editorTool === "select" ? "is-active" : ""}" data-salon-tool="select" type="button" aria-label="Editar mesa seleccionada" title="Editar mesa seleccionada" ${floorTables.some((item) => item.id === data.selectedTableId && item.status !== "occupied") ? "" : "disabled"}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 20 4.5-.9L20 7.6 16.4 4 4.9 15.5 4 20Z"/><path d="m14.8 5.7 3.5 3.5"/></svg></button><button class="salon-tool ${data.editorTool === "table" ? "is-active" : ""}" data-salon-tool="table" type="button" aria-label="Agregar mesa" title="Agregar mesa"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16M6 8l1 12m11-12-1 12M8 12h8"/><path d="M12 3v4m-2-2h4"/></svg></button><button class="salon-tool ${data.editorTool === "door" ? "is-active" : ""}" data-salon-tool="door" type="button" aria-label="Colocar puerta" title="Colocar o quitar puerta"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 21V3h14v18M8 21V6l8 2v13M13 14h.1"/></svg></button><button class="salon-tool" data-salon-tool="seats" type="button" aria-label="Cantidad de sillas" title="Cantidad de sillas"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4a2 2 0 1 1 4 0v4H7V4Zm6 0a2 2 0 1 1 4 0v4h-4V4ZM6 9h12v5H6zM8 14l-1 6m10-6 1 6m-6-6v6"/></svg></button><button class="salon-tool" data-salon-tool="grid" type="button" aria-label="Filas y columnas" title="Filas y columnas"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v16H4zM4 10h16M10 4v16M16 4v16M4 16h16"/></svg></button><button class="salon-tool" data-salon-tool="floors" type="button" aria-label="Lista de pisos" title="Lista de pisos"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h12M3 6h.1M3 12h.1M3 18h.1"/></svg></button></nav>`;
    const viewer = `<div class="salon-layout"><section class="panel salon-map-panel">${mapHead}${grid}</section><section class="panel salon-service-panel"><div class="panel-head"><div><div class="panel-title">Listos para entregar</div><div class="meta">${data.service.length} pedidos esperan en Salón</div></div></div><div class="salon-service-list">${data.service.map((entry) => `<article class="salon-service-card"><div class="salon-service-title"><strong>Pedido ${entry.shift_order_number ? `N.° ${entry.shift_order_number}` : ""}${entry.table_label ? ` · ${escText(entry.table_label)}` : ""}</strong><span class="meta">${formatTime(entry.queued_at)}</span><span class="salon-payment-state ${data.servicePaymentStates[entry.source_order_id] === "paid" ? "is-paid" : "is-open"}">${data.servicePaymentStates[entry.source_order_id] === "paid" ? "Pagado" : "Pendiente de pago"}</span></div>${entry.order_note ? `<p>${escText(entry.order_note)}</p>` : ""}<ul>${(entry.items || []).map((item) => {
      const isKitchenOrder = entry.kitchen_entry_id && Array.isArray(item.units);
      const readyCount = isKitchenOrder ? item.units.filter((unit) => unit.status === "ready").length : Number(item.quantity || 0);
      const unavailableCount = isKitchenOrder ? item.units.filter((unit) => unit.status === "out_of_stock").length : 0;
      const name = escText([item.name, item.variant_name].filter(Boolean).join(" · "));
      return `<li>${readyCount > 0 ? `${readyCount} × ${name}` : `Sin unidades disponibles · ${name}`}${unavailableCount > 0 ? ` · ${unavailableCount} sin stock` : ""}</li>`;
    }).join("")}</ul><button class="btn primary" data-salon-delivered="${entry.id}">Marcar como entregado</button></article>`).join("") || '<div class="empty">No hay pedidos esperando entrega.</div>'}</div></section></div>`;
    const editor = `<div class="salon-editor-layout"><section class="panel salon-editor-canvas">${mapHead}${data.placingDoor ? '<p class="salon-map-hint">Selecciona un segmento del borde para colocar o quitar una puerta.</p>' : data.editorTool === "table" ? '<p class="salon-map-hint">Selecciona una celda vacía para colocar la mesa.</p>' : ""}${grid}</section>${editorTools}</div>`;
    return `${data.error ? `<div class="inline-error" role="alert">${escText(data.error)}</div>` : ""}${data.editingMap && mapHasChanges() ? '<div class="salon-unsaved-banner">Cambios del mapa sin guardar</div>' : ""}${data.loading && data.loadedSalonRestaurantId !== state.restaurantId ? '<div class="stats-loading-bar">Actualizando Salón…</div>' : ""}${data.editingMap ? editor : viewer}`;
  }
  function headerButton() {
    if (state.page !== "salon") return "";
    const selectedLocation = data.locations.find((location) => location.id === data.locationId);
    const locationPicker = isAdmin() && !data.editingMap && data.locations.length > 1 ? `<button class="circular-on-header salon-location-header" id="salon-location-picker" type="button" aria-label="Cambiar sede. Sede actual: ${escText(selectedLocation?.name || "Sede")}" title="Cambiar sede"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s7-5.2 7-11a7 7 0 1 0-14 0c0 5.8 7 11 7 11Z"/><circle cx="12" cy="10" r="2.2"/><path d="M4 21h16"/></svg></button>` : "";
    const canEdit = canEditSalonMap();
    if (!canEdit) return locationPicker;
    const label = data.editingMap ? "Ver mapa" : "Editar mapa";
    const editToggle = `<button class="circular-on-header salon-edit-map-header ${!data.editingMap ? "is-active" : ""}" id="salon-edit-map" type="button" aria-label="${label}" title="${label}">${data.editingMap ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/></svg>' : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15.8 5.2 3 3M4 20l4.2-.8L19 8.4a2.1 2.1 0 0 0-3-3L5.2 16.2 4 20Z"/><path d="M4 20h6"/></svg>'}</button>`;
    const changed = mapHasChanges();
    const saveButton = data.editingMap ? `<button class="circular-on-header salon-save-map-header ${changed && !data.savingMap ? "is-active" : ""}" id="salon-save-map" type="button" aria-label="Guardar cambios" title="${data.savingMap ? "Guardando cambios" : "Guardar cambios"}" ${!changed || data.savingMap ? "disabled" : ""}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h12l4 4v14H3V3h2Z"/><path d="M7 3v6h10V3M7 21v-7h10v7"/></svg></button>` : "";
    return locationPicker + saveButton + editToggle;
  }
  function headerLabel() {
    if (state.page !== "salon") return "";
    if (!isAdmin()) return state.site || "Mi sede";
    const selectedLocation = data.locations.find((location) => location.id === data.locationId);
    return selectedLocation?.name || "Selecciona una sede";
  }
  function openLocationPicker() {
    if (!isAdmin() || data.editingMap || data.locations.length < 2) return;
    const dialog = document.createElement("dialog");
    dialog.className = "password-dialog salon-dialog salon-location-dialog";
    dialog.innerHTML = `<div class="panel-title">Elegir sede</div><p class="meta">Abre el mapa de Salón de una sede.</p><div class="salon-location-options">${data.locations.map((location, index) => `<button type="button" class="salon-location-option ${location.id === data.locationId ? "is-selected" : ""}" data-location-id="${escText(location.id)}"><span>${escText(location.name)}</span><small>Sede ${index + 1}</small></button>`).join("")}</div><div class="dialog-actions"><button type="button" class="btn secondary" data-close>Cancelar</button></div>`;
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector("[data-close]").onclick = () => dialog.close();
    dialog.querySelectorAll("[data-location-id]").forEach((button) => button.onclick = async () => {
      const location = data.locations.find((item) => item.id === button.dataset.locationId);
      if (!location || location.id === data.locationId) return dialog.close();
      data.locationId = location.id;
      data.locationIndex = data.locations.findIndex((item) => item.id === location.id) + 1;
      data.floorId = "";
      data.floors = []; data.tables = []; data.service = [];
      dialog.close();
      await loadSalon();
    });
    dialog.addEventListener("close", () => dialog.remove());
  }
  function renderWorkspace(page = data.page) {
    if (page === "crm") return crm.render();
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
    data.cellMenu = null;
    data.doorMenu = null;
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
      const p_floors = data.draftFloors.map(({ id, name, sort_order, grid_rows, grid_columns, seat_count, row_sizes, column_sizes, doors, inset_cells }) => ({ id, name, sort_order, grid_rows, grid_columns, seat_count, row_sizes, column_sizes, doors: (doors || []).map((door) => normalizeDoor(door, { grid_rows, grid_columns })), inset_cells: inset_cells || [] }));
      const p_tables = data.draftTables.map(({ id, floor_id, table_number, grid_row, grid_column, row_span, column_span, fusion_group_id }) => ({ id, floor_id, table_number, grid_row, grid_column, row_span, column_span, fusion_group_id: fusion_group_id || null }));
      const { error } = await supabase.rpc("salon_save_map_for_location", {
        p_location_id: data.locationId,
        p_floors,
        p_tables,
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
      console.error("salon_map_save_failed", JSON.stringify({ code: error?.code || null, message: error?.message || String(error), details: error?.details || null, hint: error?.hint || null }));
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
    if (message.includes("salon_door_invalid")) return "Una puerta dejó de coincidir con el perímetro o quedó sobre una mesa. Corrige el mapa y vuelve a guardar.";
    if (message.includes("salon_boundary_invalid")) return "Una celda vacía no puede ocultar todo un borde ni cubrir una mesa o puerta. Revisa el perímetro del mapa.";
    if (message.includes("salon_floor_dimensions_invalid") || message.includes("salon_table_dimensions_invalid") || message.includes("salon_map_payload_invalid")) return "El mapa tiene dimensiones inválidas. Revisa el piso y sus mesas.";
    if (message.includes("salon_floor_name_taken")) return "Ya existe un piso con ese nombre.";
    if (message.includes("salon_map_permission_denied")) return "Tu cuenta no tiene permiso para editar el mapa.";
    if (message.includes("salon_location_required")) return "Selecciona una sede para guardar su mapa.";
    if (message.includes("salon_location_invalid")) return "La sede seleccionada ya no está disponible. Actualiza la pantalla e inténtalo de nuevo.";
    if (message.includes("salon_location_forbidden")) return "Tu cuenta solo puede administrar el mapa de su sede asignada.";
    return message || "No se pudo guardar el mapa.";
  }
  function addDraftFloor({ name = "", rows = 8, columns = 8 } = {}) {
    const cleanName = String(name).trim();
    if (!cleanName) throw new Error("Escribe el nombre del piso.");
    if (mapFloors().some((floor) => floor.name.trim().toLowerCase() === cleanName.toLowerCase())) throw new Error("Ya existe un piso con ese nombre.");
    const id = crypto.randomUUID();
    data.draftFloors.push({ id, name: cleanName, sort_order: Math.max(-1, ...mapFloors().map((floor) => Number(floor.sort_order) || 0)) + 1, grid_rows: rows, grid_columns: columns, seat_count: null, row_sizes: Array(rows).fill(1), column_sizes: Array(columns).fill(1), doors: [], inset_cells: [] });
    data.floorId = id;
    data.selectedTableId = "";
  }
  function addDraftTableAt(row = 0, column = 0) {
    const floor = mapFloors().find((item) => item.id === data.floorId);
    if (!floor) return toast("Crea o selecciona un piso primero.");
    const tables = mapTables();
    const number = Array.from({ length: 100 }, (_, index) => index + 1).find((candidate) => !tables.some((table) => table.table_number === candidate));
    if (!number) return toast("El restaurante ya alcanzó el límite de 100 mesas.");
    const collision = (r, c) => isInsetCell(floor, r, c) || tables.some((table) => table.floor_id === floor.id && r < table.grid_row + table.row_span && r + 1 > table.grid_row && c < table.grid_column + table.column_span && c + 1 > table.grid_column);
    let cell = { row, column };
    if (cell.row < 0 || cell.row >= floor.grid_rows || cell.column < 0 || cell.column >= floor.grid_columns || collision(cell.row, cell.column)) {
      cell = null;
      for (let r = 0; r < floor.grid_rows && !cell; r += 1) for (let c = 0; c < floor.grid_columns && !cell; c += 1) if (!collision(r, c)) { cell = { row: r, column: c }; break; }
    }
    if (!cell) return toast("No hay una celda libre para agregar una mesa.");
    const table = { id: crypto.randomUUID(), floor_id: floor.id, table_number: number, grid_row: cell.row, grid_column: cell.column, row_span: 1, column_span: 1, fusion_group_id: null, status: "free" };
    data.draftTables.push(table);
    data.selectedTableId = "";
    data.editorTool = "none";
    data.placingDoor = false;
    data.cellMenu = null;
    data.doorMenu = null;
    refreshView();
    data.doorMenu = null;
    refreshView();
  }

  function tableCoversCell(floorId, row, column) {
    return mapTables().some((table) => table.floor_id === floorId && row >= table.grid_row && row < table.grid_row + table.row_span && column >= table.grid_column && column < table.grid_column + table.column_span);
  }
  function doorCoversCell(floor, row, column) {
    return (floor.doors || []).some((raw) => doorSegments(normalizeDoor(raw, floor)).some((segment) => segment.row === row && segment.column === column));
  }
  function canInsetCell(floor, row, column) {
    if (!floorPerimeter(floor).some((cell) => cell.row === row && cell.column === column)) return false;
    if (tableCoversCell(floor.id, row, column) || doorCoversCell(floor, row, column)) return false;
    const remaining = [];
    for (let r = 0; r < floor.grid_rows; r += 1) for (let c = 0; c < floor.grid_columns; c += 1) {
      if (!isInsetCell(floor, r, c) && !(r === row && c === column)) remaining.push({ row: r, column: c });
    }
    return remaining.length > 0 && !Array.from({ length: floor.grid_rows }, (_, r) => r).some((r) => remaining.every((cell) => cell.row !== r))
      && !Array.from({ length: floor.grid_columns }, (_, c) => c).some((c) => remaining.every((cell) => cell.column !== c));
  }
  function canRestoreCell(floor, row, column) {
    if (!isInsetCell(floor, row, column)) return false;
    if (tableCoversCell(floor.id, row, column)) return false;
    const restoredFloor = { ...floor, inset_cells: (floor.inset_cells || []).filter((cell) => !(Number(cell.row) === row && Number(cell.column) === column)) };
    const perimeter = floorPerimeter(restoredFloor);
    return (floor.doors || []).every((raw) => doorSegments(normalizeDoor(raw, floor)).every((door) => perimeter.some((segment) => segment.row === door.row && segment.column === door.column && segment.side === door.side)));
  }
  function doorMergeDirections(floor, door) {
    const horizontal = door.side === "top" || door.side === "bottom";
    const selectedIndex = (floor.doors || []).findIndex((raw) => doorHasSegment(normalizeDoor(raw, floor), door));
    return (horizontal ? ["left", "right"] : ["up", "down"]).filter((direction) => {
      const delta = direction === "left" ? [0, -1] : direction === "right" ? [0, 1] : direction === "up" ? [-1, 0] : [1, 0];
      const row = door.row + delta[0], column = door.column + delta[1];
      const candidate = { row, column, side: door.side };
      return floorPerimeter(floor).some((segment) => segment.row === row && segment.column === column && segment.side === door.side)
        && !tableCoversCell(floor.id, row, column)
        && (floor.doors || []).some((raw, index) => index !== selectedIndex && doorHasSegment(normalizeDoor(raw, floor), candidate));
    });
  }
  function setInsetCell(action) {
    const target = data.cellMenu;
    const floor = mapFloors().find((item) => item.id === target?.floorId);
    if (!floor) return;
    const insets = floor.inset_cells || [];
    if (action === "inset" && canInsetCell(floor, target.row, target.column)) insets.push({ row: target.row, column: target.column });
    else if (action === "restore" && canRestoreCell(floor, target.row, target.column)) floor.inset_cells = insets.filter((cell) => !(Number(cell.row) === target.row && Number(cell.column) === target.column));
    floor.inset_cells = insets;
    data.cellMenu = null;
    refreshView();
  }
  function actOnDoor(action, direction = "") {
    const target = data.doorMenu;
    const floor = mapFloors().find((item) => item.id === target?.floorId);
    if (!floor) return;
    const doors = floor.doors || [];
    const index = doors.findIndex((raw) => doorHasSegment(normalizeDoor(raw, floor), target.segment));
    if (index < 0) return;
    if (action === "delete") doors.splice(index, 1);
    if (action === "merge") {
      const door = normalizeDoor(doors[index], floor);
      const delta = direction === "left" ? [0, -1] : direction === "right" ? [0, 1] : direction === "up" ? [-1, 0] : [1, 0];
      const neighborSegment = { row: target.segment.row + delta[0], column: target.segment.column + delta[1], side: target.segment.side };
      const otherIndex = doors.findIndex((raw, i) => i !== index && doorHasSegment(normalizeDoor(raw, floor), neighborSegment));
      if (otherIndex < 0) return;
      const other = normalizeDoor(doors[otherIndex], floor);
      if (other.side !== door.side) return;
      const segments = [...doorSegments(door), ...doorSegments(other)].sort((a, b) => a.row - b.row || a.column - b.column);
      const expectedLength = door.span + other.span;
      if (segments.length !== expectedLength || !segments.every((segment, i) => i === 0 || (door.side === "top" || door.side === "bottom" ? segment.row === segments[0].row && segment.column === segments[i - 1].column + 1 : segment.column === segments[0].column && segment.row === segments[i - 1].row + 1))) return;
      doors[index] = { row: segments[0].row, column: segments[0].column, side: door.side, span: expectedLength };
      doors.splice(otherIndex, 1);
    }
    floor.doors = doors;
    data.doorMenu = null;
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
  function observeGridLayout() {
    data.layoutObserver?.disconnect();
    const grid = document.querySelector(".salon-map-grid.is-editing"), stage = document.querySelector(".salon-map-stage.is-editing");
    if (!grid || !stage) return;
    const syncHandles = () => {
      const gridRect = grid.getBoundingClientRect(), stageRect = stage.getBoundingClientRect(), style = getComputedStyle(grid);
      const rows = style.gridTemplateRows.split(" ").map((value) => parseFloat(value) || 0), columns = style.gridTemplateColumns.split(" ").map((value) => parseFloat(value) || 0);
      let position = parseFloat(style.paddingTop) || 0;
      document.querySelectorAll(".salon-track-handle-row").forEach((handle, index) => { position += rows[index] || 0; handle.style.top = `${gridRect.top - stageRect.top + position}px`; position += parseFloat(style.rowGap) || 0; });
      position = parseFloat(style.paddingLeft) || 0;
      document.querySelectorAll(".salon-track-handle-column").forEach((handle, index) => { position += columns[index] || 0; handle.style.left = `${gridRect.left - stageRect.left + position}px`; position += parseFloat(style.columnGap) || 0; });
    };
    const mutation = new MutationObserver(syncHandles);
    mutation.observe(grid, { attributes: true, attributeFilter: ["style", "class"] });
    const resize = new ResizeObserver(syncHandles); resize.observe(grid); resize.observe(stage);
    data.layoutObserver = { disconnect() { mutation.disconnect(); resize.disconnect(); } };
    syncHandles();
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
    if (delta < 0) floor.inset_cells = (floor.inset_cells || []).filter((cell) => axis === "row" ? Number(cell.row) < next : Number(cell.column) < next); const perimeter = floorPerimeter(floor); floor.doors = (floor.doors || []).filter((raw) => doorSegments(normalizeDoor(raw, floor)).every((door) => perimeter.some((segment) => segment.row === door.row && segment.column === door.column && segment.side === door.side)));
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
    const draw = () => {
      d.innerHTML = `<div class="panel-title">Pisos</div><div class="salon-floor-list">${rows()}</div><div class="dialog-actions"><button type="button" class="btn secondary" data-close>Cerrar</button><button type="button" class="btn primary" data-add-floor>＋ Agregar piso</button></div>`;
      d.querySelector("[data-close]").onclick = () => d.close();
      d.querySelector("[data-add-floor]").onclick = () => {
        d.close();
        const counter = (label, field, value) => `<div><span>${label}</span><button type="button" data-floor-size="${field}" data-delta="1" aria-label="Aumentar ${label.toLowerCase()}">+</button><strong data-floor-size-value="${field}">${value}</strong><button type="button" data-floor-size="${field}" data-delta="-1" aria-label="Reducir ${label.toLowerCase()}">−</button></div>`;
        showDialog("Agregar piso", `<label class="dialog-label">Nombre del piso<input name="name" maxlength="40" required placeholder="Ej. Primer piso"></label><div class="salon-grid-counts salon-floor-size-counts">${counter("Filas", "rows", 8)}${counter("Columnas", "columns", 8)}</div><input type="hidden" name="rows" value="8"><input type="hidden" name="columns" value="8">`, async (form) => {
          const rows = Number(form.get("rows")), columns = Number(form.get("columns"));
          if (!Number.isInteger(rows) || rows < 3 || rows > 30 || !Number.isInteger(columns) || columns < 3 || columns > 30) throw new Error("El piso debe tener entre 3 y 30 filas y columnas.");
          addDraftFloor({ name: form.get("name"), rows, columns });
        }, { reload: false });
        const editor = document.querySelector("dialog[open].password-dialog");
        editor?.querySelectorAll("[data-floor-size]").forEach((button) => button.onclick = () => {
          const field = button.dataset.floorSize, input = editor.querySelector(`[name="${field}"]`), next = Math.max(3, Math.min(30, Number(input.value) + Number(button.dataset.delta)));
          input.value = String(next); editor.querySelector(`[data-floor-size-value="${field}"]`).textContent = String(next);
          editor.querySelectorAll(`[data-floor-size="${field}"]`).forEach((control) => { const delta = Number(control.dataset.delta); control.disabled = delta > 0 ? next >= 30 : next <= 3; });
        });
      };
      d.querySelectorAll("[data-select-floor]").forEach((button) => button.onclick = () => { data.floorId = button.dataset.selectFloor; data.selectedTableId = ""; d.close(); refreshView(); });
      d.querySelectorAll("[data-delete-floor]").forEach((button) => button.onclick = () => { const id = button.dataset.deleteFloor; const floor = mapFloors().find((item) => item.id === id); if (!floor || mapTables().some((table) => table.floor_id === id)) return; data.draftFloors = mapFloors().filter((item) => item.id !== id); if (data.floors.some((item) => item.id === id)) data.deletingFloorIds.push(id); data.floorId = data.draftFloors[0]?.id || ""; draw(); refreshView(); });
    };
    draw(); document.body.append(d); d.showModal(); d.addEventListener("close", () => d.remove());
  }
  function openTableEditor(table) {
    if (!table || table.status === "occupied") return toast("No se puede editar una mesa ocupada.");
    const allTables = mapTables();
    const neighbors = allTables.filter((other) => other.id !== table.id && other.floor_id === table.floor_id && !other.fusion_group_id && other.status === "free" && (((table.grid_row + table.row_span === other.grid_row || other.grid_row + other.row_span === table.grid_row) && table.grid_column < other.grid_column + other.column_span && table.grid_column + table.column_span > other.grid_column) || ((table.grid_column + table.column_span === other.grid_column || other.grid_column + other.column_span === table.grid_column) && table.grid_row < other.grid_row + other.row_span && table.grid_row + table.row_span > other.grid_row)));
    const d = document.createElement("dialog"); d.className = "password-dialog salon-dialog salon-table-dialog";
    d.innerHTML = `<form method="dialog"><div class="panel-title">Mesa ${table.table_number}</div><label class="dialog-label">Número<select name="number">${Array.from({ length: 100 }, (_, index) => index + 1).filter((number) => number === table.table_number || !allTables.some((item) => item.id !== table.id && item.table_number === number)).map((number) => `<option value="${number}" ${number === table.table_number ? "selected" : ""}>Mesa ${number}</option>`).join("")}</select></label><div class="salon-grid-counts salon-table-size-counts"><div><span>Filas</span><button type="button" data-size="rows" data-delta="-1" aria-label="Reducir filas">−</button><strong data-size-value="rows">${table.row_span}</strong><button type="button" data-size="rows" data-delta="1" aria-label="Aumentar filas">+</button></div><div><span>Columnas</span><button type="button" data-size="columns" data-delta="-1" aria-label="Reducir columnas">−</button><strong data-size-value="columns">${table.column_span}</strong><button type="button" data-size="columns" data-delta="1" aria-label="Aumentar columnas">+</button></div></div><input type="hidden" name="rows" value="${table.row_span}"><input type="hidden" name="columns" value="${table.column_span}">${neighbors.length ? `<section class="salon-fusion-preview"><strong>Fusionar mesas</strong><div class="salon-fusion-mini"><span class="salon-fusion-center">${table.table_number}</span>${neighbors.map((item) => { const side = item.grid_row + item.row_span === table.grid_row ? "top" : table.grid_row + table.row_span === item.grid_row ? "bottom" : item.grid_column + item.column_span === table.grid_column ? "left" : "right"; return `<button type="button" class="salon-fusion-neighbor is-${side}" data-neighbor="${item.id}" aria-pressed="false">${item.table_number}</button>`; }).join("")}</div><p class="meta">Selecciona una mesa contigua para unirla.</p></section>` : table.fusion_group_id ? '<button type="button" class="rowaction" data-unfuse>Separar mesas</button>' : ""}<input type="hidden" name="neighbor" value=""><p class="password-error" role="alert"></p><div class="dialog-actions salon-table-actions"><button type="button" class="btn secondary" data-close>Cancelar</button><button type="button" class="btn danger-action" data-delete>Eliminar</button><button type="submit" class="btn primary">Guardar</button></div></form>`;
    document.body.append(d); d.showModal(); const form = d.querySelector("form");
    d.querySelector("[data-close]").onclick = () => d.close();
    d.querySelectorAll("[data-size]").forEach((button) => button.onclick = () => { const field = button.dataset.size, input = form.elements[field], next = Math.max(1, Math.min(10, Number(input.value) + Number(button.dataset.delta))); input.value = String(next); d.querySelector(`[data-size-value="${field}"]`).textContent = String(next); d.querySelectorAll(`[data-size="${field}"]`).forEach((control) => { const delta = Number(control.dataset.delta); control.disabled = delta < 0 ? next <= 1 : next >= 10; }); });
    d.querySelectorAll("[data-neighbor]").forEach((button) => button.onclick = () => { const selected = form.elements.neighbor.value === button.dataset.neighbor; form.elements.neighbor.value = selected ? "" : button.dataset.neighbor; d.querySelectorAll("[data-neighbor]").forEach((item) => { const active = item.dataset.neighbor === form.elements.neighbor.value; item.classList.toggle("is-selected", active); item.setAttribute("aria-pressed", String(active)); }); });
    d.querySelector("[data-delete]").onclick = () => { const group = table.fusion_group_id; if (group) allTables.filter((item) => item.fusion_group_id === group && item.id !== table.id).forEach((item) => { item.fusion_group_id = null; }); data.draftTables = allTables.filter((item) => item.id !== table.id); if (data.tables.some((item) => item.id === table.id)) data.deletingTableIds.push(table.id); data.selectedTableId = ""; d.close(); refreshView(); };
    d.querySelector("[data-unfuse]")?.addEventListener("click", () => { allTables.filter((item) => item.fusion_group_id === table.fusion_group_id).forEach((item) => { item.fusion_group_id = null; }); d.close(); refreshView(); });
    form.onsubmit = (event) => { event.preventDefault(); const values = new FormData(form), number = Number(values.get("number")), rowSpan = Number(values.get("rows")), columnSpan = Number(values.get("columns")), neighborId = values.get("neighbor"), floor = mapFloors().find((item) => item.id === table.floor_id); const error = form.querySelector(".password-error"); error.textContent = ""; if (allTables.some((item) => item.id !== table.id && item.table_number === number)) { error.textContent = "Ese número ya está ocupado."; return; } if (!floor || table.grid_row + rowSpan > floor.grid_rows || table.grid_column + columnSpan > floor.grid_columns) { error.textContent = "La mesa no cabe dentro del piso."; return; } if ((floor.inset_cells || []).some((cell) => Number(cell.row) >= table.grid_row && Number(cell.row) < table.grid_row + rowSpan && Number(cell.column) >= table.grid_column && Number(cell.column) < table.grid_column + columnSpan)) { error.textContent = "La mesa no puede ocupar una celda que oculta el borde."; return; } if (allTables.some((other) => other.id !== table.id && other.floor_id === table.floor_id && table.grid_row < other.grid_row + other.row_span && table.grid_row + rowSpan > other.grid_row && table.grid_column < other.grid_column + other.column_span && table.grid_column + columnSpan > other.grid_column)) { error.textContent = "Ese espacio está ocupado por otra mesa."; return; } if (table.fusion_group_id) allTables.filter((item) => item.fusion_group_id === table.fusion_group_id).forEach((item) => { item.fusion_group_id = null; }); table.table_number = number; table.row_span = rowSpan; table.column_span = columnSpan; if (neighborId) { const neighbor = allTables.find((item) => item.id === neighborId); if (neighbor) { const groupId = crypto.randomUUID(); table.fusion_group_id = groupId; neighbor.fusion_group_id = groupId; } } d.close(); refreshView(); };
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
    const { error } = await supabase.rpc("workspace_enqueue_order_from_order_flow", {
      p_destination: destination, p_source_order_id: order.id, p_source_order_kind: order.kind,
      p_location_id: order.location_id || null, p_table_id: state.orderTableId || null, p_table_label: order.table_label || null,
      p_order_note: String(order.note || "").replace(/[.]{3}[0-9]{8}([^0-9]|$)/g, "$1").replace(/[ \t]{2,}/g, " ").trim(),
      p_items: order.items || [], p_open_order_id: order.source_open_order_id || null,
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
    if (state.page === "crm") crm.bind();
    document.querySelectorAll("[data-delivery-create]").forEach((button) => button.onclick = openDeliveryTaskDialog);
    document.getElementById("delivery-payment-header")?.addEventListener("click", openDeliveryPayments);
    document.querySelectorAll("[data-delivery-pay]").forEach((button) => button.onclick = () => payDeliveryOrder(button.dataset.deliveryPay, () => loadDelivery()));
    document.querySelectorAll("[data-delivery-movement]").forEach((button) => button.onclick = () => registerDeliveryMovement(state.locationId));
    document.getElementById("delivery-location-select")?.addEventListener("change", (event) => { data.deliveryLocationId = event.target.value; refreshView(); });
    document.querySelectorAll("[data-delivery-link]").forEach((button) => button.onclick = () => openDeliveryOrderPicker(button.dataset.deliveryLink));
    document.querySelectorAll("[data-delivery-ready]").forEach((button) => button.onclick = () => markDeliveryReady(button.dataset.deliveryReady));
    document.querySelectorAll("[data-delivery-start]").forEach((button) => button.onclick = () => startDelivery(button.dataset.deliveryStart));
    document.querySelectorAll("[data-delivery-finish]").forEach((button) => button.onclick = () => closeDeliveryTask(button.dataset.deliveryFinish,false));
    document.querySelectorAll("[data-delivery-cancel]").forEach((button) => button.onclick = () => closeDeliveryTask(button.dataset.deliveryCancel,true));
    document.querySelectorAll("[data-delivery-delete]").forEach((button) => button.onclick = () => void deleteUnlinkedDeliveryTask(button.dataset.deliveryDelete));
    document.querySelectorAll("[data-delivery-details]").forEach((button) => button.onclick = () => openDeliveryTaskDetails(button.dataset.deliveryDetails));
    document.querySelectorAll("[data-table]").forEach((el)=>el.onclick=()=>{const table=(data.editingMap?mapTables():data.tables).find((item)=>item.id===el.dataset.table);if(!table)return;if(data.editingMap){if(data.editorTool==="table"){toast("Elige una celda libre para agregar una mesa.");return;}data.selectedTableId=table.id;data.editorTool="select";data.cellMenu=null;data.doorMenu=null;refreshView();return;}const floor=data.floors.find((item)=>item.id===table.floor_id);if(table.status==="occupied"){toast("Mesa ocupada. Revisa el pedido desde Flujo de pedidos.");return;}if(hasActiveOrder?.()){toast("Termina, publica o cancela el pedido actual antes de abrir otra mesa.");return;}state.orderTableId=table.id;state.orderTableLabel=data.floors.length>1?`${floor?.name || "Piso"} · Mesa ${table.table_number}`:`Mesa ${table.table_number}`;navigate("orders");});
    document.getElementById("salon-edit-map")?.addEventListener("click",()=>data.editingMap?requestMapExit():startMapEdit());
    document.getElementById("salon-save-map")?.addEventListener("click",saveMapDraft);
    document.getElementById("salon-location-picker")?.addEventListener("click", openLocationPicker);
    document.querySelectorAll("[data-salon-tool]").forEach((button) => button.onclick = () => { const tool = button.dataset.salonTool; if (tool === "select") { openTableEditor(mapTables().find((table) => table.id === data.selectedTableId)); return; } if (tool === "seats") { openSeatDialog(); return; } if (tool === "grid") { openGridDialog(); return; } if (tool === "floors") { openFloorsDialog(); return; } data.editorTool = tool; data.placingDoor = tool === "door"; data.cellMenu = null; data.doorMenu = null; refreshView(); });
    document.querySelectorAll("[data-add-track]").forEach((button) => button.onclick = () => changeGridCount(button.dataset.addTrack, 1));
    document.querySelectorAll("[data-door-cell]").forEach((button) => button.onclick = (event) => { event.stopPropagation(); if (!data.editingMap) return; const floor = mapFloors().find((item) => item.id === data.floorId); const [row, column, side] = button.dataset.doorCell.split(":").map((value, index) => index < 2 ? Number(value) : value); const segment = { row, column, side }; const span = Number(button.dataset.doorSpan) || 1; if (span > 1) { const horizontal = side === "top" || side === "bottom"; const rect = button.getBoundingClientRect(); const offset = horizontal ? Math.floor((event.clientX - rect.left) / rect.width * span) : Math.floor((event.clientY - rect.top) / rect.height * span); if (horizontal) segment.column += Math.max(0, Math.min(span - 1, offset)); else segment.row += Math.max(0, Math.min(span - 1, offset)); } const doors = floor.doors || []; const existing = doors.findIndex((raw) => doorHasSegment(normalizeDoor(raw, floor), segment)); if (existing < 0 && data.editorTool === "door") { if (tableCoversCell(floor.id, segment.row, segment.column)) return toast("No se puede colocar una puerta sobre una mesa."); doors.push({ ...segment, span: 1 }); floor.doors = doors; data.doorMenu = null; data.cellMenu = null; refreshView(); return; } data.cellMenu = null; data.doorMenu = { floorId: floor.id, segment, directions: doorMergeDirections(floor, segment) }; refreshView(); });
    document.querySelectorAll("[data-door-action]").forEach((button) => button.onclick = () => actOnDoor(button.dataset.doorAction, button.dataset.direction));
    document.querySelectorAll("[data-inset-action]").forEach((button) => button.onclick = () => setInsetCell(button.dataset.insetAction));
    document.querySelectorAll("[data-resize-axis]").forEach((handle) => {
      handle.onpointerdown = (event) => { event.preventDefault(); event.stopPropagation(); const axis = handle.dataset.resizeAxis; const index = Number(handle.dataset.resizeIndex); const floor = mapFloors().find((item) => item.id === data.floorId); const sizes = axis === "row" ? floor?.row_sizes : floor?.column_sizes; if (!sizes) return; data.resizingTrack = { pointerId: event.pointerId, axis, index, start: axis === "row" ? event.clientY : event.clientX, last: axis === "row" ? event.clientY : event.clientX }; handle.setPointerCapture?.(event.pointerId); };
      handle.onpointermove = (event) => { const resize = data.resizingTrack; if (!resize || resize.pointerId !== event.pointerId) return; const current = resize.axis === "row" ? event.clientY : event.clientX; resizeGridTrack(resize.axis, resize.index, current - resize.last); resize.last = current; };
      handle.onpointerup = (event) => { if (data.resizingTrack?.pointerId !== event.pointerId) return; data.resizingTrack = null; refreshView(); };
      handle.onpointercancel = () => { data.resizingTrack = null; refreshView(); };
    });
    document.querySelector(".salon-map-grid.is-editing")?.addEventListener("click", (event) => {
      if (event.target.closest("[data-table], [data-door-cell], [data-resize-axis], [data-add-track], [data-inset-action], [data-door-action]")) return;
      const cellTarget = event.target.closest("[data-map-cell]");
      if (!cellTarget) return;
      const floor = mapFloors().find((item) => item.id === data.floorId);
      if (!floor) return;
      const [row, column] = cellTarget.dataset.mapCell.split(":").map(Number);
      if (data.editorTool === "table") {
        if (!isInsetCell(floor,row,column) && !tableCoversCell(floor.id,row,column)) addDraftTableAt(row,column);
        return;
      }
      const hadContext = Boolean(data.cellMenu || data.doorMenu);
      data.doorMenu = null;
      if (isInsetCell(floor,row,column)) data.cellMenu = canRestoreCell(floor,row,column) ? { floorId:floor.id,row,column,restore:true } : null;
      else if (floorPerimeter(floor).some((item)=>item.row===row&&item.column===column) && canInsetCell(floor,row,column)) data.cellMenu={floorId:floor.id,row,column,restore:false};
      else data.cellMenu=null;
      if (data.cellMenu || hadContext) refreshView();
    });
    document.querySelectorAll(".salon-map-stage").forEach((stage) => stage.onclick = (event) => { if (!event.target.closest(".salon-map-context, [data-map-cell], [data-door-cell], [data-table]")) { if (data.cellMenu || data.doorMenu) { data.cellMenu = null; data.doorMenu = null; refreshView(); } } });
    if (!data.handleContextEscape) { data.handleContextEscape = (event) => { if (event.key !== "Escape" || document.querySelector("dialog[open]")) return; const hadEditorState = data.editingMap && (data.editorTool !== "none" || data.placingDoor || data.selectedTableId || data.cellMenu || data.doorMenu); if (!hadEditorState) return; data.editorTool = "none"; data.placingDoor = false; data.selectedTableId = ""; data.cellMenu = null; data.doorMenu = null; refreshView(); }; document.addEventListener("keydown", data.handleContextEscape); }
    if (!data.handleContextClick) { data.handleContextClick = (event) => { if ((data.cellMenu || data.doorMenu) && !event.target.closest(".salon-map-context, .salon-map-grid")) { data.cellMenu = null; data.doorMenu = null; refreshView(); } }; document.addEventListener("click", data.handleContextClick); }
    observeGridLayout();
    document.querySelectorAll("[data-table]").forEach((el) => {
      const table = mapTables().find((item) => item.id === el.dataset.table);
      if (!table || !data.editingMap) return;
      el.onpointerdown = (event) => { if (table.status === "occupied") return; event.preventDefault(); el.setPointerCapture?.(event.pointerId); data.press = { id: table.id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, dragged: false }; };
      el.onpointermove = (event) => { const press = data.press; if (!press || press.id !== table.id || press.pointerId !== event.pointerId) return; const dx = event.clientX - press.x, dy = event.clientY - press.y; if (!press.dragged && Math.abs(dx) + Math.abs(dy) < 5) return; press.dragged = true; data.dragging = table.id; el.classList.add("is-dragging"); el.style.setProperty("--drag-x", `${dx}px`); el.style.setProperty("--drag-y", `${dy}px`); };
      el.onpointerup = (event) => { const press = data.press; if (!press || press.id !== table.id || press.pointerId !== event.pointerId) return; data.press = null; if (!press.dragged) { data.selectedTableId = table.id; data.editorTool = "select"; refreshView(); return; } const floor = mapFloors().find((item) => item.id === table.floor_id); const grid = el.closest(".salon-map-grid"); const cell = floor && grid ? tableDropCell(event, grid, floor, table) : null; el.style.removeProperty("--drag-x"); el.style.removeProperty("--drag-y"); data.dragging = null; if (!cell) return refreshView(); const collision = mapTables().some((other) => other.id !== table.id && other.floor_id === table.floor_id && cell.row < other.grid_row + other.row_span && cell.row + table.row_span > other.grid_row && cell.column < other.grid_column + other.column_span && cell.column + table.column_span > other.grid_column); const insetCollision = (floor?.inset_cells || []).some((inset) => Number(inset.row) >= cell.row && Number(inset.row) < cell.row + table.row_span && Number(inset.column) >= cell.column && Number(inset.column) < cell.column + table.column_span); if (collision || insetCollision) { toast("Ese espacio está ocupado por otra mesa."); refreshView(); return; } table.grid_row = cell.row; table.grid_column = cell.column; data.selectedTableId = table.id; refreshView(); };
      el.onpointercancel = () => { if (data.press?.id === table.id) data.press = null; data.dragging = null; el.style.removeProperty("--drag-x"); el.style.removeProperty("--drag-y"); refreshView(); };
    });
    document.querySelectorAll("[data-kitchen-action]").forEach((b)=>b.onclick=()=>setKitchenProgress(b.dataset.entry,b.dataset.kitchenAction,b.hasAttribute("data-item")?Number(b.dataset.item):null,null));
    document.querySelectorAll("[data-kitchen-unit]").forEach((b)=>b.onclick=()=>setKitchenProgress(b.dataset.kitchenUnit,"unit_ready",Number(b.dataset.item),Number(b.dataset.unit)));
    document.querySelectorAll("[data-kitchen-stock]").forEach((b)=>b.onclick=()=>setKitchenProgress(b.dataset.kitchenStock,"unit_out_of_stock",Number(b.dataset.item),Number(b.dataset.unit)));
    document.querySelectorAll("[data-product-stock]").forEach((b)=>b.onclick=async()=>{const {error}=await supabase.rpc("set_catalog_stock_availability",{p_entity:"product",p_entity_id:b.dataset.productStock,p_is_available:false});if(error)toast(error.message||"No se pudo marcar fuera de stock.");else{toast("Producto marcado fuera de stock.");await refreshCatalog?.();}});
    document.querySelectorAll("[data-salon-delivered]").forEach((b)=>b.onclick=async()=>{const entry=data.service.find((item)=>item.id===b.dataset.salonDelivered);const {error}=await supabase.rpc("salon_mark_delivered",{p_entry_id:b.dataset.salonDelivered});if(error)toast(error.message);else{if(entry&&has("printing_systems"))await printTicket?.({type:"salon_order_delivered",data:{queue_entry_id:entry.id,source_order_id:entry.source_order_id,source_order_kind:entry.source_order_kind,location_id:entry.location_id,table_label:entry.table_label,note:entry.order_note,items:entry.items}});toast("Pedido marcado como entregado.");await loadSalon();}});
  }
  return { enter, cleanup, render: renderWorkspace, bind, headerButton, deliveryHeaderButton, crmHeaderButton: crm.headerButton, headerLabel, enqueueOrder, cancelOrder, linkOpenOrder, getOpenOrderTable, clearOpenOrderTable, hasOpenOrderQueue, has, state: data };
}

