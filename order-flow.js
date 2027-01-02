// Crea y devuelve la lógica del flujo de pedidos y del catálogo.
export default function createOrderFlow({
  supabase,
  state,
  render,
  toast,
  money,
  esc,
  workspaces,
  ensureCashOpen,
}) {
  const data = {
    loading: false,
    loaded: false,
    error: "",
    products: [],
    categories: [],
    tags: [],
    variants: [],
    addons: [],
    productCategories: [],
    productTags: [],
    productAddons: [],
    variantLocations: [],
    promotions: [],
    promotionDefinitions: [],
    promotionCodes: [],
    promotionLimit: 1,
    eligiblePromotions: [],
    promotionCouponCode: "",
    paymentMethods: [],
    paymentMethodLocations: {},
    locations: [],
    allLocations: [],
    orderLocationId: "",
    orderLocationExplicit: false,
    runningShiftLocationIds: null,
    runningShiftRefreshAt: 0,
    runningShiftRefreshPromise: null,
    openFilterLocationId: "",
    openOrders: [],
    paidToday: 0,
    activeDraft: null,
    activeOpen: null,
    categoryId: "",
    groupId: "",
    categoryAfterGroupId: "",
    tagIds: [],
    query: "",
    groups: [],
    selectedMenuProduct: "",
    specialDialogBusy: false,
    saveBusy: false,
    saveQueued: false,
    pollTimer: null,
    catalogRefreshTimer: null,
    catalogRefreshBusy: false,
    pollBusy: false,
    catalogTab: "products",
    promotionSubtab: "promotions",
    productQuery: "",
    categoryQuery: "",
    tagQuery: "",
    addonQuery: "",
  };
  const tenthSolValidationMessage =
    "Las finanzas se manejan con saltos de almenos 10 céntimos, ingrese un monto válido.";
  const stripCustomerDniMarker = (value) => String(value ?? "")
    .replace(/[.]{3}[0-9]{8}([^0-9]|$)/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  const isTenthSol = (value) => {
    const text = String(value ?? "").trim().replace(",", ".");
    if (!/^\d+(?:\.\d*)?$/.test(text)) return false;
    const decimals = text.split(".")[1] || "";
    return decimals.length <= 1 || /^0+$/.test(decimals.slice(1));
  };
  async function requireOpenCash(locationId = currentLocationId()) {
    if (typeof ensureCashOpen === "function") return ensureCashOpen(locationId);
    if (!state.cashSession?.is_open) throw new Error("cash_session_closed");
    return state.cashSession;
  }
  const cashClosedMessage = () => {
    if ((state.roleKeys || []).includes("cashier"))
      return "La caja está cerrada. Abre la caja para publicar el pedido o registrar el pago.";
    return "La caja está cerrada. No puedes publicar el pedido ni registrar el pago hasta que la caja esté abierta. Si el problema persiste, comunícate con tu cajero.";
  };
  function explainOrderOperationError(error) {
    const message = String(error?.message || error || "");
    if (message.includes("customer_document_note_ambiguous")) return "La nota contiene más de un DNI. Deja un solo marcador ... seguido por ocho dígitos.";
    if (message.includes("delivery_customer_document_conflict")) return "El DNI indicado en la nota de Delivery no coincide con el de la nota del pedido. Corrige uno antes de cobrar.";
    if (message.includes("delivery_customer_document_note_invalid")) return "La nota del pedido contiene un marcador de DNI no válido. Corrígelo o quítalo antes de cobrar.";
    if (message.includes("cash_session_closed")) return cashClosedMessage();
    if (message.includes("cash_income_reserved_for_delivery")) return "Este ingreso está reservado para Cobro Delivery. El repartidor debe usarlo o devolverlo a Caja principal.";
    if (message.includes("cash_transaction_unavailable")) return "Uno de los ingresos seleccionados ya fue usado, compartido o cambió de turno. Actualiza y vuelve a elegirlo.";
    if (message.includes("delivery_payment_task_unavailable")) return "La tarea ya cambió de estado. Actualiza Servicio de Delivery antes de cobrar.";
    if (message.includes("order_location_no_running_shift")) return "No hay un turno corriendo en esa sede. Elige una sede con un turno activo.";
    if (message.includes("cash_manual_method_unavailable_at_location")) return "Ese método de pago no está habilitado para esta sede. Actualiza la configuración e inténtalo otra vez.";
    if (message.includes("salon_tables_required")) return "Configura al menos una mesa en Salón antes de tomar pedidos.";
    if (message.includes("catalog_promotion_not_current")) return "La promoción cambió o dejó de estar disponible. Actualiza el pedido y revisa las promociones disponibles.";
    if (message.includes("catalog_promotions_disabled")) return "Las promociones están desactivadas en la configuración del restaurante.";
    if (message.includes("catalog_addons_disabled")) return "Los agregados están desactivados en la configuración del restaurante.";
    if (message.includes("catalog_addons_in_use_by_open_order")) return "No se pueden desactivar los agregados mientras un pedido abierto los esté usando. Paga o cancela ese pedido y vuelve a intentarlo.";
    if (message.includes("catalog_promotions_in_use_by_open_order")) return "No se pueden desactivar las promociones mientras un pedido abierto use una. Paga o cancela ese pedido y vuelve a intentarlo.";
    if (message.includes("catalog_addon_in_use_by_open_order")) return "No se puede eliminar este agregado porque un pedido abierto lo está usando. Paga o cancela ese pedido y vuelve a intentarlo.";
    if (message.includes("open_order_addon_unavailable_for_product")) return "Uno de los agregados del pedido ya no está asignado a ese producto. Actualiza el pedido.";
    if (message.includes("catalog_promotion_is_base_for_another_promotion")) return "No se puede eliminar esta promoción porque otra promoción usa su variante como precio base.";
    if (message.includes("catalog_promotion_variant_unavailable")) return "La variante elegida ya no está disponible para crear una promoción.";
    if (message.includes("catalog_promotion_variant_has_no_locations")) return "La variante seleccionada no tiene sedes disponibles.";
    if (message.includes("catalog_promotion_dates_invalid")) return "La fecha de fin debe ser posterior al inicio.";
    if (message.includes("catalog_promotion_location_condition_requires_multiple_locations")) return "La condición de sede específica solo se puede usar cuando el restaurante tiene más de una sede activa.";
    if (message.includes("catalog_promotion_location_duplicate")) return "Cada sede solo puede aparecer una vez en las condiciones de la promoción.";
    if (message.includes("catalog_promotion_location_unavailable")) return "Una sede elegida ya no está activa o no pertenece a este restaurante. Revisa las condiciones y vuelve a guardar.";
    if (message.includes("catalog_promotion_in_use_by_open_order")) return "No se puede editar ni eliminar esta promoción mientras un pedido abierto la tenga aplicada. Paga o cancela ese pedido primero.";
    if (message.includes("catalog_promotions_limit_reached")) return "El pedido ya alcanzó el máximo de promociones permitidas.";
    if (message.includes("catalog_promotion_claim_limit_reached")) return "Esta promoción ya alcanzó su máximo de usos en el pedido.";
    if (message.includes("catalog_promotion_invalidated")) return "La promoción depende de un código, producto o agregado que ya no está disponible.";
    if (message.includes("catalog_promotion_claim_invalid")) return "La promoción cambió o ya no se cumple en este pedido. Actualiza el pedido e inténtalo de nuevo.";
    if (message.includes("catalog_promotion_get_bundle_incomplete")) return "No se guardó la promoción: faltan productos o agregados de la tupla que debía recibir el cliente.";
    if (message.includes("catalog_promotion_target_product_required")) return "Agrega al pedido el producto configurado para completar esta promoción.";
    if (message.includes("catalog_promotion_get_item_invalid")) return "El producto, variante o agregado agregado no coincide con la configuración de la promoción.";
    if (message.includes("order_item_quantity_limit_exceeded")) return "Cada producto admite como máximo 15 unidades.";
    if (message.includes("order_total_quantity_limit_exceeded")) return "El pedido admite como máximo 35 unidades de productos.";
    if (message.includes("catalog_promotion_admin_authorization_required")) return "Vuelve a autorizar la promoción arbitraria con la contraseña de un administrador.";
    if (message.includes("catalog_promotion_admin_reauthentication_required")) return "La autorización venció. Confirma otra vez la contraseña del administrador.";
    if (message.includes("catalog_promotion_order_not_open")) return "El pedido dejó de estar abierto. Recárgalo antes de aplicar la promoción.";
    if (message.includes("catalog_promotion_rule_invalid")) return "Revisa las condiciones y la consecuencia de la promoción.";
    if (message.includes("catalog_promotion_code_taken")) return "Ese código ya está registrado en este restaurante.";
    if (message.includes("catalog_promotion_code_expired")) return "El período del código ya venció; crea uno nuevo.";
    if (message.includes("catalog_promotion_code_not_current")) return "El código aún no entra en circulación. Podrás activarlo cuando comience su vigencia.";
    if (message.includes("catalog_promotion_code_dates_invalid")) return "El código debe empezar al menos en cinco minutos y vencer como mínimo veinte minutos después del inicio.";
    if (message.includes("catalog_promotion_code_invalid")) return "El código debe tener de 3 a 16 letras o números, sin espacios ni símbolos.";
    if (message.includes("cash_payment_total_mismatch")) return "Los pagos seleccionados deben cubrir exactamente el total después de promociones.";
    if (message.includes("cash_permission_denied")) return "Tu rol no tiene permiso para operar la caja.";
    return message || "No se pudo completar la operación.";
  }
  const paymentMethodLabels = {
    cash: "Efectivo",
    yape: "Yape",
    plin: "Plin",
  };
  const availableManualPaymentMethods = (locationId = currentLocationId()) => {
    const configured = data.paymentMethods.filter(
      (row) => row.enabled && row.manual_enabled && ["cash", "yape", "plin"].includes(row.method_key)
        && (row.method_key === "cash" || (data.paymentMethodLocations[row.method_key] || []).includes(locationId)),
    );
    if (!configured.some((row) => row.method_key === "cash"))
      configured.unshift({ method_key: "cash", enabled: true, manual_enabled: true });
    return configured.map((row) => ({
      key: row.method_key,
      label: paymentMethodLabels[row.method_key] || state.restaurantSettings?.payment_configuration?.bank_accounts?.[row.method_key]?.name || (row.method_key === "bank_account_1" ? "Cuenta bancaria 1" : row.method_key === "bank_account_2" ? "Cuenta bancaria 2" : row.method_key === "bank_account_3" ? "Cuenta bancaria 3" : row.method_key),
      color: /^#[0-9a-f]{6}$/i.test(String(state.restaurantSettings?.payment_configuration?.colors?.[row.method_key] || "")) ? state.restaurantSettings.payment_configuration.colors[row.method_key] : null,
    }));
  };
  const paymentOptionStyle = (option) => option.color ? `style="--payment-method-color:${option.color}"` : "";
  async function refreshPaymentMethods() {
    const [{ data: rows, error }, { data: locationRows, error: locationError }] = await Promise.all([supabase
      .from("restaurant_payment_methods")
      .select("method_key,enabled,manual_enabled")
      .eq("restaurant_id", state.restaurantId), supabase
      .from("restaurant_payment_method_locations")
      .select("method_key,location_id")
      .eq("restaurant_id", state.restaurantId)]);
    if (error || locationError) throw error || locationError;
    data.paymentMethods = rows || [];
    data.paymentMethodLocations = Object.fromEntries([...new Set((locationRows || []).map((row) => row.method_key))].map((key) => [key, locationRows.filter((row) => row.method_key === key).map((row) => row.location_id)]));
  }

  // Indica si el usuario actual tiene permisos de administrador.
  const isAdmin = () => state.role === "Administrador";
  // Catálogo solo es accesible a Admin, Cocinero y Empleado con ese módulo habilitado.
  const canManageCatalogClassification = () => isAdmin()
    || (state.roleKeys || []).some((key) => key === "cook" || key === "employee");
  // Busca un elemento por su identificador.
  const byId = (list, id) => list.find((item) => item.id === id);
  // Obtiene las categorías asociadas a un producto.
  const productCats = (id) =>
    data.productCategories
      .filter((x) => x.product_id === id)
      .map((x) => x.category_id);
  // Obtiene las etiquetas asociadas a un producto.
  const productTags = (id) =>
    data.productTags.filter((x) => x.product_id === id).map((x) => x.tag_id);
  // Obtiene los identificadores de agregados de un producto.
  const productAddonIds = (id) =>
    data.productAddons
      .filter((x) => x.product_id === id)
      .map((x) => x.addon_id);
  // Obtiene las variantes configuradas para la sede, incluso si están fuera de stock.
  const variantsAtLocation = (product) =>
    data.variants
      .filter((v) => v.product_id === product.id)
      // Legacy discounted variants remain readable in history and existing
      // open orders, but the new promotion engine is the only path for new sales.
      .filter((v) => !data.promotions.some((promo) => promo.promotional_variant_id === v.id))
      .filter(
        (v) =>
          product.product_kind !== "standard" ||
          data.variantLocations.some(
            (x) =>
              x.variant_id === v.id &&
              x.location_id === currentLocationId() &&
              (x.is_available || !v.is_active),
          ),
      );
  // Obtiene todas las variantes de un producto para editarlo.
  const variantsForEditor = (productId) =>
    data.variants.filter((v) => v.product_id === productId && !data.promotions.some((x) => x.promotional_variant_id === v.id));
  // Lee una función opcional del catálogo desde los ajustes persistidos del restaurante.
  const catalogFeatureEnabled = (key) =>
    state.restaurantSettings?.[key] === true;
  const activePromotionsForOrder = () =>
    activeOrder() && catalogFeatureEnabled("catalog_promotions_enabled")
      ? data.eligiblePromotions
      : [];
  const canOpenPromotionPicker = () => Boolean(activeOrder())
    && catalogFeatureEnabled("catalog_promotions_enabled")
    && (data.eligiblePromotions.length > 0 || Boolean(activeOrder()?.items?.length) && data.promotionDefinitions.some((promotion) => promotion.enabled
      && (promotion.rule?.conditions || []).some((condition) => condition.type === "coupon")
      && !promotionInvalidReason(promotion)));

  function isPromotionLine(item) {
    return Boolean(item?.promotion_id && item?.promotion_part);
  }

  function isPromotionDiscount(item) {
    return isPromotionLine(item) && item.promotion_part === "discount";
  }

  function orderItemKind(item) {
    return item?.product_kind || item?.line_kind || byId(data.products, item?.product_id)?.product_kind || "standard";
  }

  function clearAppliedPromotions(order = activeOrder()) {
    if (!order?.items?.some(isPromotionLine)) return false;
    order.items = order.items.filter((item) => !isPromotionLine(item));
    toast("El pedido cambió. Vuelve a revisar y aplicar las promociones que correspondan.");
    return true;
  }

  function couponCodeForPromotion(promotion) {
    const condition = (promotion?.rule?.conditions || []).find((entry) => entry.type === "coupon");
    if (!condition) return null;
    const code = data.promotionCodes.find((entry) => entry.id === condition.code_id);
    return String(data.promotionCouponCode || code?.code || "").trim().toUpperCase() || null;
  }

  async function refreshEligiblePromotions(shouldRender = true) {
    const order = activeOrder();
    if (!order || !catalogFeatureEnabled("catalog_promotions_enabled") || !data.loaded) {
      data.eligiblePromotions = [];
      if (shouldRender && state.page === "orders") render();
      return [];
    }
    const { data: rows, error } = await supabase.rpc("catalog_evaluate_promotions", {
      p_location: order.location_id || currentLocationId(),
      p_items: toRpcItems(order.items || []),
      p_coupon_code: data.promotionCouponCode || null,
    });
    if (error) {
      data.eligiblePromotions = [];
      data.error = explainOrderOperationError(error);
    } else {
      const claims = (order.items || []).filter((item) => item.promotion_part === "discount" || item.promotion_part === "pending_product");
      const globalLimit = Number(data.promotionLimit || 6);
      data.eligiblePromotions = (Array.isArray(rows) ? rows : []).filter((promotion) => {
        const used = claims.filter((item) => item.promotion_id === promotion.id).length;
        const definition = byId(data.promotionDefinitions, promotion.id);
        const primary = definition?.rule?.primary;
        // A qualifying BCGC purchase is consumed once. Repeated claims are
        // reserved for the manually added target product consequence, whose
        // per-promotion limit controls how many target units can be discounted.
        const oneQualifyingClaim = primary?.type !== "bcgc" || primary?.get?.type === "discount_each" || used === 0;
        return oneQualifyingClaim && used < Number(promotion.max_claims || 1) && (globalLimit >= 6 || claims.length < globalLimit);
      });
    }
    if (shouldRender && state.page === "orders" && activeOrder() === order) render();
    return data.eligiblePromotions;
  }
  // Aplica los controles del catálogo cada vez que se dibujan sus pantallas.
  function syncCatalogFeatureState() {
    if (catalogFeatureEnabled("catalog_category_groups_enabled")) {
      data.groups = detectCategoryGroups();
    } else {
      data.groups = [];
      data.groupId = "";
      data.categoryAfterGroupId = "";
    }
    if (!catalogFeatureEnabled("catalog_addons_enabled") && data.catalogTab === "addons")
      data.catalogTab = "products";
    if (!catalogFeatureEnabled("catalog_promotions_enabled") && data.catalogTab === "promotions")
      data.catalogTab = "products";
  }
  // Obtiene todos los agregados del producto; fuera de stock siguen visibles.
  const addonsFor = (productId) =>
    catalogFeatureEnabled("catalog_addons_enabled")
      ? productAddonIds(productId)
      .map((id) => byId(data.addons, id))
      .filter(Boolean)
      : [];
  // Obtiene la sede seleccionada para el pedido.
  const currentLocationId = () =>
    data.orderLocationId || state.locationId || data.locations[0]?.id || "";
  async function refreshRunningShiftLocations(force = false) {
    if (!isAdmin()) return [state.locationId].filter(Boolean);
    if (data.runningShiftRefreshPromise) return data.runningShiftRefreshPromise;
    if (!force && data.runningShiftLocationIds && Date.now() - data.runningShiftRefreshAt < 5000)
      return data.runningShiftLocationIds;
    data.runningShiftRefreshPromise = (async () => {
      const { data: rows, error } = await supabase.rpc("get_order_running_locations");
      if (error) throw error;
      const knownLocations = new Set(data.locations.map((location) => location.id));
      data.runningShiftLocationIds = [...new Set((rows || []).map((row) => typeof row === "string" ? row : row.location_id))]
        .filter((locationId) => knownLocations.has(locationId));
      data.runningShiftRefreshAt = Date.now();
      return data.runningShiftLocationIds;
    })();
    try {
      return await data.runningShiftRefreshPromise;
    } finally {
      data.runningShiftRefreshPromise = null;
    }
  }
  function randomRunningLocation(locationIds) {
    if (locationIds.length <= 1) return locationIds[0] || "";
    return locationIds[Math.floor(Math.random() * locationIds.length)];
  }
  async function prepareAdminOrderLocation({ creatingDraft = false } = {}) {
    if (!isAdmin()) return true;
    let running;
    try {
      running = await refreshRunningShiftLocations(true);
    } catch (error) {
      toast("No se pudieron comprobar los turnos activos. Actualiza la página e inténtalo de nuevo.");
      return false;
    }
    if (!running.length) {
      toast("No hay ninguna sede con un turno corriendo. Debe haber al menos un turno activo para usar el flujo de pedidos.");
      return false;
    }
    const order = activeOrder();
    const selected = order?.location_id || (data.orderLocationExplicit ? currentLocationId() : "");
    if (selected && running.includes(selected)) return true;
    if (order?.items?.length && !creatingDraft) {
      toast("La sede de este pedido ya no tiene un turno corriendo. No puedes continuar modificándolo desde otra sede.");
      return false;
    }
    const nextLocationId = randomRunningLocation(running);
    if (!nextLocationId) return false;
    data.orderLocationId = nextLocationId;
    data.orderLocationExplicit = false;
    if (data.activeDraft) data.activeDraft.location_id = nextLocationId;
    return true;
  }
  // Obtiene el nombre de la sede seleccionada.
  const currentLocationName = () =>
    byId(data.locations, currentLocationId())?.name || state.site || "Sede";
  // Devuelve el pedido abierto o borrador activo.
  const activeOrder = () => data.activeOpen || data.activeDraft;
  // Indica si hay un pedido abierto activo.
  const isOpenOrder = () => Boolean(data.activeOpen);

  // Normaliza un texto para facilitar las búsquedas y comparaciones.
  function normalizeText(value) {
    return String(value || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  // Genera una clave corta a partir de un texto.
  function hash(value) {
    let h = 2166136261;
    for (let i = 0; i < value.length; i++)
      h = Math.imul(h ^ value.charCodeAt(i), 16777619);
    return (h >>> 0).toString(36);
  }

  // Detecta grupos de categorías relacionados y reutiliza su caché.
  function detectCategoryGroups() {
    const memberships = data.categories.map((category) => ({
      id: category.id,
      products: new Set(
        data.productCategories
          .filter((x) => x.category_id === category.id)
          .map((x) => x.product_id),
      ),
    }));
    const signature = memberships
      .map((x) => `${x.id}:${[...x.products].sort().join(",")}`)
      .sort()
      .join("|");
    const cacheKey = `kffeto.category-groups.v1.${hash(signature)}`;
    try {
      const cached = JSON.parse(localStorage.getItem(cacheKey) || "null");
      if (Array.isArray(cached))
        return cached.filter((id) => data.categories.some((x) => x.id === id));
    } catch {
      /* Recompute if local storage is unavailable or malformed. */
    }
    const found = [];
    for (const candidate of memberships) {
      if (candidate.products.size < 2) continue;
      const others = memberships.filter(
        (x) => x.id !== candidate.id && x.products.size > 0,
      );
      let match = false;
      const visit = (index, union, selectedCount) => {
        if (match || union.size > candidate.products.size) return;
        if (index === others.length) {
          if (
            selectedCount >= 2 &&
            union.size === candidate.products.size &&
            [...union].every((id) => candidate.products.has(id))
          )
            match = true;
          return;
        }
        visit(index + 1, union, selectedCount);
        const next = new Set(union);
        for (const id of others[index].products) next.add(id);
        visit(index + 1, next, selectedCount + 1);
      };
      visit(0, new Set(), 0);
      if (match) found.push(candidate.id);
    }
    try {
      localStorage.setItem(cacheKey, JSON.stringify(found));
    } catch {
      /* The menu still works without a cache. */
    }
    return found;
  }

  // Calcula la prioridad de coincidencia entre una etiqueta y una búsqueda.
  function matchRank(label, query) {
    const text = normalizeText(label),
      needle = normalizeText(query);
    if (!needle) return 0;
    if (text.startsWith(needle)) return 1;
    if (text.includes(needle)) return 2;
    return 99;
  }

  // Filtra y ordena una lista según la coincidencia con una búsqueda.
  function ranked(list, query, label = (x) => x.name) {
    return list
      .map((item) => ({ item, rank: matchRank(label(item), query) }))
      .filter((x) => x.rank < 99)
      .sort(
        (a, b) =>
          a.rank - b.rank ||
          label(a.item).localeCompare(label(b.item), "es", {
            sensitivity: "base",
          }),
      )
      .map((x) => x.item);
  }

  // Carga desde Supabase los datos necesarios para el catálogo.
  function catalogDependencySnapshot() {
    return JSON.stringify([
      data.locations, data.products, data.categories, data.tags, data.variants,
      data.addons, data.productCategories, data.productTags, data.productAddons,
      data.variantLocations, data.promotions, data.promotionDefinitions,
      data.promotionCodes, data.groups, data.promotionLimit,
      state.restaurantSettings?.catalog_addons_enabled,
      state.restaurantSettings?.catalog_category_groups_enabled,
      state.restaurantSettings?.catalog_promotions_enabled,
      data.allLocations,
    ]);
  }

  async function loadCatalog({ silent = false } = {}) {
    if (!supabase) return;
    const wasLoaded = data.loaded;
    const previousSnapshot = silent && wasLoaded ? catalogDependencySnapshot() : "";
    if (!silent) {
      data.loading = true;
      data.error = "";
      render();
    }
    const results = await Promise.all([
      // Platform operators can read across restaurants through RLS; keep the location picker tenant-scoped.
      supabase.from("locations").select("id,name").eq("restaurant_id", state.restaurantId).eq("is_active", true).order("name"),
      supabase
        .from("products")
        .select("id,name,description,category_id,product_kind,is_active")
        .order("name"),
      supabase.from("categories").select("id,name,sort_order").order("name"),
      supabase.from("tags").select("id,name").order("name"),
      supabase
        .from("variants")
        .select("id,product_id,name,price,is_active")
        .order("name"),
      supabase.from("addons").select("id,name,price,is_active").order("name"),
      supabase
        .from("product_categories")
        .select("product_id,category_id")
        .order("category_id"),
      supabase.from("product_tags").select("product_id,tag_id").order("tag_id"),
      supabase
        .from("product_addons")
        .select("product_id,addon_id")
        .order("addon_id"),
      supabase
        .from("variant_locations")
        .select("variant_id,location_id,is_available"),
      supabase.from("catalog_promotions")
        .select("id,name,base_variant_id,promotional_variant_id,starts_at,ends_at,enabled,created_at")
        .order("created_at", { ascending: false }),
      supabase.from("catalog_promotion_definitions")
        .select("id,restaurant_id,name,note,rule,detail_snapshot,max_claims_per_order,enabled,created_at,updated_at")
        .eq("restaurant_id", state.restaurantId)
        .order("created_at", { ascending: false }),
      supabase.rpc("catalog_list_promotion_codes"),
      supabase.from("restaurants")
        .select("catalog_promotions_per_order,catalog_addons_enabled,catalog_category_groups_enabled,catalog_promotions_enabled")
        .eq("id", state.restaurantId)
        .maybeSingle(),
      supabase
        .from("restaurant_payment_methods")
        .select("method_key,enabled,manual_enabled")
        .eq("restaurant_id", state.restaurantId),
      supabase.from("locations").select("id,name,is_active").eq("restaurant_id", state.restaurantId).order("name"),
    ]);
    const failed = results.find((x) => x.error);
    if (!silent) data.loading = false;
    if (failed) {
      if (silent && wasLoaded) return;
      data.error = failed.error?.message || "No se pudo cargar el catálogo.";
      data.loaded = false;
      render();
      return;
    }
    [
      data.locations,
      data.products,
      data.categories,
      data.tags,
      data.variants,
      data.addons,
      data.productCategories,
      data.productTags,
      data.productAddons,
      data.variantLocations,
      data.promotions,
      data.promotionDefinitions,
      data.promotionCodes,
      data.promotionLimit,
      data.paymentMethods,
    ] = [
      ...results.slice(0, 11).map((x) => x.data || []),
      results[11]?.data || [],
      Array.isArray(results[12]?.data) ? results[12].data : [],
      Number(results[13]?.data?.catalog_promotions_per_order || 1),
      results[14]?.data || [],
    ];
    data.allLocations = results[15]?.data || [];
    if (results[13]?.data) {
      state.restaurantSettings = {
        ...(state.restaurantSettings || {}),
        catalog_addons_enabled: results[13].data.catalog_addons_enabled === true,
        catalog_category_groups_enabled: results[13].data.catalog_category_groups_enabled === true,
        catalog_promotions_enabled: results[13].data.catalog_promotions_enabled === true,
      };
    }
    // Preserve compatibility with products created before the many-to-many category relation.
    for (const product of data.products)
      if (
        product.category_id &&
        !data.productCategories.some(
          (x) =>
            x.product_id === product.id &&
            x.category_id === product.category_id,
        )
      ) {
        data.productCategories.push({
          product_id: product.id,
          category_id: product.category_id,
        });
      }
    if (!data.orderLocationId)
      data.orderLocationId = isAdmin()
        ? data.locations.find((x) => x.name === state.site)?.id ||
          data.locations[0]?.id ||
          ""
        : state.locationId ||
          data.locations.find((x) => x.name === state.site)?.id ||
          "";
    data.groups = catalogFeatureEnabled("catalog_category_groups_enabled")
      ? detectCategoryGroups()
      : [];
    if (!catalogFeatureEnabled("catalog_category_groups_enabled")) {
      data.groupId = "";
      data.categoryAfterGroupId = "";
    }
    data.loaded = true;
    await refreshOpenOrders(false);
    if (isAdmin()) {
      try { await refreshRunningShiftLocations(true); }
      catch { data.runningShiftLocationIds = []; }
    }
    const changed = !silent || !wasLoaded || previousSnapshot !== catalogDependencySnapshot();
    if (changed && (state.page === "orders" || state.page === "catalog")) {
      if (activeOrder()) await refreshEligiblePromotions(false);
      render();
    }
  }

  // Actualiza la lista de pedidos abiertos y el total pagado del día.
  async function refreshOpenOrders(shouldRender = true, preserveMenuSearchFocus = false) {
    if (!supabase || !data.loaded) return;
    const filterId = isAdmin()
      ? data.openFilterLocationId || null
      : state.locationId || null;
    try {
      const [ordersResult, countResult] = await Promise.all([
        supabase.rpc("list_open_orders", { p_location_id: filterId }),
        supabase.rpc("get_open_order_paid_today_count", {
          p_location_id: filterId,
        }),
      ]);
      if (ordersResult.error || countResult.error) {
        const rpcError = ordersResult.error || countResult.error;
        if (["Order permission required", "Location forbidden"].includes(rpcError.message))
          stopPolling();
        data.error =
          rpcError.message ||
          "No se pudieron cargar los pedidos abiertos.";
        if (shouldRender) renderWithMenuSearchFocus(preserveMenuSearchFocus);
        return;
      }
      data.error = "";
      data.openOrders = ordersResult.data || [];
      data.paidToday = Number(countResult.data || 0);
      if (data.activeOpen) await refreshActiveOpenOrder(false);
      if (shouldRender) renderWithMenuSearchFocus(preserveMenuSearchFocus);
    } catch (error) {
      data.error = error.message || "No hay conexión para actualizar los pedidos abiertos.";
      if (shouldRender) renderWithMenuSearchFocus(preserveMenuSearchFocus);
    }
  }

  // El sondeo reemplaza el DOM al renderizar; conserva el foco si se estaba escribiendo aquí.
  function renderWithMenuSearchFocus(preserveFocus) {
    const active = preserveFocus && document.activeElement?.id === "menu-search"
      ? document.activeElement
      : null;
    const selectionStart = active?.selectionStart;
    const selectionEnd = active?.selectionEnd;
    const selectionDirection = active?.selectionDirection;
    render();
    if (!active) return;
    const replacement = document.getElementById("menu-search");
    if (!replacement) return;
    replacement.focus({ preventScroll: true });
    if (selectionStart != null && selectionEnd != null) {
      replacement.setSelectionRange(selectionStart, selectionEnd, selectionDirection || "none");
    }
  }

  // Sincroniza el pedido abierto activo con la base de datos.
  async function refreshActiveOpenOrder(shouldRender = true) {
    if (!data.activeOpen || !supabase) return;
    const { data: latest, error } = await supabase
      .from("open_orders")
      .select(
        "id,location_id,note,items,status,revision,operator_name_snapshot",
      )
      .eq("id", data.activeOpen.id)
      .maybeSingle();
    if (error) {
      if (shouldRender) toast("No se pudo actualizar el pedido compartido.");
      return;
    }
    if (!latest || latest.status !== "open") {
      const wasPaid = latest?.status === "paid";
      data.activeOpen = null;
      data.promotionCouponCode = "";
      await refreshOpenOrders(false);
      toast(
        wasPaid
          ? "Ya no puedes ver este pedido: alguien lo registró como pagado. Ve a Estadísticas para consultarlo."
          : "Ya no puedes ver este pedido: alguien lo canceló.",
      );
      if (shouldRender) render();
      return;
    }
    if (latest.revision !== data.activeOpen.revision && !data.saveBusy) {
      data.activeOpen.note = latest.note || "";
      data.activeOpen.items = latest.items || [];
      data.activeOpen.revision = latest.revision;
      void refreshEligiblePromotions(false);
      if (shouldRender) {
        toast("El pedido se actualizó desde otro dispositivo.");
        render();
      }
    }
  }

  // Inicia la actualización periódica de los pedidos abiertos.
  function startPolling() {
    stopPolling();
    data.pollTimer = setInterval(() => {
      if (state.page !== "orders" || data.pollBusy) return;
      data.pollBusy = true;
      refreshOpenOrders(true, true).finally(() => { data.pollBusy = false; });
    }, 2000);
    data.catalogRefreshTimer = setInterval(() => {
      if ((state.page !== "orders" && state.page !== "catalog") || data.loading || data.catalogRefreshBusy) return;
      data.catalogRefreshBusy = true;
      void loadCatalog({ silent: true }).finally(() => { data.catalogRefreshBusy = false; });
    }, 15000);
  }

  // Detiene la actualización periódica de los pedidos abiertos.
  function stopPolling() {
    if (data.pollTimer) clearInterval(data.pollTimer);
    if (data.catalogRefreshTimer) clearInterval(data.catalogRefreshTimer);
    data.pollTimer = null;
    data.catalogRefreshTimer = null;
    data.catalogRefreshBusy = false;
  }

  window.addEventListener("bnw:catalog-settings-changed", (event) => {
    const key = event.detail?.settingKey;
    if (!["catalog_addons_enabled", "catalog_category_groups_enabled", "catalog_promotions_enabled"].includes(key)) return;
    if (!data.loaded || (state.page !== "orders" && state.page !== "catalog")) return;
    void loadCatalog({ silent: true });
  });

  // Prepara el flujo de pedidos o catálogo al entrar en una página.
  function enter(page = state.page) {
    if (page === "orders" || page === "catalog") {
      if (!data.loaded) loadCatalog();
      else {
        void loadCatalog({ silent: true });
        refreshOpenOrders(false);
        if (page === "orders" && isAdmin()) {
          void refreshRunningShiftLocations(true).then(() => {
            if (state.page === "orders") render();
          }).catch(() => {
            data.runningShiftLocationIds = [];
            if (state.page === "orders") render();
          });
        }
      }
      startPolling();
    } else stopPolling();
  }

  // Obtiene el nombre visible de una línea del pedido.
  function lineName(item) {
    if (item?.promotion_part === "pending_product") {
      const promotion = byId(data.promotionDefinitions, item.promotion_id);
      const target = promotion?.rule?.primary?.get?.product_id;
      return `Promoción pendiente · ${byId(data.products, target)?.name || "agrega el producto indicado"}`;
    }
    if (isPromotionDiscount(item))
      return `Descuento · ${item.promotion_name_snapshot || byId(data.promotionDefinitions, item.promotion_id)?.name || "Promoción"}`;
    const product = byId(data.products, item.product_id);
    const kind = orderItemKind(item);
    if (kind === "income")
      return item.concept || product?.name || "Ingreso";
    if (kind === "expense")
      return item.concept || product?.name || "Egreso";
    const promotion = data.promotions.find((x) => x.promotional_variant_id === item.variant_id);
    if (promotion) return `${product?.name || item.product_name || "Producto"} · ${promotion.name}`;
    if (item?.promotion_part === "get_product") return `${item.product_name || product?.name || "Producto"} · precio especial por promoción`;
    return item.product_name || product?.name || "Producto";
  }

  // Busca la variante asociada a una línea del pedido.
  function variantFor(item) {
    return byId(data.variants, item.variant_id);
  }
  // Obtiene los agregados seleccionados de una línea.
  function addonRows(item) {
    return (item.addons || []).map((entry) => {
      const addon = byId(data.addons, entry.addon_id);
      return {
        id: entry.addon_id,
        name: entry.name || addon?.name || "Agregado",
        quantity: Number(entry.quantity || 1),
        price: Number(entry.price ?? addon?.price ?? 0),
      };
    });
  }

  // Calcula el importe de una línea del pedido.
  function lineAmount(item) {
    if (item.manual_amount != null) return Number(item.manual_amount);
    const variant = variantFor(item);
    return (
      (Number(variant?.price || item.unit_price || 0) +
        addonRows(item).reduce((sum, a) => sum + a.price * a.quantity, 0)) *
      Number(item.quantity || 1)
    );
  }

  // Calcula la cantidad total de artículos.
  function itemCount(items) {
    return (items || []).reduce((sum, x) => sum + (isPromotionDiscount(x) || x.promotion_part === "pending_product" ? 0 : Number(x.quantity || 1)), 0);
  }
  function orderProductUnits(items = []) {
    return items.reduce((sum, item) => {
      if (item?.promotion_part === "pending_product" || isPromotionDiscount(item)) return sum;
      const kind = item?.product_kind || item?.line_kind;
      return kind === "income" || kind === "expense" ? sum : sum + Math.max(0, Number(item?.quantity || 1));
    }, 0);
  }
  // Calcula el total de una lista de artículos.
  function orderTotal(items) {
    return (items || []).reduce(
      (sum, item) =>
        sum +
        (orderItemKind(item) === "expense" || isPromotionDiscount(item)
          ? -1
          : 1) *
          lineAmount(item),
      0,
    );
  }
  // Genera una descripción resumida de los artículos solicitados.
  function orderedLabel(items) {
    return (items || []).filter((item) => !isPromotionDiscount(item))
      .map(
        (x) =>
          `${Number(x.quantity || 1) > 1 ? `${x.quantity} × ` : ""}${esc(lineName(x))}`,
      )
      .join(", ");
  }

  // Filtra y ordena los productos visibles en el menú.
  function menuProducts() {
    let list = data.products.filter(
      (product) => variantsAtLocation(product).length,
    );
    const hasFilters = Boolean(
      data.categoryId ||
      data.groupId ||
      data.categoryAfterGroupId ||
      data.tagIds.length,
    );
    const hasQuery = Boolean(data.query.trim());
    const isSpecial = (product) =>
      product.product_kind === "income" || product.product_kind === "expense";
    if (hasFilters || hasQuery)
      list = list.filter((product) => !isSpecial(product));
    if (data.categoryId)
      list = list.filter((p) => productCats(p.id).includes(data.categoryId));
    if (data.groupId)
      list = list.filter((p) => productCats(p.id).includes(data.groupId));
    if (data.categoryAfterGroupId)
      list = list.filter((p) =>
        productCats(p.id).includes(data.categoryAfterGroupId),
      );
    if (data.tagIds.length)
      list = list.filter((p) => {
        const ids = productTags(p.id);
        return data.tagIds.some((tagId) => ids.includes(tagId));
      });
    if (!hasFilters && !hasQuery) {
      const specials = list
        .filter(isSpecial)
        .sort((a, b) =>
          a.product_kind === b.product_kind
            ? 0
            : a.product_kind === "income"
              ? -1
              : 1,
        );
      return [
        ...specials,
        ...ranked(
          list.filter((product) => !isSpecial(product)),
          data.query,
        ),
      ];
    }
    return ranked(list, data.query);
  }

  // Genera el marcado de los filtros activos del menú.
  function filtersHtml() {
    const selected = [];
    if (data.groupId)
      selected.push(
        `<button class="filter-chip selected" data-remove-group>${esc(byId(data.categories, data.groupId)?.name || "Grupo")}</button>`,
      );
    if (data.categoryId)
      selected.push(
        `<button class="filter-chip selected" data-remove-category>${esc(byId(data.categories, data.categoryId)?.name || "Categoría")}</button>`,
      );
    if (data.categoryAfterGroupId)
      selected.push(
        `<button class="filter-chip selected" data-remove-after-category>${esc(byId(data.categories, data.categoryAfterGroupId)?.name || "Categoría")}</button>`,
      );
    data.tagIds.forEach((id) =>
      selected.push(
        `<button class="filter-chip selected tag-filter" data-remove-tag="${esc(id)}">${esc(byId(data.tags, id)?.name || "Etiqueta")} <span aria-hidden="true">×</span></button>`,
      ),
    );
    if (!selected.length)
      selected.push(
        '<button class="filter-chip active" disabled>Todo</button>',
      );
    const canAddCategory = !data.categoryId && !data.categoryAfterGroupId;
    selected.push(
      canAddCategory
        ? '<button class="filter-chip dashed" data-add-category>＋ Agregar categoría</button>'
        : "",
    );
    selected.push(
      `<button class="filter-chip dashed" data-add-tag ${data.tagIds.length >= 2 ? 'disabled title="Puedes elegir hasta dos etiquetas"' : ""}>＋ Agregar etiqueta</button>`,
    );
    return selected.filter(Boolean).join("");
  }

  // Genera el selector de sedes para la vista actual.
  function locationSelect(id, value, allOption = false, onlyRunning = false) {
    const running = data.runningShiftLocationIds;
    return `<select class="select" id="${id}">${allOption ? '<option value="">Todas las sedes</option>' : ""}${data.locations.map((l) => {
      const disabled = onlyRunning && running && !running.includes(l.id);
      return `<option value="${esc(l.id)}" ${l.id === value ? "selected" : ""} ${disabled ? "disabled" : ""}>${esc(l.name)}${disabled ? " · Sin turno" : ""}</option>`;
    }).join("")}</select>`;
  }

  // Muestra un diálogo interno y devuelve la confirmación del usuario.
  function confirmInApp(
    title,
    message,
    confirmLabel = "Confirmar",
    danger = true,
  ) {
    return new Promise((resolve) => {
      const dialog = document.createElement("dialog");
      dialog.className = "password-dialog entity-dialog confirm-dialog";
      dialog.innerHTML = `<div class="panel-title">${esc(title)}</div><p>${esc(message)}</p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel>Volver</button><button type="button" class="btn ${danger ? "danger-button" : "primary"}" data-confirm>${esc(confirmLabel)}</button></div>`;
      let confirmed = false;
      dialog.querySelector("[data-cancel]").onclick = () => dialog.close();
      dialog.querySelector("[data-confirm]").onclick = () => {
        confirmed = true;
        dialog.close();
      };
      dialog.addEventListener(
        "close",
        () => {
          dialog.remove();
          resolve(confirmed);
        },
        { once: true },
      );
      document.body.appendChild(dialog);
      dialog.showModal();
    });
  }

  function showOutOfStockNotice(kind, name) {
    const dialog = document.createElement("dialog");
    dialog.className = "password-dialog entity-dialog confirm-dialog";
    const subject = kind === "producto" ? `El producto ${name}` : kind === "variante" ? `La variante ${name}` : `El agregado ${name}`;
    dialog.innerHTML = `<div class="panel-title">Fuera de stock</div><p>${esc(subject)} está fuera de stock.</p><div class="dialog-actions"><button type="button" class="btn primary" data-accept-stock>Aceptar</button></div>`;
    dialog.querySelector("[data-accept-stock]").onclick = () => dialog.close();
    document.body.appendChild(dialog);
    dialog.showModal();
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
  }

  // Genera la tarjeta visual de un producto.
  function renderProductCard(product, active) {
    const variants = variantsAtLocation(product);
    const outOfStock = !product.is_active || (product.product_kind === "standard" && !variants.some((variant) => variant.is_active));
    const price =
      product.product_kind !== "standard"
        ? "Agregar movimiento"
        : variants.length > 1
          ? `Desde ${money(Math.min(...variants.map((v) => Number(v.price))))}`
          : money(variants[0]?.price || 0);
    const selected = data.selectedMenuProduct === product.id && !active;
    const special =
      product.product_kind === "income" || product.product_kind === "expense";
    const employeeStockAction = state.roleKey === "employee" && !special
      ? `<button type="button" class="product-icon stock-toggle" data-menu-stock="${esc(product.id)}" aria-label="${product.is_active ? "Marcar" : "Volver a marcar"} ${esc(product.name)} ${product.is_active ? "fuera de stock" : "disponible"}" title="${product.is_active ? "Marcar fuera de stock" : "Marcar disponible"}">${product.is_active ? "×" : "✓"}</button>`
      : "";
    const hoverActions =
      !active && isAdmin() && !special
        ? `<span class="product-actions"><button type="button" class="product-icon" data-menu-edit="${esc(product.id)}" aria-label="Editar ${esc(product.name)}" title="Editar">✎</button><button type="button" class="product-icon" data-menu-add="${esc(product.id)}" aria-label="Agregar ${esc(product.name)}" title="Agregar">＋</button></span>`
        : !active && selected
          ? `<span class="product-actions">${isAdmin() && !special ? `<button type="button" class="product-icon" data-menu-edit="${esc(product.id)}" aria-label="Editar ${esc(product.name)}" title="Editar">✎</button>` : ""}<button type="button" class="product-icon" data-menu-add="${esc(product.id)}" aria-label="Agregar ${esc(product.name)}" title="Agregar">＋</button>${employeeStockAction}</span>`
          : employeeStockAction ? `<span class="product-actions">${employeeStockAction}</span>` : "";
    const firstTag = productTags(product.id)
      .map((id) => byId(data.tags, id)?.name)
      .filter(Boolean)[0];
    return `<article class="product ${!active && isAdmin() ? "admin-hover" : ""} ${special ? `special ${product.product_kind === "income" ? "in" : "out"}` : ""} ${outOfStock ? "out-of-stock" : ""} ${selected ? "selected" : ""}" tabindex="0" data-product-card="${esc(product.id)}">
      <span class="product-copy"><span class="pname">${esc(product.name)}</span><span class="tag">${outOfStock ? "Fuera de stock" : esc(firstTag || (special ? (product.product_kind === "income" ? "Entrada de dinero" : "Salida de dinero") : ""))}</span></span>
      <span class="price">${price}</span>${hoverActions}</article>`;
  }

  // Genera la fila visual de una línea del pedido.
  function renderLine(item, index) {
    const isSpecial = ["income", "expense"].includes(orderItemKind(item));
    const sign =
      orderItemKind(item) === "expense" || isPromotionDiscount(item) ? -1 : 1;
    const amount = lineAmount(item) * sign;
    const variant = variantFor(item);
    const addons = addonRows(item);
    const expanded = Boolean(item.expanded);
    const product = byId(data.products, item.product_id);
    const hasOptions =
      !isSpecial &&
      Boolean(product) &&
      (variantsAtLocation(product).length > 1 || addonsFor(product.id).length > 0);
    const method = item.payment_method
      ? item.payment_method === "cash"
        ? "Efectivo"
        : "Yape"
      : "";
    const details = isSpecial
      ? `<div class="caption">${money(Math.abs(amount))}${method ? ` · ${esc(method)}` : ""}</div>`
      : item.promotion_part === "pending_product" ? `<div class="caption">Agrega el producto configurado para completar esta promoción.</div>` : `<div class="caption">${money(variant?.price || item.unit_price || 0)} c/u</div>${expanded ? `<div class="line-detail">${variant ? `<span>Variante: ${esc(variant.name)}</span>` : ""}${addons.map((a) => `<span>${esc(a.name)}${a.quantity > 1 ? ` × ${a.quantity}` : ""} · ${money(a.price * a.quantity)}</span>`).join("")}</div>` : ""}`;
    const expand = hasOptions
      ? `<button type="button" class="line-expand" data-expand-line="${index}" aria-expanded="${expanded}">${expanded ? "Ocultar detalle" : "Ver variante y agregados"}</button>`
      : "";
    const controls = isSpecial || isPromotionLine(item)
      ? ""
      : `<div class="controls"><button type="button" data-line="dec" data-index="${index}" aria-label="Restar uno">−</button><span>${Number(item.quantity || 1)}</span><button type="button" data-line="inc" data-index="${index}" aria-label="Sumar uno">＋</button></div>`;
    const edit =
      isPromotionLine(item) ? "" : isSpecial || hasOptions
        ? `<button type="button" class="line-icon" data-edit-line="${index}" aria-label="Editar ${esc(lineName(item))}" title="Editar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z"/></svg></button>`
        : "";
    const remove = isPromotionDiscount(item) || item.promotion_part === "pending_product"
      ? `<button type="button" class="line-icon delete-line" data-remove-promotion-claim="${esc(item.promotion_claim_id)}" aria-label="Quitar promoción ${esc(lineName(item))}" title="Quitar promoción"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5 5 19"/></svg></button>`
      : isPromotionLine(item) ? "" : `<button type="button" class="line-icon delete-line" data-line="remove" data-index="${index}" aria-label="Eliminar ${esc(lineName(item))}" title="Eliminar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m19 6-1 14H6L5 6"/><path d="M10 11v5M14 11v5"/></svg></button>`;
    const displayAmount = isPromotionDiscount(item)
      ? `−${money(Math.abs(amount))}`
      : money(isSpecial ? Math.abs(amount) : amount);
    return `<div class="line ${expanded ? "expanded" : ""} ${isPromotionLine(item) ? "promotion-order-line" : ""}"><div class="line-main"><div class="line-info" ${hasOptions ? `data-toggle-line="${index}" tabindex="0" role="button" aria-expanded="${expanded}"` : ""}><div class="lname">${esc(lineName(item))}${isSpecial && !isPromotionDiscount(item) ? (sign < 0 ? " · egreso" : " · ingreso") : ""}</div>${details}${expand}${controls}</div><div class="line-values"><div class="ltotal">${displayAmount}</div><span class="line-actions">${edit}${remove}</span></div></div></div>`;
  }

  // Genera la vista completa del flujo de pedidos.
  function renderOrders() {
    syncCatalogFeatureState();
    if (!data.loaded && data.loading)
      return '<section class="page-head"><div><div class="eyebrow">Punto de venta</div><h1>Flujo de pedidos</h1></div></section><div class="panel"><div class="empty">Cargando menú…</div></div>';
    if (data.error && !data.loaded)
      return `<section class="page-head"><div><div class="eyebrow">Punto de venta</div><h1>Flujo de pedidos</h1></div></section><div class="panel"><div class="empty">${esc(data.error)}</div></div>`;
    const productList = menuProducts();
    const active = Boolean(activeOrder());
    const order = activeOrder() || { items: [], note: "" };
    const productsHtml = productList.length
      ? productList.map((p) => renderProductCard(p, active)).join("")
      : '<div class="empty">No hay productos que coincidan con esos filtros.</div>';
    const linesHtml = order.items.length
      ? order.items.map(renderLine).join("")
      : '<div class="empty order-empty"><span>☕</span>Agrega productos para empezar</div>';
    const adminSite = isAdmin()
      ? locationSelect("order-location", currentLocationId(), false, true)
      : `<span class="select site-static">${esc(currentLocationName())}</span>`;
    const orderHeader = active
      ? `<div class="order-head"><div class="order-title">${isOpenOrder() ? `Pedido compartido · ${esc(data.activeOpen.operator_name || "Equipo")}` : "Pedido nuevo"}${state.orderTableLabel ? ` · ${esc(state.orderTableLabel)}` : ""}</div><div class="tools">${adminSite}${isOpenOrder() ? '<button type="button" class="icon note-icon order-action-icon" data-order-print-placeholder disabled title="La impresión desde el pedido está pendiente de definir" aria-label="Impresión del pedido pendiente"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 8V3h10v5"/><path d="M6 17H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M7 14h10v7H7z"/><path d="M18 11h.01"/></svg></button>' : ""}${canOpenPromotionPicker() ? '<button type="button" class="icon note-icon order-action-icon" id="order-promotions-button" title="Ver promociones activas" aria-label="Ver promociones activas"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m19 5-14 14"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/></svg></button>' : ""}<button type="button" class="icon note-icon ${active.note ? "has-note" : ""}" id="order-note-button" title="Administrar notas" aria-label="Administrar notas"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.75h7l4 4v12.5H7a2 2 0 0 1-2-2v-12.5a2 2 0 0 1-2-2Z"/><path d="M14 4v4h4M8.5 12h7M8.5 15.5h7"/></svg>${active.note ? '<i aria-hidden="true"></i>' : ""}</button></div></div>`
      : "";
    const openCards = data.openOrders.length
      ? data.openOrders
          .map(
            (o) =>
              `<article class="open-card ${data.activeOpen?.id === o.order_id ? "active-open-card" : ""}" data-open="${esc(o.order_id)}" role="button" tabindex="0" aria-label="${data.activeOpen?.id === o.order_id ? "Cerrar" : "Abrir"} pedido abierto de ${esc(byId(data.locations, o.location_id)?.name || o.location_name || "Sede")}"><div class="open-row"><span class="open-id">${esc(byId(data.locations, o.location_id)?.name || o.location_name || "Sede")}</span><span class="badge">${data.activeOpen?.id === o.order_id ? "Abierto · toca para cerrar" : "Sin pagar"}</span></div><div class="open-meta"><span>${itemCount(o.items)} productos · ${esc(o.operator_name || "Equipo")}</span><strong>${money(orderTotal(o.items))}</strong></div><div class="open-items">${orderedLabel(o.items)}</div></article>`,
          )
          .join("")
      : '<div class="empty" style="padding:10px 0">No hay pedidos pendientes.</div>';
    const draftActions = isOpenOrder()
      ? `<div class="order-actions"><button class="btn secondary" id="cancel-open-order">Cancelar pedido</button><button class="pay" id="pay-order">Registrar pago</button></div>`
      : `<button class="btn primary publish-order" id="publish-order" ${order.items.length ? "" : "disabled"}>Registrar pedido</button><div class="order-actions"><button class="btn secondary" id="cancel-draft">Cancelar</button><button class="pay" id="pay-order" ${order.items.length ? "" : "disabled"}>Registrar pago</button></div>`;
    const orderPanel = active
      ? `<aside class="panel order">${orderHeader}<div class="lines">${linesHtml}</div><div class="sum"><div class="sumrow"><span>Total</span><span>${money(orderTotal(order.items))}</span></div>${draftActions}</div></aside>`
      : "";
    return `<section class="page-head orders-page-head"><div><div class="eyebrow">Punto de venta</div><h1>Toma un pedido</h1>${active ? `<p class="desc">${isOpenOrder() ? "Editando un pedido compartido." : "Pedido en curso."}</p>` : ""}</div><div class="order-page-actions">${active ? "" : '<button class="btn primary new-order-button" id="new-order" aria-label="Nuevo pedido" title="Nuevo pedido"><span class="new-order-plus-text" aria-hidden="true">＋</span><span class="new-order-label--wide">Nuevo pedido</span><span class="new-order-label--stacked">Nuevo<br>pedido</span><svg class="new-order-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg></button>'}</div></section>
      <div class="orders-workspace"><div class="layout ${active ? "with-order" : "menu-only"}"><section class="panel menu-panel"><div class="panel-head"><div class="panel-title">Menú</div><input class="search" id="menu-search" placeholder="⌕ Buscar producto" value="${esc(data.query)}"></div><div class="chips filter-chips">${filtersHtml()}</div><div class="products">${productsHtml}</div></section>${orderPanel}</div>
      <section class="open-section"><div class="open-heading"><div><h2>Pedidos abiertos</h2><span class="meta">${data.paidToday} pedidos pagados hoy</span></div>${isAdmin() ? locationSelect("open-site-filter", data.openFilterLocationId, true) : ""}</div><div class="open-grid">${openCards}</div></section></div>`;
  }

  // Actualiza una selección de categoría, grupo o etiqueta.
  function setSelection(kind, id) {
    if (kind === "category") {
      data.categoryId = id;
      data.groupId = "";
      data.categoryAfterGroupId = "";
    }
    if (kind === "group") {
      data.groupId = id;
      data.categoryId = "";
      data.categoryAfterGroupId = "";
    }
    if (kind === "category-after-group") data.categoryAfterGroupId = id;
    data.selectedMenuProduct = "";
    render();
  }

  // Muestra un diálogo para elegir elementos de una lista.
  function pickerDialog(title, entries, onSelect, selectedIds = []) {
    const d = document.createElement("dialog");
    d.className = "password-dialog picker-dialog";
    d.innerHTML = `<div class="panel-title">${esc(title)}</div><div class="picker-list">${entries.map((x) => `<button type="button" class="picker-option" data-pick="${esc(x.id)}" ${selectedIds.includes(x.id) ? "disabled" : ""}>${esc(x.name)}${x.group ? '<span class="meta">Grupo</span>' : ""}</button>`).join("") || '<div class="empty">No hay opciones disponibles.</div>'}</div><div class="dialog-actions"><button type="button" class="btn secondary" data-close-picker>Cancelar</button></div>`;
    d.querySelectorAll("[data-pick]").forEach((button) =>
      button.addEventListener("click", () => {
        const entry = entries.find((x) => x.id === button.dataset.pick);
        d.close();
        if (entry) onSelect(entry);
      }),
    );
    d.querySelector("[data-close-picker]").onclick = () => d.close();
    document.body.appendChild(d);
    d.showModal();
    d.addEventListener("close", () => d.remove());
  }

  // Abre el selector de categorías.
  function chooseCategory() {
    const groupsEnabled = catalogFeatureEnabled(
      "catalog_category_groups_enabled",
    );
    const groupSet = new Set(groupsEnabled ? detectCategoryGroups() : []);
    const entries = data.categories.map((x) => ({
      id: x.id,
      name: x.name,
      group: groupSet.has(x.id),
    }));
    // Until multiple-group selection is clarified, allow at most one inferred group.
    const allowed = groupsEnabled && data.groupId
      ? entries.filter((x) => !x.group)
      : entries;
    pickerDialog("Agregar categoría", allowed, (entry) =>
      setSelection(
        entry.group
          ? "group"
          : data.groupId
            ? "category-after-group"
            : "category",
        entry.id,
      ),
    );
  }

  // Abre el selector de etiquetas.
  function chooseTag() {
    const entries = data.tags.filter((x) => !data.tagIds.includes(x.id));
    pickerDialog(
      "Agregar etiqueta",
      entries,
      (entry) => {
        if (data.tagIds.length < 2) data.tagIds.push(entry.id);
        render();
      },
      data.tagIds,
    );
  }

  // Agrega un producto al pedido o abre sus opciones.
  async function addProductToOrder(product) {
    if (!(await prepareAdminOrderLocation())) return;
    if (!product.is_active || (product.product_kind === "standard" && !variantsAtLocation(product).some((variant) => variant.is_active))) {
      showOutOfStockNotice("producto", product.name);
      return;
    }
    if (
      product.product_kind === "income" ||
      product.product_kind === "expense"
    ) {
      specialDialog(product);
      return;
    }
    const variants = variantsAtLocation(product);
    if (!variants.length) {
      toast("Este producto no está disponible en la sede seleccionada.");
      return;
    }
    const addons = addonsFor(product.id);
    const current = activeOrder();
    const canSelect = variants.length > 1 || addons.length > 0;
    if (canSelect) {
      productOptionsDialog(product, variants, addons);
      return;
    }
    await addConfiguredLine(product, variants[0], [], current);
  }

  // Agrega al pedido una línea con sus opciones configuradas.
  async function addConfiguredLine(
    product,
    variant,
    selectedAddons,
    current = activeOrder(),
  ) {
    if (!(await prepareAdminOrderLocation())) return;
    if (!product.is_active) {
      showOutOfStockNotice("producto", product.name);
      return;
    }
    if (!variant?.is_active) {
      showOutOfStockNotice("variante", variant?.name || product.name);
      return;
    }
    const unavailableAddon = selectedAddons.find((x) => !x.is_active);
    if (unavailableAddon) {
      showOutOfStockNotice("agregado", unavailableAddon.name);
      return;
    }
    if (!current) {
      data.activeDraft = {
        location_id: currentLocationId(),
        items: [],
        note: "",
        showNotes: false,
      };
      current = data.activeDraft;
    }
    const newLine = {
      product_id: product.id,
      product_kind: product.product_kind,
      product_name: product.name,
      variant_id: variant.id,
      variant_name: variant.name,
      unit_price: Number(variant.price),
      quantity: 1,
      addons: selectedAddons.map((x) => ({
        addon_id: x.id,
        name: x.name,
        price: Number(x.price),
        quantity: 1,
      })),
    };
    const sameConfiguredLine = current.items.find((item) => item.product_id === newLine.product_id
      && item.variant_id === newLine.variant_id
      && JSON.stringify(item.addons || []) === JSON.stringify(newLine.addons)
      && !item.promotion_id);
    if (sameConfiguredLine && Number(sameConfiguredLine.quantity || 1) >= 15) {
      toast("Cada producto admite como máximo 15 unidades.");
      return;
    }
    if (orderProductUnits(current.items) >= 35) {
      toast("El pedido admite como máximo 35 unidades de productos.");
      return;
    }
    const pending = current.items.find((item) => item.promotion_part === "pending_product" && item.promotion_id);
    const promotion = pending && byId(data.promotionDefinitions, pending.promotion_id);
    const target = promotion?.rule?.primary?.get;
    const targetMatches = Boolean(target?.type === "discount_each" && target.product_id === product.id
      && (target.any_variants !== false || (target.variant_ids || []).includes(variant.id))
      && (target.allow_addons ? selectedAddons.every((addon) => (target.addons || []).some((allowed) => allowed.addon_id === addon.id)) : selectedAddons.length === 0));
    let promotionDiscount = 0;
    let expense = null;
    let expenseVariant = null;
    if (targetMatches) {
      const base = Number(variant.price) + selectedAddons.reduce((sum, addon) => sum + Number(addon.price || 0), 0);
      promotionDiscount = target.discount_type === "percent" ? Math.round(base * Number(target.value) / 100 * 100) / 100 : Math.min(base, Number(target.value));
      expense = data.products.find((item) => item.product_kind === "expense" && item.is_active);
      expenseVariant = expense && data.variants.find((item) => item.product_id === expense.id && item.is_active);
      if (!expense || !expenseVariant || !Number.isFinite(promotionDiscount) || promotionDiscount <= 0) {
        toast("No se pudo completar el precio especial porque falta la línea interna de descuento.");
        return;
      }
    }
    clearAppliedPromotions(current);
    if (targetMatches) {
      const claimId = pending.promotion_claim_id;
      newLine.promotion_id = pending.promotion_id;
      newLine.promotion_part = "get_product";
      newLine.promotion_claim_id = claimId;
      newLine.promotion_coupon_code = pending.promotion_coupon_code || null;
      newLine.authorized_by_admin = pending.authorized_by_admin || null;
      newLine.source_open_order_id = current.id || null;
      current.items.push(newLine);
      current.items.push({ product_id: expense.id, product_kind: "expense", product_name: `Promoción: ${promotion.name}`, variant_id: expenseVariant.id, variant_name: expenseVariant.name, unit_price: -promotionDiscount, quantity: 1, addons: [], manual_amount: promotionDiscount, payment_method: "cash", concept: `Descuento por producto: ${promotion.name}`, promotion_id: pending.promotion_id, promotion_part: "discount", promotion_claim_id: claimId, promotion_coupon_code: pending.promotion_coupon_code || null, authorized_by_admin: pending.authorized_by_admin || null, source_open_order_id: current.id || null });
    } else {
    const same = current.items.find(
      (x) =>
        x.product_id === newLine.product_id &&
        x.variant_id === newLine.variant_id &&
        JSON.stringify(x.addons || []) === JSON.stringify(newLine.addons),
    );
    if (same) same.quantity = Number(same.quantity || 1) + 1;
    else current.items.push(newLine);
    }
    data.selectedMenuProduct = "";
    render();
    void persistIfOpen().then(() => refreshEligiblePromotions());
  }

  // Muestra las opciones de variante y agregados de un producto.
  function productOptionsDialog(
    product,
    variants,
    addons,
    editingIndex = null,
  ) {
    const existing =
      editingIndex == null ? null : activeOrder()?.items[editingIndex];
    const d = document.createElement("dialog");
    d.className = "password-dialog product-options-dialog";
    const defaultVariant =
      existing?.variant_id || (variants.length === 1 && variants[0].is_active ? variants[0].id : "");
    const oldAddonIds = new Set(
      (existing?.addons || []).map((x) => x.addon_id),
    );
    const draw = () => {
      d.innerHTML = `<form method="dialog"><div class="panel-title">${editingIndex == null ? "Agregar producto" : "Editar producto"}</div><p class="meta">${esc(product.name)}${!product.is_active ? " · Fuera de stock" : ""}</p>
        <fieldset class="option-group"><legend>Variante <span class="required">Obligatoria</span></legend>${variants.map((v) => { const promo = data.promotions.find((x) => x.promotional_variant_id === v.id); return `<label class="option-row ${v.is_active ? "" : "option-unavailable"}" data-unavailable-variant="${v.is_active ? "" : esc(v.id)}"><input type="radio" name="variant" value="${esc(v.id)}" ${d.querySelector(`[name="variant"][value="${CSS.escape(v.id)}"]`)?.checked || v.id === defaultVariant ? "checked" : ""}><span>${promo ? `🎉 ${esc(promo.name)}` : esc(v.name)}${v.is_active ? "" : " · Fuera de stock"}${promo ? ' · Promoción' : ""}</span><strong>${money(v.price)}</strong></label>`; }).join("")}</fieldset>
        ${addons.length ? `<fieldset class="option-group"><legend>Agregados <span class="meta">Opcionales</span></legend>${addons.map((a) => `<label class="option-row ${a.is_active ? "" : "option-unavailable"}" data-unavailable-addon="${a.is_active ? "" : esc(a.id)}"><input type="checkbox" name="addon" value="${esc(a.id)}" ${d.querySelector(`[name="addon"][value="${CSS.escape(a.id)}"]`)?.checked || oldAddonIds.has(a.id) ? "checked" : ""}><span>${esc(a.name)}${a.is_active ? "" : " · Fuera de stock"}</span><strong>+ ${money(a.price)}</strong></label>`).join("")}</fieldset>` : ""}
        <div class="dialog-actions"><button type="button" class="btn secondary" data-cancel-options>Cancelar</button><button type="submit" class="btn primary" data-confirm-options>${editingIndex == null ? "Agregar producto" : "Guardar cambios"}</button></div><p class="password-error" role="alert"></p></form>`;
      d.querySelector("[data-cancel-options]").onclick = () => d.close();
      d.querySelectorAll("[data-unavailable-variant]").forEach((row) => row.addEventListener("click", (event) => {
        const id = row.dataset.unavailableVariant;
        if (!id) return;
        event.preventDefault();
        showOutOfStockNotice("variante", byId(variants, id)?.name || product.name);
      }));
      d.querySelectorAll("[data-unavailable-addon]").forEach((row) => row.addEventListener("click", (event) => {
        const id = row.dataset.unavailableAddon;
        if (!id) return;
        event.preventDefault();
        showOutOfStockNotice("agregado", byId(addons, id)?.name || product.name);
      }));
      d.querySelector("form").onsubmit = async (event) => {
        event.preventDefault();
        if (!(await prepareAdminOrderLocation())) return;
        const form = new FormData(event.currentTarget);
        const variant = byId(variants, form.get("variant"));
        if (!variant) {
          d.querySelector(".password-error").textContent =
            "Elige una variante para continuar.";
          return;
        }
        if (!product.is_active) {
          showOutOfStockNotice("producto", product.name);
          return;
        }
        if (!variant.is_active) {
          showOutOfStockNotice("variante", variant.name);
          return;
        }
        const selectedAddons = catalogFeatureEnabled("catalog_addons_enabled")
          ? [...form.getAll("addon")]
              .map((id) => byId(addons, id))
              .filter(Boolean)
          : (existing?.addons || []).map((addon) => ({ ...addon }));
        if (editingIndex == null)
          await addConfiguredLine(product, variant, selectedAddons);
        else {
          const item = existing;
          clearAppliedPromotions(activeOrder());
          const unavailableAddon = catalogFeatureEnabled("catalog_addons_enabled")
            ? selectedAddons.find((x) => !x.is_active)
            : null;
          if (unavailableAddon) {
            showOutOfStockNotice("agregado", unavailableAddon.name);
            return;
          }
          if (activeOrder().items.indexOf(item) < 0) { d.close(); render(); return; }
          item.variant_id = variant.id;
          item.variant_name = variant.name;
          item.unit_price = Number(variant.price);
          item.addons = selectedAddons.map((x) => ({
            addon_id: x.id,
            name: x.name,
            price: Number(x.price),
            quantity: 1,
          }));
          render();
          void persistIfOpen().then(() => refreshEligiblePromotions());
        }
        d.close();
      };
    };
    draw();
    document.body.appendChild(d);
    d.showModal();
    d.addEventListener("close", () => d.remove());
  }

  // Muestra el diálogo para editar las notas del pedido.
  async function notesDialog() {
    if (!(await prepareAdminOrderLocation())) return;
    const order = activeOrder();
    if (!order) return;
    const d = document.createElement("dialog");
    d.className = "password-dialog notes-dialog";
    d.innerHTML = `<form method="dialog"><div class="notes-dialog-title"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.75h7l4 4v12.5H7a2 2 0 0 1-2-2v-12.5a2 2 0 0 1 2-2Z"/><path d="M14 4v4h4M8.5 12h7M8.5 15.5h7"/></svg><div><div class="panel-title">Notas del pedido</div><div class="meta">Visible para el equipo que comparte este pedido</div></div></div><label class="dialog-label" for="order-note-input">Nota<textarea id="order-note-input" name="note" maxlength="1000" placeholder="Escribe aquí las indicaciones…">${esc(order.note || "")}</textarea></label><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel-notes>Cancelar</button><button type="submit" class="btn primary" data-save-notes>Guardar nota</button></div></form>`;
    const noteHint = document.createElement("p");
    noteHint.className = "meta";
    noteHint.textContent = "Si el cliente solicita RUC en su comprobante, agrega ... seguido inmediatamente por los 8 dígitos de su DNI. El DNI no se imprimirá; se calculará el RUC.";
    d.querySelector(".dialog-label").after(noteHint);
    d.querySelector("[data-cancel-notes]").onclick = () => d.close();
    d.querySelector("form").onsubmit = async (event) => {
      event.preventDefault();
      const button = d.querySelector("[data-save-notes]");
      order.note = String(
        new FormData(event.currentTarget).get("note") || "",
      ).trim();
      button.disabled = true;
      if (isOpenOrder()) await persistIfOpen();
      else render();
      d.close();
    };
    document.body.appendChild(d);
    d.showModal();
    d.querySelector("#order-note-input").focus();
    d.addEventListener("close", () => d.remove());
  }

  async function activePromotionsDialog() {
    if (!(await prepareAdminOrderLocation())) return;
    const order = activeOrder();
    if (!order) return;
    const d = document.createElement("dialog");
    d.className = "password-dialog picker-dialog active-promotions-dialog promotion-apply-dialog";
    let rows = [...activePromotionsForOrder()];
    let busy = false;
    const couponAvailable = data.promotionDefinitions.some((promotion) => promotion.enabled
      && (promotion.rule?.conditions || []).some((condition) => condition.type === "coupon")
      && !promotionInvalidReason(promotion));
    const draw = () => {
      d.innerHTML = `<div class="panel-title">Promociones disponibles</div><p class="meta">${esc(currentLocationName())}. Se volverán a comprobar antes de registrar y cobrar el pedido.</p>${couponAvailable ? `<form class="promotion-coupon-form"><label class="dialog-label">Código de promoción<input name="coupon" maxlength="16" autocomplete="off" autocapitalize="characters" placeholder="Escribe el código"></label><button type="submit" class="btn secondary" ${busy ? "disabled" : ""}>Comprobar código</button></form>` : ""}<div class="picker-list promotion-candidate-list">${rows.map((promo) => `<article class="promotion-candidate"><div class="promotion-candidate-head"><strong>${esc(promo.name)}</strong><strong class="promotion-candidate-discount">−${money(promo.discount)}</strong></div><p class="promotion-note">${esc(promo.note || "No hay aclaraciones puntuales")}</p><div class="promotion-candidate-actions"><button type="button" class="btn secondary" data-view-promotion-detail="${esc(promo.id)}">Ver detalle</button><button type="button" class="btn primary" data-apply-promotion="${esc(promo.id)}" ${busy ? "disabled" : ""}>Aplicar</button></div></article>`).join("") || '<p class="empty">No hay promociones que cumplan las condiciones del pedido. Si requiere cupón, escribe el código y compruébalo.</p>'}</div><p class="password-error" data-promotion-dialog-error role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-close-promotions>Cerrar</button></div>`;
      d.querySelector("[data-close-promotions]").onclick = () => d.close();
      d.querySelector(".promotion-coupon-form")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const code = String(new FormData(event.currentTarget).get("coupon") || "").trim().toUpperCase();
        if (!/^[A-Z0-9]{3,16}$/.test(code)) { d.querySelector("[data-promotion-dialog-error]").textContent = "El código requiere entre 3 y 16 letras o números."; return; }
        busy = true; data.promotionCouponCode = code;
        rows = await refreshEligiblePromotions(false);
        busy = false; draw();
      });
      d.querySelectorAll("[data-apply-promotion]").forEach((button) => button.addEventListener("click", () => applyPromotionClaim(button.dataset.applyPromotion, rows.find((promo) => promo.id === button.dataset.applyPromotion), d)));
      d.querySelectorAll("[data-view-promotion-detail]").forEach((button) => button.addEventListener("click", () => {
        const promo = rows.find((item) => item.id === button.dataset.viewPromotionDetail);
        const definition = byId(data.promotionDefinitions, button.dataset.viewPromotionDetail);
        if (promo && definition) openPromotionDetail({ ...definition, discount: promo.discount }, { orderContext: true });
      }));
    };
    draw();
    document.body.appendChild(d);
    d.showModal();
    d.addEventListener("close", () => d.remove());
  }

  async function applyPromotionClaim(promotionId, candidate, dialog) {
    if (!(await prepareAdminOrderLocation())) return;
    const errorBox = dialog.querySelector("[data-promotion-dialog-error]");
    const order = activeOrder();
    const isDraft = Boolean(data.activeDraft && !data.activeOpen);
    const definition = byId(data.promotionDefinitions, promotionId);
    if (!order || !candidate || !definition) return;
    const claimId = crypto.randomUUID();
    const button = dialog.querySelector(`[data-apply-promotion="${CSS.escape(promotionId)}"]`);
    if (button) button.disabled = true;
    const authorizedAdmin = (definition.rule?.conditions || []).some((condition) => condition.type === "arbitrary");
    let authorizedBy = null;
    if (authorizedAdmin) {
      if (!isAdmin()) { errorBox.textContent = "Solo un administrador puede autorizar una promoción arbitraria."; if (button) button.disabled = false; return; }
      const confirmed = await requestArbitraryPromotionPassword(definition.name);
      if (!confirmed) { if (button) button.disabled = false; return; }
      if (isDraft) {
        data.pendingArbitraryAuthorizationAt = Date.now();
        authorizedBy = state.authUserId;
      } else {
        const { data: authorizedId, error: authorizationError } = await supabase.rpc("catalog_authorize_arbitrary_promotion", {
          p_open_order_id: order.id, p_promotion_id: promotionId, p_claim_id: claimId,
        });
        if (authorizationError) { errorBox.textContent = explainOrderOperationError(authorizationError) || authorizationError.message; if (button) button.disabled = false; return; }
        authorizedBy = authorizedId;
      }
    }
    errorBox.textContent = "";
    try {
      const addition = [];
      const getBundle = candidate.rule?.primary?.type === "bcgc" && candidate.rule.primary.get?.type === "bundle";
      const couponCode = couponCodeForPromotion(definition);
      if (getBundle) {
        const bundleUnits = (candidate.required_items || []).reduce((sum, spec) => sum + Number(spec.quantity || 1), 0);
        if ((candidate.required_items || []).some((spec) => !Number.isInteger(Number(spec.quantity || 1)) || Number(spec.quantity || 1) < 1 || Number(spec.quantity || 1) > 15)
          || orderProductUnits(order.items || []) + bundleUnits > 35) {
          throw new Error("La tupla promocional supera el límite de 15 unidades por ítem o 35 unidades en el pedido.");
        }
        for (const spec of candidate.required_items || []) {
          const product = byId(data.products, spec.product_id);
          const variant = byId(data.variants, spec.variant_id);
          if (!product?.is_active || !variant?.is_active || variant.product_id !== product.id
            || !data.variantLocations.some((row) => row.variant_id === variant.id && row.location_id === (order.location_id || currentLocationId()) && row.is_available)) {
            throw new Error("Un producto de la tupla ya no está disponible en esta sede.");
          }
          const addons = (spec.addons || []).map((entry) => {
            const addon = byId(data.addons, entry.addon_id);
            if (!catalogFeatureEnabled("catalog_addons_enabled") || !addon?.is_active || !data.productAddons.some((link) => link.product_id === product.id && link.addon_id === addon.id)) throw new Error("Un agregado de la tupla ya no está disponible.");
            return { addon_id: addon.id, name: addon.name, price: Number(addon.price), quantity: Number(entry.quantity || 1) };
          });
          addition.push({ product_id: product.id, product_kind: "standard", product_name: product.name, variant_id: variant.id, variant_name: variant.name, unit_price: Number(variant.price), quantity: Number(spec.quantity || 1), addons, promotion_id: promotionId, promotion_part: "get_product", promotion_claim_id: claimId, promotion_coupon_code: couponCode, authorized_by_admin: authorizedBy, source_open_order_id: order.id });
        }
      }
      const get = candidate.rule?.primary?.get;
      if (get?.type === "discount_each") {
        order.items.push({ product_kind: "promotion_pending", product_name: `Promoción pendiente: ${candidate.name}`, unit_price: 0, quantity: 1, addons: [], promotion_id: promotionId, promotion_part: "pending_product", promotion_claim_id: claimId, promotion_coupon_code: couponCode, authorized_by_admin: authorizedBy, source_open_order_id: order.id });
        if (!isDraft && !(await persistIfOpen())) throw new Error("No se guardó la promoción pendiente en el pedido. Revisa el pedido antes de continuar.");
        await refreshEligiblePromotions(false);
        dialog.close(); render();
        toast(`Promoción aplicada. Agrega ${byId(data.products, get.product_id)?.name || "el producto configurado"} para recibir el descuento.`);
        return;
      }
      const expense = data.products.find((product) => product.product_kind === "expense" && product.is_active);
      const expenseVariant = expense && data.variants.find((variant) => variant.product_id === expense.id && variant.is_active);
      if (!expense || !expenseVariant) throw new Error("No está disponible la línea interna necesaria para registrar el descuento. Revisa los movimientos de catálogo.");
      const discount = Number(candidate.discount);
      if (!Number.isFinite(discount) || discount <= 0) throw new Error("La promoción no tiene un descuento aplicable.");
      const discountLine = { product_id: expense.id, product_kind: "expense", product_name: `Promoción: ${candidate.name}`, variant_id: expenseVariant.id, variant_name: expenseVariant.name, unit_price: -discount, quantity: 1, addons: [], manual_amount: discount, payment_method: "cash", concept: `Promoción: ${candidate.name}`, promotion_id: promotionId, promotion_part: "discount", promotion_claim_id: claimId, promotion_coupon_code: couponCode, authorized_by_admin: authorizedBy, source_open_order_id: order.id };
      order.items.push(...addition, discountLine);
      if (!isDraft && !(await persistIfOpen())) throw new Error("No se guardó la promoción en el pedido. Revisa el pedido antes de continuar.");
      await refreshEligiblePromotions(false);
      dialog.close();
      render();
      toast(`Se aplicó ${candidate.name}.`);
    } catch (error) {
      if (button) button.disabled = false;
      errorBox.textContent = explainOrderOperationError(error) || error.message || "No se pudo aplicar la promoción.";
    }
  }

  async function requestArbitraryPromotionPassword(promotionName) {
    const d = document.createElement("dialog");
    d.className = "password-dialog entity-dialog promotion-authorization-dialog";
    d.innerHTML = `<form method="dialog"><div class="panel-title">Autorizar promoción arbitraria</div><p>Esta excepción no se puede verificar automáticamente. Se guardará en el pedido pagado que autorizaste «${esc(promotionName)}».</p><label class="dialog-label">Contraseña del administrador<input type="password" name="password" autocomplete="current-password" required></label><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel>Cancelar</button><button type="submit" class="btn primary">Autorizar</button></div></form>`;
    const result = new Promise((resolve) => {
      d.querySelector("[data-cancel]").onclick = () => d.close();
      d.querySelector("form").onsubmit = async (event) => {
        event.preventDefault();
        const password = String(new FormData(event.currentTarget).get("password") || "");
        const { data: authData, error: userError } = await supabase.auth.getUser();
        if (userError || !authData?.user?.email || authData.user.id !== state.authUserId) { d.querySelector(".password-error").textContent = "No se pudo verificar la sesión del administrador."; return; }
        const { data: reauth, error } = await supabase.auth.signInWithPassword({ email: authData.user.email, password });
        if (error || reauth?.user?.id !== state.authUserId) { d.querySelector(".password-error").textContent = "La contraseña no es correcta para esta cuenta de administrador."; return; }
        d.dataset.confirmed = "true"; d.close();
      };
      d.addEventListener("close", () => resolve(d.dataset.confirmed === "true"), { once: true });
    });
    document.body.appendChild(d); d.showModal(); d.querySelector('[name="password"]').focus();
    d.addEventListener("close", () => d.remove(), { once: true });
    return result;
  }

  // Muestra el diálogo para registrar o editar un movimiento especial.
  async function specialDialog(product, editingIndex = null) {
    if (data.specialDialogBusy) return;
    data.specialDialogBusy = true;
    try {
      await refreshPaymentMethods();
    } catch (error) {
      data.specialDialogBusy = false;
      toast(error.message || "No se pudieron cargar los medios de pago.");
      return;
    }
    const editing =
      editingIndex == null ? null : activeOrder()?.items[editingIndex];
    const d = document.createElement("dialog");
    d.className = "password-dialog special-dialog";
    const isExpense = product.product_kind === "expense";
    const currentOrder = activeOrder();
    const employeeRoleIds = (state.roleKeys || []).includes("employee")
      ? (state.availableRoles || []).filter((role) => !["admin", "employee"].includes(role.key)).map((role) => role.id)
      : (state.roleIds || []);
    const correctionRoleAllowed = state.role === "Administrador"
      ? state.restaurantSettings?.corrections_admin !== false
      : Boolean(state.restaurantSettings?.corrections_employees) &&
        employeeRoleIds.some((roleId) => Boolean(state.roleSettings?.[roleId]?.corrections_allowed));
    const canCorrect =
      isExpense &&
      correctionRoleAllowed &&
      !editing &&
      (!currentOrder || currentOrder.items.length === 0);
    let amountText = editing
      ? String(editing.manual_amount)
      : canCorrect
        ? "0"
        : "";
    let conceptText = editing?.concept || "";
    const paymentMethods = availableManualPaymentMethods(currentOrder?.location_id || currentLocationId());
    const defaultMethod = paymentMethods.find((x) => x.key === "cash") || paymentMethods[0];
    let method = editing?.payment_method || defaultMethod.key;
    if (!paymentMethods.some((x) => x.key === method)) method = defaultMethod.key;
    let candidates = [],
      loadingCandidates = canCorrect,
      candidateError = "",
      selectedCandidateId = "",
      saving = false;
    const isCorrectionMode = () =>
      canCorrect &&
      (!amountText.trim() ||
        Number(String(amountText).replace(",", ".")) === 0);
    const dateTime = (value) =>
      new Intl.DateTimeFormat("es-PE", {
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "America/Lima",
      }).format(new Date(value));
    const draw = () => {
      const correctionMode = isCorrectionMode();
      const rows = candidates
        .map((candidate) => {
          const items = (candidate.item_summary || [])
            .map(
              (x) =>
                `${esc(x.name)}${x.quantity > 1 ? ` × ${x.quantity}` : ""}`,
            )
            .join(", ");
          return `<button type="button" class="correction-candidate ${selectedCandidateId === candidate.order_id ? "selected" : ""}" data-correction-candidate="${esc(candidate.order_id)}" aria-pressed="${selectedCandidateId === candidate.order_id}"><span class="correction-candidate-top"><strong>${dateTime(candidate.paid_at)} · ${esc(candidate.location_name || "Sede")}</strong><strong>${money(candidate.total)}</strong></span><span>${esc(candidate.operator_name || "Equipo")}</span><span class="meta">Yape ${money(candidate.amount_yape)} · Efectivo ${money(candidate.amount_cash)}</span><span class="meta correction-items">${items || "Sin detalle de productos"}</span></button>`;
        })
        .join("");
      d.innerHTML = `<form method="dialog"><div class="panel-title">${editing ? "Editar movimiento" : product.product_kind === "income" ? "Agregar ingreso" : "Agregar egreso"}</div><p class="meta">${esc(product.name)}</p><label class="dialog-label">Monto (S/)<input name="amount" required inputmode="decimal" type="number" min="${canCorrect ? "0" : "0.01"}" step="any" value="${esc(amountText)}" placeholder="0.00"></label>
        ${canCorrect ? `<section class="expense-corrections" data-correction-panel ${correctionMode ? "" : "hidden"}><div class="correction-heading"><strong>Corregir un pago</strong><span class="meta">Pagos correctos de hoy y ayer</span></div>${loadingCandidates ? '<div class="empty">Buscando pagos…</div>' : candidateError ? `<div class="correction-error">${esc(candidateError)}</div>` : rows || '<div class="empty">No hay pagos correctos de hoy ni de ayer en esta sede.</div>'}<button type="button" class="btn primary full" data-run-correction ${selectedCandidateId && !saving ? "" : "disabled"}>${saving ? "Corrigiendo…" : "Corregir pago seleccionado"}</button><p class="correction-warning">El pago se conservará en el historial y quedará marcado como erróneo.</p></section>` : ""}
        <label class="dialog-label" data-concept-wrap ${correctionMode ? "hidden" : ""}>Concepto (opcional)<input name="concept" maxlength="120" value="${esc(conceptText)}" placeholder="Ej. compra de insumos"></label><div class="special-methods" data-method-wrap ${correctionMode ? "hidden" : ""}><span class="dialog-label">Medio de pago</span><div class="method-choice">${paymentMethods.map((option) => `<button type="button" data-method="${esc(option.key)}" ${paymentOptionStyle(option)} class="${method === option.key ? "active" : ""}">${esc(option.label)}</button>`).join("")}</div></div><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel-special>Cancelar</button><button type="submit" class="btn primary" data-add-special ${correctionMode ? "disabled" : ""} ${correctionMode ? 'aria-disabled="true"' : ""}>${editing ? "Guardar cambios" : "Agregar monto"}</button></div></form>`;
      d.querySelector("[data-cancel-special]").onclick = () => d.close();
      const amountInput = d.querySelector('[name="amount"]');
      amountInput.oninput = () => {
        amountText = amountInput.value;
        const correctionModeNow = isCorrectionMode();
        d.querySelector("[data-correction-panel]")?.toggleAttribute(
          "hidden",
          !correctionModeNow,
        );
        d.querySelector("[data-concept-wrap]")?.toggleAttribute(
          "hidden",
          correctionModeNow,
        );
        d.querySelector("[data-method-wrap]")?.toggleAttribute(
          "hidden",
          correctionModeNow,
        );
        const addButton = d.querySelector("[data-add-special]");
        if (addButton) {
          addButton.disabled = correctionModeNow;
          addButton.setAttribute("aria-disabled", String(correctionModeNow));
        }
      };
      d.querySelector('[name="concept"]').oninput = (event) => {
        conceptText = event.target.value;
      };
      d.querySelectorAll("[data-method]").forEach((button) => {
        button.onclick = () => {
          method = button.dataset.method;
          d.querySelectorAll("[data-method]").forEach((option) =>
            option.classList.toggle("active", option === button),
          );
        };
      });
      d.querySelectorAll("[data-correction-candidate]").forEach(
        (b) =>
          (b.onclick = () => {
            selectedCandidateId = b.dataset.correctionCandidate;
            draw();
          }),
      );
      d.querySelector("[data-run-correction]")?.addEventListener(
        "click",
        runCorrection,
      );
      d.querySelector("form").onsubmit = async (event) => {
        event.preventDefault();
        if (!(await prepareAdminOrderLocation())) return;
        const fields = new FormData(event.currentTarget);
        const amount = Number(String(amountText).replace(",", "."));
        if (!Number.isFinite(amount) || amount <= 0) {
          d.querySelector(".password-error").textContent =
            "Escribe un monto mayor que cero o elige un pago para corregir.";
          return;
        }
        if ((!editing || Number(editing.manual_amount) !== amount) && !isTenthSol(amountText)) {
          window.alert(tenthSolValidationMessage);
          return;
        }
        if (editing) {
          const item = activeOrder().items[editingIndex];
          clearAppliedPromotions(activeOrder());
          item.manual_amount = amount;
          item.concept = String(fields.get("concept") || "").trim();
          item.payment_method = method;
        } else {
          const current =
            activeOrder() ||
            (data.activeDraft = {
              location_id: currentLocationId(),
              items: [],
              note: "",
              showNotes: false,
            });
          clearAppliedPromotions(current);
          const variant = data.variants.find(
            (v) => v.product_id === product.id && v.is_active,
          );
          if (!variant) {
            d.querySelector(".password-error").textContent =
              "Falta configurar la variante de este movimiento.";
            return;
          }
          current.items.push({
            product_id: product.id,
            product_kind: product.product_kind,
            product_name: product.name,
            variant_id: variant.id,
            variant_name: variant.name,
            unit_price: amount,
            manual_amount: amount,
            concept: String(fields.get("concept") || "").trim(),
            payment_method: method,
            quantity: 1,
            addons: [],
          });
        }
        d.close();
        render();
        void persistIfOpen().then(() => refreshEligiblePromotions());
      };
    };
    // Carga los movimientos candidatos para una corrección.
    async function loadCorrectionCandidates() {
      if (!canCorrect) return;
      const active = activeOrder();
      const locationIds =
        isAdmin() && !active
          ? data.locations.map((location) => location.id)
          : [
              active?.location_id || state.locationId || currentLocationId(),
            ].filter(Boolean);
      if (!locationIds.length) {
        loadingCandidates = false;
        candidateError = "No hay una sede seleccionada para buscar pagos.";
        draw();
        return;
      }
      const results = await Promise.all(
        locationIds.map(async (locationId) => {
          const { data: rows, error } = await supabase.rpc(
            "get_correction_candidates",
            { p_location_id: locationId },
          );
          return { rows, error, locationId };
        }),
      );
      const failed = results.find((result) => result.error);
      loadingCandidates = false;
      if (failed)
        candidateError =
          failed.error.message || "No se pudieron buscar los pagos.";
      else
        candidates = results
          .flatMap((result) =>
            (result.rows || []).map((row) => ({
              ...row,
              location_name:
                byId(data.locations, result.locationId)?.name || "Sede",
            })),
          )
          .sort((a, b) => new Date(b.paid_at) - new Date(a.paid_at));
      draw();
    }
    // Aplica la corrección seleccionada a un movimiento.
    async function runCorrection() {
      const candidate = candidates.find(
        (x) => x.order_id === selectedCandidateId,
      );
      if (!candidate || saving) return;
      saving = true;
      draw();
      const { error } = await supabase.rpc("correct_paid_order", {
        p_order_id: candidate.order_id,
      });
      if (error) {
        saving = false;
        candidateError = error.message || "No se pudo corregir el pago.";
        draw();
        return;
      }
      if ((state.restaurantNeeds || []).includes("printing_systems"))
        await printTicket({ type: "payment_corrected", data: { order_id: candidate.order_id } });
      d.close();
      toast(`Pago de ${money(candidate.total)} marcado como erróneo.`);
      render();
      await refreshOpenOrders(false);
    }
    draw();
    document.body.appendChild(d);
    d.showModal();
    d.querySelector('[name="amount"]').focus();
    d.addEventListener("close", () => {
      d.remove();
      data.specialDialogBusy = false;
    });
    if (canCorrect) loadCorrectionCandidates();
  }

  // Muestra el diálogo para confirmar el pago del pedido.
  async function payDialog({ deliveryOrder = null, deliveryTaskId = null, onDeliveryPaid = null } = {}) {
    const order = deliveryOrder || activeOrder();
    if (!order?.items?.length) { toast("Agrega al menos un producto o movimiento."); return; }
    if (order.items.some((item) => item.promotion_part === "pending_product")) { toast("Agrega el producto configurado para completar la promoción o quita la promoción pendiente antes de registrar el pago."); return; }
    if (!deliveryOrder && !(await prepareAdminOrderLocation())) return;
    try { await requireOpenCash(order.location_id || currentLocationId()); }
    catch (error) { toast(explainOrderOperationError(error)); return; }
    try { await refreshPaymentMethods(); }
    catch (error) { toast(error.message || "No se pudieron cargar los métodos manuales."); return; }

    const locationId = order.location_id || currentLocationId();
    const methods = availableManualPaymentMethods(locationId).filter((item) => ["cash", "yape", "plin"].includes(item.key));
    const defaultMethod = methods.find((item) => item.key === "cash") || methods[0];
    if (!defaultMethod) { toast("Activa al menos un método manual para registrar el pago."); return; }
    let available = [];
    try {
      const { data: rows, error } = deliveryOrder
        ? await supabase.rpc("list_delivery_payment_incomes", { p_task_id: deliveryTaskId, p_location_id: locationId })
        : await supabase.rpc("list_unattached_cash_incomes", { p_location_id: locationId });
      if (error) throw error;
      available = Array.isArray(rows) ? rows : [];
    } catch (error) {
      toast(explainOrderOperationError(error) || "No se pudieron consultar los ingresos libres de Caja.");
      return;
    }

    const isSpecial = (item) => ["income", "expense"].includes(orderItemKind(item));
    const specialItems = order.items.filter((item) => isSpecial(item) && !isPromotionDiscount(item));
    const specialNet = specialItems.reduce((sum, item) => sum + (orderItemKind(item) === "expense" ? -1 : 1) * lineAmount(item), 0);
    const productTotal = orderTotal(order.items) - specialNet;
    const initialDiscount = order.items.filter(isPromotionDiscount).reduce((sum, item) => sum + lineAmount(item), 0);
    const amountDue = Math.max(0, productTotal);
    const transactionTime = (value) => new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", dateStyle: "short", timeStyle: "short" }).format(new Date(value));
    const selected = new Set();
    let allocations = amountDue > 0 ? [{ method: defaultMethod.key, amount: amountDue }] : [];
    const maxRefs = Math.max(0, 10 - specialItems.length);
    const requestOrder = order;
    const requestId = requestOrder.paymentRequestId || (requestOrder.paymentRequestId = crypto.randomUUID());
    let submittingPayment = false;
    const d = document.createElement("dialog");
    d.className = "password-dialog payment-dialog cash-order-payment-dialog";

    const selectedTotal = () => available.filter((tx) => selected.has(tx.id)).reduce((sum, tx) => sum + Number(tx.amount || 0), 0);
    const manualTotal = () => allocations.reduce((sum, row) => sum + Math.max(0, Number(row.amount) || 0), 0);
    const formatted = (value) => money(value);
    const draw = () => {
      const current = deliveryOrder || activeOrder();
      if (!current) { d.close(); return; }
      const currentSpecials = current.items.filter((item) => isSpecial(item) && !isPromotionDiscount(item));
      const currentNetSpecials = currentSpecials.reduce((sum, item) => sum + (orderItemKind(item) === "expense" ? -1 : 1) * lineAmount(item), 0);
      const currentProductTotal = orderTotal(current.items) - currentNetSpecials;
      const currentDiscount = current.items.filter(isPromotionDiscount).reduce((sum, item) => sum + lineAmount(item), 0);
      const currentDue = Math.max(0, currentProductTotal);
      const pickedTotal = selectedTotal();
      const remaining = currentDue - pickedTotal;
      const positiveAllocations = allocations.filter((row) => Number(row.amount) > 0);
      const refsCount = selected.size + positiveAllocations.length + currentSpecials.length;
      const settled = Math.round((pickedTotal + manualTotal() - currentDue) * 100) === 0;
      const valid = settled && remaining >= -0.001 && refsCount <= 10 && (currentDue <= 0 || refsCount > 0);
      d.innerHTML = `<form method="dialog"><div class="cash-payment-head"><div><div class="panel-title">Registrar pago</div><p class="meta">${deliveryOrder ? "Usa tus ingresos o los movimientos que Caja te compartió y completa el saldo con métodos manuales." : "Selecciona movimientos disponibles para esta sede y completa el saldo con métodos manuales."}</p></div><button type="button" class="dialog-close" data-cancel-payment aria-label="Cerrar">×</button></div>
        <div class="cash-payment-summary"><span>Total del pedido</span><strong>${formatted(orderTotal(current.items))}</strong>${currentDiscount ? `<span>Descuentos de promociones</span><strong>−${formatted(currentDiscount)}</strong>` : ""}<span>Ingreso o egreso incluido en el pedido</span><strong>${formatted(currentNetSpecials)}</strong></div>
        ${available.length ? `<section class="cash-available-list"><div class="cash-payment-section-title"><strong>Ingresos disponibles</strong><span>${selected.size}/${maxRefs} seleccionados</span></div><div class="cash-payment-scroll">${available.map((tx) => `<label class="cash-available-row"><input type="checkbox" data-cash-income="${esc(tx.id)}" ${selected.has(tx.id) ? "checked" : ""} ${!selected.has(tx.id) && selected.size >= maxRefs ? "disabled" : ""}><span class="cash-available-main"><strong>${esc(tx.payment_method_label || tx.payment_method_key)} · ${formatted(tx.amount)}</strong><small>${esc(transactionTime(tx.occurred_at))}${tx.operator_name_snapshot ? ` · ${esc(tx.operator_name_snapshot)}` : ""}${tx.shared_by_cashier ? ` · Compartido por ${esc(tx.shared_by_name || "Caja")}` : ""}${tx.note ? ` · ${esc(tx.note)}` : ""}${tx.provider_transaction_id ? ` · ID Culqi: ${esc(tx.provider_transaction_id)}` : ""}</small></span><span class="meta">${esc(tx.payment_mode === "automatic" ? "Automático" : "Manual")}</span></label>`).join("")}</div></section>` : `<section class="cash-available-list"><div class="cash-payment-section-title"><strong>Ingresos disponibles</strong></div><p class="meta cash-no-incomes">No hay ingresos libres en este turno. Puedes registrar el pago con métodos manuales.</p></section>`}
        ${remaining > 0.004 ? `<section class="cash-balance-section"><div class="cash-payment-section-title"><strong>Completar saldo</strong><span>${formatted(remaining)}</span></div><div class="cash-manual-allocations">${allocations.map((row, index) => `<div class="cash-manual-allocation"><select data-allocation-method="${index}" aria-label="Método manual">${methods.map((method) => `<option value="${esc(method.key)}" ${row.method === method.key ? "selected" : ""}>${esc(method.label)}</option>`).join("")}</select><label><span class="sr-only">Importe</span><input type="number" min="0" step="0.01" inputmode="decimal" data-allocation-amount="${index}" value="${Number(row.amount) > 0 ? Number(row.amount).toFixed(2) : ""}" placeholder="0.00"></label>${allocations.length > 1 ? `<button type="button" class="btn secondary cash-remove-allocation" data-remove-allocation="${index}" aria-label="Quitar método">×</button>` : ""}</div>`).join("")}</div><button type="button" class="btn secondary cash-add-allocation" data-add-allocation ${refsCount >= 10 ? "disabled" : ""}>＋ Agregar método</button></section>` : ""}
        ${currentSpecials.length ? `<section class="cash-special-note"><strong>Transacciones del pedido</strong><span>Las líneas Ingreso/Egreso se guardarán como transacciones separadas y también cuentan en el límite de diez.</span></section>` : ""}
        <div class="cash-payment-foot"><span>Transacciones anexadas <strong>${refsCount}/10</strong></span><span>Por completar <strong>${formatted(remaining)}</strong></span></div><p class="password-error payment-error" data-payment-error role="alert">${remaining < -0.004 ? "Los ingresos seleccionados superan el importe que debe cubrirse." : !settled ? "Distribuye el saldo completo entre los métodos manuales." : refsCount > 10 ? "Un pedido puede anexar como máximo diez transacciones." : ""}</p>
        <div class="dialog-actions"><button type="button" class="btn secondary" data-cancel-payment>Cancelar</button><button type="submit" class="btn primary" data-confirm-payment ${valid ? "" : "disabled"}>Registrar pago</button></div></form>`;
      d.querySelectorAll("[data-cancel-payment]").forEach((button) => button.addEventListener("click", () => d.close()));
      d.querySelectorAll("[data-cash-income]").forEach((input) => input.addEventListener("change", () => {
        if (input.checked) selected.add(input.dataset.cashIncome); else selected.delete(input.dataset.cashIncome);
        if (allocations.length === 1) allocations[0].amount = Math.max(0, currentDue - selectedTotal());
        draw();
      }));
      d.querySelectorAll("[data-allocation-method]").forEach((input) => input.addEventListener("change", () => {
        allocations[Number(input.dataset.allocationMethod)].method = input.value;
      }));
      d.querySelectorAll("[data-allocation-amount]").forEach((input) => input.addEventListener("input", () => {
        allocations[Number(input.dataset.allocationAmount)].amount = input.value === "" ? 0 : Number(input.value);
        const total = selectedTotal() + manualTotal();
        const payButton = d.querySelector("[data-confirm-payment]");
        const errorBox = d.querySelector("[data-payment-error]");
        const totalRefs = selected.size + allocations.filter((row) => Number(row.amount) > 0).length + currentSpecials.length;
        const matches = Math.round((total - currentDue) * 100) === 0;
        if (payButton) payButton.disabled = !matches || totalRefs > 10 || (currentDue > 0 && totalRefs === 0);
        if (errorBox) errorBox.textContent = matches ? (totalRefs > 10 ? "Un pedido puede anexar como máximo diez transacciones." : "") : total > currentDue ? "El pago supera el saldo del pedido." : "Distribuye el saldo completo entre los métodos manuales.";
        const due = d.querySelector(".cash-payment-foot span:last-child strong");
        if (due) due.textContent = formatted(currentDue - selectedTotal());
        const refs = d.querySelector(".cash-payment-foot span:first-child strong");
        if (refs) refs.textContent = `${totalRefs}/10`;
      }));
      d.querySelectorAll("[data-remove-allocation]").forEach((button) => button.addEventListener("click", () => {
        allocations.splice(Number(button.dataset.removeAllocation), 1); draw();
      }));
      d.querySelector("[data-add-allocation]")?.addEventListener("click", () => {
        if (selected.size + allocations.filter((row) => Number(row.amount) > 0).length + currentSpecials.length >= 10) return;
        allocations.push({ method: defaultMethod.key, amount: 0 }); draw();
      });
      d.querySelector("form").onsubmit = async (event) => {
        event.preventDefault();
        const button = d.querySelector("[data-confirm-payment]"), errorBox = d.querySelector("[data-payment-error]");
        submittingPayment = true;
        d.querySelectorAll("[data-cancel-payment]").forEach((cancelButton) => { cancelButton.disabled = true; });
        button.disabled = true; errorBox.textContent = "";
        try {
          const orderNow = deliveryOrder || activeOrder();
          if (!orderNow?.items?.length) throw new Error("Agrega al menos un producto o movimiento.");
          const currentSpecialNet = orderNow.items.filter((item) => isSpecial(item) && !isPromotionDiscount(item)).reduce((sum, item) => sum + (orderItemKind(item) === "expense" ? -1 : 1) * lineAmount(item), 0);
          const currentProductAmount = orderTotal(orderNow.items) - currentSpecialNet;
          const allocationsToSave = allocations.filter((row) => Number(row.amount) > 0).map((row) => ({ method_key: row.method, amount: Number(Number(row.amount).toFixed(2)) }));
          if (Math.round((selectedTotal() + allocationsToSave.reduce((sum, row) => sum + row.amount, 0) - currentProductAmount) * 100) !== 0) throw new Error("Distribuye exactamente el saldo del pedido.");
          const existingIds = [...selected];
          let result;
          let sourceOpenOrderId = deliveryOrder?.id || (isOpenOrder() ? data.activeOpen.id : null);
          if (!deliveryOrder && !sourceOpenOrderId && state.orderTableId && workspaces?.has("salon")) {
            const { data: openId, error: openError } = await supabase.rpc("create_open_order", {
              p_location_id: orderNow.location_id || currentLocationId(), p_note: orderNow.note || null, p_items: toRpcItems(orderNow.items),
            });
            if (openError) throw openError;
            data.activeOpen = { id: openId, location_id: orderNow.location_id || currentLocationId(), note: orderNow.note || "", items: orderNow.items, revision: 1, operator_name: state.user };
            const linked = await workspaces.linkOpenOrder(openId);
            if (!linked) {
              const { error: cancelError } = await supabase.rpc("cancel_open_order", { p_order_id: openId });
              if (cancelError) throw new Error("No se pudo reservar la mesa ni revertir el pedido temporal. Aparece en Pedidos abiertos; revísalo antes de continuar.");
              data.activeOpen = null;
              throw new Error("No se pudo reservar la mesa. El pago no se registró; inténtalo otra vez.");
            }
            sourceOpenOrderId = openId;
          }
          const sharedPaymentArgs = { p_existing_transaction_ids: existingIds, p_manual_allocations: allocationsToSave, p_request_id: requestId };
          if (deliveryOrder) {
            result = await supabase.rpc("pay_delivery_task_order_manual", { p_task_id: deliveryTaskId, p_order_id: deliveryOrder.id, p_expected_revision: deliveryOrder.revision, ...sharedPaymentArgs });
          } else if (isOpenOrder()) {
            const currentOpen = data.activeOpen;
            sourceOpenOrderId = currentOpen.id;
            if (state.orderTableId && workspaces?.has("salon")) {
              const linked = await workspaces.linkOpenOrder(currentOpen.id);
              if (!linked) throw new Error("No se pudo reservar la mesa. El pago no se registró; corrige el vínculo antes de continuar.");
            }
            const saveResult = await supabase.rpc("update_open_order", {
              p_order_id: currentOpen.id, p_expected_revision: currentOpen.revision, p_note: currentOpen.note || null, p_items: toRpcItems(orderNow.items),
            });
            if (saveResult.error) throw saveResult.error;
            currentOpen.revision = saveResult.data; currentOpen.items = orderNow.items;
            result = await supabase.rpc("pay_open_order_manual", { p_order_id: currentOpen.id, p_expected_revision: currentOpen.revision, ...sharedPaymentArgs });
          } else {
            result = await supabase.rpc("record_paid_order_manual", {
              p_location_id: orderNow.location_id || currentLocationId(), p_note: orderNow.note || null,
              p_items: toRpcItems(orderNow.items), ...sharedPaymentArgs,
            });
          }
          if (result.error) throw result.error;
          const paidOrderId = result.data?.order_id;
          const paidQueueOrder = { id: paidOrderId, kind: "paid", source_open_order_id: sourceOpenOrderId, location_id: orderNow.location_id || currentLocationId(), table_label: deliveryOrder ? null : state.orderTableLabel, note: orderNow.note || "", items: toWorkspaceItems(orderNow.items) };
          let paidQueueWritten = false;
          if (paidOrderId && workspaces?.has("kitchen") && (state.restaurantSettings?.kitchen_entry_mode === "paid" || !sourceOpenOrderId)) paidQueueWritten = await workspaces.enqueueOrder("kitchen", paidQueueOrder) || paidQueueWritten;
          if (!deliveryOrder && paidOrderId && !workspaces?.has("kitchen") && workspaces?.has("salon") && (state.restaurantSettings?.salon_entry_mode === "paid" || !sourceOpenOrderId)) paidQueueWritten = await workspaces.enqueueOrder("salon", paidQueueOrder) || paidQueueWritten;
          if (!deliveryOrder && sourceOpenOrderId && workspaces?.has("salon") && (paidQueueWritten || await workspaces.hasOpenOrderQueue(sourceOpenOrderId) || !paidQueueOrder.items.length)) await workspaces.clearOpenOrderTable(sourceOpenOrderId);
          d.close();
          if (deliveryOrder) await onDeliveryPaid?.();
          else {
            data.activeDraft = null; data.activeOpen = null; data.promotionCouponCode = ""; state.orderTableId = null; state.orderTableLabel = "";
            await refreshOpenOrders(false); render();
          }
          if (paidOrderId && (state.restaurantNeeds || []).includes("printing_systems"))
            await printTicket({ type: "paid_order_created", data: { order_id: paidOrderId, table_label: paidQueueOrder.table_label || null, source_open_order_id: sourceOpenOrderId || null, open_order: sourceOpenOrderId ? { id: sourceOpenOrderId, location_id: paidQueueOrder.location_id || null, table_label: paidQueueOrder.table_label || null, note: paidQueueOrder.note || "", status: "open", items: paidQueueOrder.items } : null } });
          else toast("Pago registrado correctamente.");
        } catch (error) {
          submittingPayment = false;
          d.querySelectorAll("[data-cancel-payment]").forEach((cancelButton) => { cancelButton.disabled = false; });
          button.disabled = false;
          const message = String(error?.message || "");
          const translated = message.includes("cash_transaction_unavailable") ? "Uno de los ingresos seleccionados ya fue anexado o dejó de estar disponible. Actualiza la lista y vuelve a intentar."
            : message.includes("payment_request_conflict") ? "Este intento de pago ya se procesó con otros datos. Actualiza el pedido antes de volver a cobrarlo."
            : message.includes("cash_payment_total_mismatch") ? "El importe seleccionado y el saldo manual deben completar exactamente el subtotal del pedido."
              : message.includes("cash_order_transaction_total_mismatch") ? "El neto de las transacciones no coincide con el total del pedido. No se registró el pago; revisa las líneas Ingreso/Egreso."
              : message.includes("cash_order_transaction_limit") ? "Un pedido puede anexar como máximo diez transacciones, contando Ingreso y Egreso."
                : message.includes("cash_manual_method_disabled") ? "Uno de los métodos manuales ya no está habilitado. Actualiza Configuración y vuelve a intentar."
                  : message.includes("cash_manual_method_unavailable_at_location") ? "Uno de los métodos manuales no está habilitado para esta sede. Actualiza Configuración y vuelve a intentar."
                  : explainOrderOperationError(error) || "No se pudo registrar el pago. Inténtalo otra vez.";
          errorBox.textContent = translated;
          if (error?.code === "40001") { errorBox.textContent = "El pedido cambió mientras registrabas el pago. Se actualizará; vuelve a intentarlo."; await refreshActiveOpenOrder(true); }
        }
      };
    };
    d.addEventListener("cancel", (event) => {
      if (submittingPayment) event.preventDefault();
    });
    draw(); document.body.appendChild(d); d.showModal(); d.addEventListener("close", () => d.remove());
  }
  function showPrinterResultDialog({ title, message, success = false }) {
    const dialog = document.createElement("dialog");
    dialog.className = "printer-result-dialog";
    dialog.setAttribute("aria-labelledby", "printer-result-title");
    dialog.setAttribute("aria-describedby", "printer-result-message");

    const content = document.createElement("div");
    content.className = "printer-result-dialog__content";
    const icon = document.createElement("div");
    icon.className = `printer-result-dialog__icon${success ? " is-success" : " is-error"}`;
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = success ? "✓" : "!";
    const heading = document.createElement("h2");
    heading.id = "printer-result-title";
    heading.textContent = title;
    const description = document.createElement("p");
    description.id = "printer-result-message";
    description.textContent = message;
    const accept = document.createElement("button");
    accept.type = "button";
    accept.className = "btn primary printer-result-dialog__accept";
    accept.textContent = "Aceptar";

    content.append(icon, heading, description, accept);
    dialog.append(content);
    document.body.append(dialog);

    const dismiss = () => {
      if (dialog.open) dialog.close();
    };
    accept.addEventListener("click", dismiss);
    dialog.addEventListener("cancel", (event) => event.preventDefault());
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) event.preventDefault();
    });
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.showModal();
    accept.focus();
  }

  async function printTicket(eventOrId, options = {}) {
    const event = typeof eventOrId === "string"
      ? { type: options.paymentJustRegistered ? "paid_order_created" : "manual_reprint", data: { order_id: eventOrId } }
      : eventOrId;
    const eventKey = event?.type || event?.event_key;
    const payload = { ...(event?.data || event?.payload || {}) };
    if (!eventKey) throw new Error("printTicket requiere un tipo de evento.");
    if (!supabase) throw new Error("No hay conexión con la base de datos.");
    payload.occurred_at ||= new Date().toISOString();
    payload.note = stripCustomerDniMarker(payload.note);
    for (const key of ["order", "open_order", "paid_order"]) {
      if (payload[key]?.note) payload[key].note = stripCustomerDniMarker(payload[key].note);
    }
    try {
      if (payload.order_id && ["paid_order_created", "payment_corrected", "manual_reprint"].includes(eventKey)) {
        const [
          { data: order, error: orderError },
          { data: items, error: itemsError },
          { data: customerDocument, error: customerDocumentError },
        ] = await Promise.all([
          supabase.from("orders").select("*").eq("id", payload.order_id).single(),
          supabase.from("order_items").select("*").eq("order_id", payload.order_id).order("created_at"),
          supabase.from("order_customer_documents").select("customer_ruc")
            .eq("order_id", payload.order_id).maybeSingle(),
        ]);
        if (orderError) throw orderError;
        if (itemsError) throw itemsError;
        if (customerDocumentError) throw customerDocumentError;
        const itemIds = (items || []).map((item) => item.id);
        let addons = [];
        if (itemIds.length) {
          const { data, error } = await supabase.from("order_item_addons")
            .select("order_item_id,addon_name_snapshot,quantity,unit_price,line_total")
            .in("order_item_id", itemIds);
          if (error) throw error;
          addons = data || [];
        }
        let locationName = null;
        if (order.location_id) {
          const { data } = await supabase.from("locations").select("name").eq("id", order.location_id).maybeSingle();
          locationName = data?.name || null;
        }
        payload.order = {
          id: order.id, created_at: order.created_at, paid_at: order.paid_at,
          table_label: payload.table_label || order.table_label || null, location: locationName,
          operator: order.operator_name_snapshot, note: order.note, status: order.status,
          total: order.total, payment_amounts: order.payment_amounts,
          payment_method_keys: order.payment_method_keys,
          customer_ruc: customerDocument?.customer_ruc || null,
        };
        payload.items = (items || []).map((item) => ({
          name: item.product_name_snapshot, variant: item.variant_name_snapshot,
          kind: item.line_kind, quantity: item.quantity, unit_price: item.unit_price,
          line_total: item.line_total, concept: item.concept,
          addons: addons.filter((addon) => addon.order_item_id === item.id).map((addon) => ({
            name: addon.addon_name_snapshot, quantity: addon.quantity,
            unit_price: addon.unit_price, line_total: addon.line_total,
          })),
        }));
        payload.schema_version = 1;
      }
      if (!payload.order && payload.order_id) {
        payload.order = {
          id: payload.order_id,
          created_at: payload.occurred_at,
          table_label: payload.table_label || null,
          location: payload.location_name || null,
          note: payload.note || null,
          status: eventKey.startsWith("open_order_") ? "open" : null,
        };
      }
      if (!payload.order && payload.source_order_id) {
        payload.order = {
          id: payload.source_order_id,
          table_label: payload.table_label || null,
          location: payload.location_name || null,
          note: payload.note || null,
        };
      }
      if (["paid_order_created", "payment_corrected", "manual_reprint"].includes(eventKey) && payload.order)
        payload.paid_order = { ...payload.order, items: payload.items || [] };
      if (["open_order_created", "open_order_updated"].includes(eventKey) && payload.order)
        payload.open_order ||= { ...payload.order, items: payload.items || [] };
      let eventId = options.eventId;
      const stableObjectId = payload.queue_entry_id || payload.order_id || payload.source_order_id;
      const stableRevision = payload.revision || payload.payment_id || payload.correction_id;
      const shouldDeduplicate = eventKey !== "manual_reprint"
        && stableObjectId
        && (eventKey !== "open_order_updated" || stableRevision)
        && (eventKey !== "payment_corrected" || stableRevision);
      if (!eventId && shouldDeduplicate && globalThis.crypto?.subtle) {
        const identity = `${eventKey}:${stableObjectId}:${stableRevision || ""}`;
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity)));
        digest[6] = (digest[6] & 0x0f) | 0x50;
        digest[8] = (digest[8] & 0x3f) | 0x80;
        const hex = [...digest.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
        eventId = `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
      }
      const { data, error } = await supabase.rpc("enqueue_print_event", {
        p_event_key: eventKey,
        p_payload: payload,
        p_event_id: eventId || crypto.randomUUID(),
      });
      if (error) throw error;
      const result = Array.isArray(data) ? data[0] : data;
      if (result?.status === "no_matching_flow") {
        if (eventKey === "manual_reprint") toast("No hay un flujo de impresión activo para reimpresiones.");
        return false;
      }
      if (result?.status === "queued") {
        toast("Evento enviado al flujo de impresión.");
        return result;
      }
      if (result?.status === "duplicate") {
        toast("Este evento ya estaba en la cola de impresión.");
        return result;
      }
      toast(`${result?.queued || 0} trabajo${result?.queued === 1 ? "" : "s"} de impresión registrado${result?.queued === 1 ? "" : "s"}.`);
      return result;
    } catch (error) {
      showPrinterResultDialog({
        title: "No se pudo enviar a impresión",
        message: error?.message || "Ocurrió un error al crear el trabajo de impresión.",
      });
      return false;
    }
  }

  // Convierte las líneas del pedido al formato de la función RPC.
  function toRpcItems(items) {
    return items.map((item) => {
      const promotion = isPromotionLine(item) ? {
        promotion_id: item.promotion_id,
        promotion_part: item.promotion_part,
        promotion_claim_id: item.promotion_claim_id,
        promotion_coupon_code: item.promotion_coupon_code || null,
        authorized_by_admin: item.authorized_by_admin || null,
      } : {};
      const concept = isPromotionLine(item)
        ? `__BNW_PROMO__${JSON.stringify({ promotion_id: item.promotion_id, claim_id: item.promotion_claim_id, part: item.promotion_part, coupon_code: item.promotion_coupon_code || null, source_open_order_id: item.source_open_order_id || data.activeOpen?.id || null, addons: (item.addons || []).map((x) => ({ addon_id: x.addon_id, quantity: Number(x.quantity || 1) })) })}`
        : item.concept;
      return {
        product_id: item.product_id,
        variant_id: item.variant_id,
        quantity: Number(item.quantity || 1),
        addons: (item.addons || []).map((x) => ({ addon_id: x.addon_id, quantity: Number(x.quantity || 1) })),
        manual_amount: item.manual_amount,
        payment_method: item.payment_method,
        concept,
        ...promotion,
      };
    });
  }

  // Enriches kitchen/salon snapshots with names from the loaded catalog.
  function toWorkspaceItems(items = []) {
    return (items || []).flatMap((item) => {
      if (item.promotion_part === "pending_product") return [];
      const product = byId(data.products, item.product_id);
      const variant = byId(data.variants, item.variant_id);
      const kind = item.product_kind || item.line_kind || product?.product_kind;
      if (kind === "income" || kind === "expense") return [];
      return [{
        ...item,
        product_name: item.product_name || item.product_name_snapshot || item.name || product?.name || "Producto",
        variant_name: item.variant_name || item.variant_name_snapshot || variant?.name || "",
        unit_price: Number(item.unit_price ?? item.price ?? variant?.price ?? 0),
        addons: (item.addons || []).map((addon) => {
          const catalogAddon = byId(data.addons, addon.addon_id);
          return {
            ...addon,
            name: addon.name || addon.addon_name_snapshot || catalogAddon?.name || "Agregado",
            price: Number(addon.price ?? addon.unit_price ?? catalogAddon?.price ?? 0),
          };
        }),
      }];
    });
  }

  // Publica el borrador actual como un pedido abierto.
  async function publishDraft() {
    if (!data.activeDraft || !data.activeDraft.items.length) {
      toast("Agrega al menos un producto antes de registrar el pedido.");
      return;
    }
    const draft = data.activeDraft;
    const locationId = draft.location_id || currentLocationId();
    if (!(await prepareAdminOrderLocation())) return;
    try { await requireOpenCash(locationId); }
    catch (error) { toast(explainOrderOperationError(error)); return; }
    const arbitraryClaims = [...new Map(draft.items
      .filter((item) => isPromotionLine(item) && (byId(data.promotionDefinitions, item.promotion_id)?.rule?.conditions || []).some((condition) => condition.type === "arbitrary"))
      .map((item) => [item.promotion_claim_id, { promotionId: item.promotion_id, claimId: item.promotion_claim_id }])).values()];
    let id;
    if (arbitraryClaims.length) {
      if (!isAdmin()) { toast("Solo un administrador puede autorizar una promoción arbitraria."); return; }
      if (Date.now() - Number(data.pendingArbitraryAuthorizationAt || 0) > 150000) {
        if (!(await requestArbitraryPromotionPassword("Promociones arbitrarias del pedido"))) return;
        data.pendingArbitraryAuthorizationAt = Date.now();
      }
      const baseItems = draft.items.filter((item) => !isPromotionLine(item));
      if (!baseItems.length) {
        toast("Agrega primero los productos base del pedido para registrar la promoción arbitraria.");
        return;
      }
      const { data: createdId, error: createError } = await supabase.rpc("create_open_order", {
        p_location_id: locationId,
        p_note: draft.note || null,
        p_items: toRpcItems(baseItems),
      });
      if (createError) { toast(explainOrderOperationError(createError)); return; }
      id = createdId;
      data.activeOpen = { id, location_id: locationId, note: draft.note || "", items: baseItems, revision: 1, operator_name: state.user };
      for (const claim of arbitraryClaims) {
        const { error: authorizationError } = await supabase.rpc("catalog_authorize_arbitrary_promotion", {
          p_open_order_id: id,
          p_promotion_id: claim.promotionId,
          p_claim_id: claim.claimId,
        });
        if (authorizationError) {
          await supabase.rpc("cancel_open_order", { p_order_id: id });
          data.activeOpen = null;
          toast(explainOrderOperationError(authorizationError));
          return;
        }
      }
      const { data: revision, error: updateError } = await supabase.rpc("update_open_order", {
        p_order_id: id,
        p_expected_revision: 1,
        p_note: draft.note || null,
        p_items: toRpcItems(draft.items),
      });
      if (updateError) {
        const { error: cancelError } = await supabase.rpc("cancel_open_order", { p_order_id: id });
        data.activeOpen = null;
        if (cancelError) await refreshOpenOrders(false);
        toast(explainOrderOperationError(updateError));
        return;
      }
      data.activeOpen.items = draft.items;
      data.activeOpen.revision = Number(revision);
    } else {
      const { data: createdId, error } = await supabase.rpc("create_open_order", {
        p_location_id: locationId,
        p_note: draft.note || null,
        p_items: toRpcItems(draft.items),
      });
      if (error) {
        toast(explainOrderOperationError(error));
        return;
      }
      id = createdId;
      data.activeOpen = {
        id,
        location_id: locationId,
        note: draft.note || "",
        items: toRpcItems(draft.items),
        revision: 1,
        operator_name: state.user,
      };
    }
    if (state.orderTableId && workspaces?.has("salon")) {
      const linked = await workspaces.linkOpenOrder(id);
      if (!linked) {
        const { error: cancelError } = await supabase.rpc("cancel_open_order", { p_order_id: id });
        if (cancelError) {
          data.activeOpen = null;
          await refreshOpenOrders(false);
          toast("No se vinculó la mesa y no se pudo revertir el pedido temporal. Revísalo en Pedidos abiertos.");
        } else {
          data.activeOpen = null;
          await refreshOpenOrders(false);
          toast("No se pudo reservar la mesa. El pedido sigue como borrador.");
        }
        return;
      }
    }
    if ((state.restaurantNeeds || []).includes("printing_systems"))
      await printTicket({ type: "open_order_created", data: { order_id: id, location_id: data.activeOpen.location_id, table_label: state.orderTableLabel, note: data.activeOpen.note, items: toWorkspaceItems(data.activeDraft.items) } });
    if (workspaces?.has("kitchen") && state.restaurantSettings?.kitchen_entry_mode === "open") await workspaces.enqueueOrder("kitchen", { id, kind: "open", location_id: data.activeOpen.location_id, table_label: state.orderTableLabel, note: data.activeOpen.note, items: toWorkspaceItems(data.activeDraft?.items || []) });
    if (!workspaces?.has("kitchen") && workspaces?.has("salon") && state.restaurantSettings?.salon_entry_mode === "open") await workspaces.enqueueOrder("salon", { id, kind: "open", location_id: data.activeOpen.location_id, table_label: state.orderTableLabel, note: data.activeOpen.note, items: toWorkspaceItems(data.activeOpen.items || []) });
    data.activeDraft = null;
    data.pendingArbitraryAuthorizationAt = 0;
    data.promotionCouponCode = "";
    await refreshOpenOrders(false);
    await refreshEligiblePromotions(false);
    render();
    toast("Pedido publicado para el equipo.");
  }

  // Guarda los cambios del pedido abierto cuando corresponde.
  async function persistIfOpen() {
    if (!data.activeOpen || !supabase) return;
    if (data.saveBusy) {
      data.saveQueued = true;
      return;
    }
    data.saveBusy = true;
    try {
      do {
        data.saveQueued = false;
        const current = data.activeOpen;
        if (!current) break;
        const { data: revision, error } = await supabase.rpc(
          "update_open_order",
          {
            p_order_id: current.id,
            p_expected_revision: current.revision,
            p_note: current.note || null,
            p_items: toRpcItems(current.items),
          },
        );
        if (error) {
          toast(
            error.code === "40001"
              ? "Otra persona modificó este pedido; se cargará la versión más reciente."
              : explainOrderOperationError(error),
          );
          await refreshActiveOpenOrder(false);
        return false;
        }
        current.revision = Number(revision);
        if ((state.restaurantNeeds || []).includes("printing_systems"))
          await printTicket({ type: "open_order_updated", data: { order_id: current.id, revision: current.revision, location_id: current.location_id, table_label: state.orderTableLabel, note: current.note, items: toWorkspaceItems(current.items) } });
        if (workspaces?.has("kitchen") && state.restaurantSettings?.kitchen_entry_mode === "open") await workspaces.enqueueOrder("kitchen", { id: current.id, kind: "open", location_id: current.location_id, table_label: state.orderTableLabel, note: current.note, items: toWorkspaceItems(current.items) });
        if (!workspaces?.has("kitchen") && workspaces?.has("salon") && state.restaurantSettings?.salon_entry_mode === "open") await workspaces.enqueueOrder("salon", { id: current.id, kind: "open", location_id: current.location_id, table_label: state.orderTableLabel, note: current.note, items: toWorkspaceItems(current.items) });
      } while (data.saveQueued);
    } finally {
      data.saveBusy = false;
    }
    render();
    return true;
  }

  // Abre y carga un pedido existente.
  async function openOrder(id) {
    if (data.activeDraft) {
      toast(
        "No puedes abrir otro pedido hasta publicar o cancelar el borrador actual.",
      );
      return;
    }
    if (data.activeOpen?.id === id) {
      data.activeOpen = null;
      state.orderTableId = null;
      state.orderTableLabel = "";
      render();
      return;
    }
    const order = data.openOrders.find((x) => x.order_id === id);
    if (!order) return;
    if (isAdmin()) {
      let running;
      try { running = await refreshRunningShiftLocations(true); }
      catch { toast("No se pudieron comprobar los turnos activos. Inténtalo otra vez."); return; }
      if (!running.includes(order.location_id)) {
        toast("Solo puedes trabajar con pedidos de sedes que tengan un turno corriendo.");
        return;
      }
    }
    data.activeOpen = {
      id: order.order_id,
      location_id: order.location_id,
      note: order.note || "",
      items: order.items || [],
      revision: order.revision,
      operator_name: order.operator_name,
    };
    data.promotionCouponCode = null;
    await workspaces?.getOpenOrderTable(id);
    await refreshEligiblePromotions(false);
    data.orderLocationId = order.location_id;
    data.openFilterLocationId = isAdmin()
      ? data.openFilterLocationId
      : order.location_id;
    render();
  }

  // Modifica la cantidad o elimina una línea del pedido.
  async function alterLine(index, action) {
    if (!(await prepareAdminOrderLocation())) return;
    const order = activeOrder();
    if (!order) return;
    let item = order.items[index];
    if (!item) return;
    if (isPromotionLine(item)) return;
    if (action === "inc" && Number(item.quantity || 1) >= 15) { toast("Cada producto admite como máximo 15 unidades."); return; }
    if (action === "inc" && orderProductUnits(order.items || []) >= 35) { toast("El pedido admite como máximo 35 unidades de productos."); return; }
    clearAppliedPromotions(order);
    index = order.items.indexOf(item);
    if (action === "inc") {
      item.quantity = Number(item.quantity || 1) + 1;
    }
    if (action === "dec") {
      item.quantity = Number(item.quantity || 1) - 1;
      if (item.quantity < 1) order.items.splice(index, 1);
    }
    if (action === "remove") order.items.splice(index, 1);
    render();
    void persistIfOpen().then(() => refreshEligiblePromotions());
  }

  // Cancela el borrador de pedido actual.
  async function cancelDraft() {
    if (!data.activeDraft) return;
    if (
      !(await confirmInApp(
        "Cancelar borrador",
        "Se perderán los cambios de este pedido.",
        "Cancelar borrador",
      ))
    )
      return;
    data.activeDraft = null;
    data.promotionCouponCode = "";
    data.pendingArbitraryAuthorizationAt = 0;
    data.eligiblePromotions = [];
    state.orderTableId = null;
    state.orderTableLabel = "";
    render();
  }

  // Cancela el pedido abierto actual.
  async function cancelOpenOrder() {
    if (!data.activeOpen) return;
    if (
      !(await confirmInApp(
        "Cancelar pedido abierto",
        "Este pedido dejará de estar disponible para todo el equipo.",
        "Cancelar pedido",
      ))
    )
      return;
    const { error } = await supabase.rpc("cancel_open_order", {
      p_order_id: data.activeOpen.id,
    });
    if (error) {
      toast(error.message || "No se pudo cancelar el pedido.");
      return;
    }
    await workspaces?.cancelOrder(data.activeOpen.id, "open");
    data.activeOpen = null;
    data.promotionCouponCode = "";
    state.orderTableId = null; state.orderTableLabel = "";
    await refreshOpenOrders(false);
    render();
    toast("Pedido cancelado.");
  }

  // Genera la vista de administración del catálogo.
  function renderCatalog() {
    syncCatalogFeatureState();
    if (!data.loaded && data.loading)
      return '<section class="page-head"><div><div class="eyebrow">Administración</div><h1>Catálogo</h1></div></section><div class="panel"><div class="empty">Cargando catálogo…</div></div>';
    if (data.error && !data.loaded)
      return `<section class="page-head"><div><div class="eyebrow">Administración</div><h1>Catálogo</h1></div></section><div class="panel"><div class="empty">${esc(data.error)}</div></div>`;
    const tabs = [
      ["products", "Productos"],
      ["categories", "Categorías"],
      ["tags", "Etiquetas"],
      ...(catalogFeatureEnabled("catalog_addons_enabled")
        ? [["addons", "Agregados"]]
        : []),
      ...(catalogFeatureEnabled("catalog_promotions_enabled")
        ? [["promotions", "Promociones"]]
        : []),
    ];
    if (!tabs.some(([id]) => id === data.catalogTab))
      data.catalogTab = "products";
    let body = "";
    if (data.catalogTab === "products") {
      const products = ranked(
        data.products.filter((p) => p.product_kind === "standard"),
        data.productQuery,
      );
      body = `<div class="panel-head"><div class="panel-title">Productos</div><input class="search catalog-search" id="product-admin-search" placeholder="Buscar producto" value="${esc(data.productQuery)}">${isAdmin() ? '<button class="btn primary" data-new-product>＋ Crear producto</button>' : ""}</div><div class="catalog-list">${products.map((p) => { const variants = variantsForEditor(p.id); return `<div class="catalog-row"><div><strong>${esc(p.name)}</strong><div class="meta">${p.is_active ? "Disponible" : "Fuera de stock"} · ${variants.length} variantes</div>${!isAdmin() ? `<div class="catalog-variant-stock-list">${variants.map((variant) => `<div class="catalog-variant-stock-row"><span>${esc(variant.name)} · ${money(variant.price)} · ${variant.is_active ? "Disponible" : "Fuera de stock"}</span><button class="rowaction danger-action" data-toggle-variant="${esc(variant.id)}">${variant.is_active ? "Marcar fuera de stock" : "Marcar disponible"}</button></div>`).join("")}</div>` : ""}</div><div class="catalog-actions">${isAdmin() ? `<button class="rowaction" data-edit-product="${esc(p.id)}">Editar</button>` : `<button class="rowaction" data-classify-product="${esc(p.id)}">Clasificar</button>`}<button class="rowaction danger-action" data-toggle-product="${esc(p.id)}">${p.is_active ? "Marcar fuera de stock" : "Marcar disponible"}</button>${isAdmin() ? `<button class="rowaction danger-action" data-delete-product="${esc(p.id)}">Eliminar</button>` : ""}</div></div>`; }).join("") || '<div class="empty">No hay productos.</div>'}</div>`;
    } else if (data.catalogTab === "categories") {
      const list = ranked(data.categories, data.categoryQuery);
      body = `<div class="panel-head"><div class="panel-title">Categorías</div><input class="search catalog-search" id="category-admin-search" placeholder="Buscar categoría" value="${esc(data.categoryQuery)}">${canManageCatalogClassification() ? '<button class="btn primary" data-new-category>＋ Crear categoría</button>' : ""}</div><div class="catalog-list">${list.map((x) => `<div class="catalog-row"><div><strong>${esc(x.name)}</strong><div class="meta">${data.groups.includes(x.id) ? "Grupo de categorías" : "Categoría"} · ${productCatsByCategory(x.id).length} productos</div></div>${canManageCatalogClassification() ? `<div class="catalog-actions"><button class="rowaction" data-edit-category="${esc(x.id)}">Editar</button><button class="rowaction danger-action" data-delete-category="${esc(x.id)}">Eliminar</button></div>` : ""}</div>`).join("") || '<div class="empty">No hay categorías.</div>'}</div>`;
    } else if (data.catalogTab === "tags") {
      const list = ranked(data.tags, data.tagQuery);
      body = `<div class="panel-head"><div class="panel-title">Etiquetas</div><input class="search catalog-search" id="tag-admin-search" placeholder="Buscar etiqueta" value="${esc(data.tagQuery)}">${canManageCatalogClassification() ? '<button class="btn primary" data-new-tag>＋ Crear etiqueta</button>' : ""}</div><div class="catalog-list">${list.map((x) => `<div class="catalog-row"><div><strong>${esc(x.name)}</strong><div class="meta">${data.productTags.filter((p) => p.tag_id === x.id).length} productos</div></div>${canManageCatalogClassification() ? `<div class="catalog-actions"><button class="rowaction" data-edit-tag="${esc(x.id)}">Editar</button><button class="rowaction danger-action" data-delete-tag="${esc(x.id)}">Eliminar</button></div>` : ""}</div>`).join("") || '<div class="empty">No hay etiquetas.</div>'}</div>`;
    } else if (data.catalogTab === "addons") {
      const list = ranked(data.addons, data.addonQuery);
      body = `<div class="panel-head"><div class="panel-title">Agregados</div><input class="search catalog-search" id="addon-admin-search" placeholder="Buscar agregado" value="${esc(data.addonQuery)}">${isAdmin() ? '<button class="btn primary" data-new-addon-global>＋ Crear agregado</button>' : ""}</div><div class="catalog-list">${list.map((x) => `<div class="catalog-row"><div><strong>${esc(x.name)}</strong><div class="meta">${money(x.price)} · ${x.is_active ? "Disponible" : "Fuera de stock"} · ${data.productAddons.filter((p) => p.addon_id === x.id).length} productos</div></div><div class="catalog-actions">${isAdmin() ? `<button class="rowaction" data-edit-addon="${esc(x.id)}">Editar</button>` : ""}<button class="rowaction danger-action" data-toggle-addon="${esc(x.id)}">${x.is_active ? "Marcar fuera de stock" : "Marcar disponible"}</button>${isAdmin() ? `<button class="rowaction danger-action" data-delete-addon="${esc(x.id)}">Eliminar</button>` : ""}</div></div>`).join("") || '<div class="empty">No hay agregados.</div>'}</div>`;
    } else if (data.catalogTab === "promotions") {
      const promos = [...data.promotionDefinitions].sort((a, b) => a.name.localeCompare(b.name, "es"));
      const codes = [...data.promotionCodes].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
      const tabs = [["promotions", "Promociones"], ["codes", "Código de Promoción"]];
      if (!tabs.some(([id]) => id === data.promotionSubtab)) data.promotionSubtab = "promotions";
      const limitOptions = [1, 2, 3, 4, 5, 6];
      const promotionContent = data.promotionSubtab === "codes"
        ? `<section class="promotion-workspace-section"><div class="promotion-section-heading"><div><div class="panel-title">Código de Promoción</div><p class="meta">Escribe un código alfanumérico. Se puede pausar dentro de su periodo; su nombre y fechas quedan fijos.</p></div>${isAdmin() ? '<button type="button" class="btn secondary" data-new-promotion-code>＋ Generar código de promoción</button>' : ""}</div><div class="catalog-list">${codes.map((code) => { const now = Date.now(); const inPeriod = now >= Date.parse(code.starts_at) && now < Date.parse(code.ends_at); const stateLabel = !code.active ? "Pausado" : inPeriod ? "Activo" : Date.now() < Date.parse(code.starts_at) ? "Programado" : "Vencido"; return `<article class="catalog-row promotion-code-row"><div><strong>${esc(code.name)}</strong><div class="promotion-code-value">${esc(code.code)}</div><div class="meta">Desde ${esc(new Date(code.starts_at).toLocaleString("es-PE"))} · Caduca ${esc(new Date(code.ends_at).toLocaleString("es-PE"))} · ${stateLabel}</div></div>${isAdmin() && inPeriod ? `<div class="catalog-actions"><button type="button" class="rowaction" data-toggle-promotion-code="${esc(code.id)}" data-active="${Boolean(code.active)}">${code.active ? "Pausar" : "Activar"}</button></div>` : ""}</article>`; }).join("") || '<div class="empty">No hay códigos de promoción vigentes o programados.</div>'}</div></section>`
        : `<section class="promotion-workspace-section"><div class="promotion-limit-card"><div><strong>Máximo de promociones por pedido</strong><p class="meta">El límite global se aplica aunque una promoción permita más usos.</p></div><div class="promotion-limit-control" role="group" aria-label="Máximo de promociones por pedido">${limitOptions.map((value) => `<button type="button" data-promotion-limit="${value}" class="${Number(data.promotionLimit) === value ? "active" : ""}" aria-pressed="${Number(data.promotionLimit) === value}">${value === 6 ? "Ilimitado" : value}</button>`).join("")}</div></div><div class="catalog-list">${promos.map((promo) => { const invalid = promotionInvalidReason(promo); const stateLabel = invalid ? `Invalidada · ${promotionInvalidLabel(invalid)}` : promo.enabled === false ? "Inactiva · revisar" : "Disponible"; const recoveryHint = invalid ? promotionInvalidationHint(promo, invalid) : promo.enabled === false ? "Este registro conserva un estado inactivo anterior. Comprueba sus condiciones y guarda una edición para volver a habilitarlo." : ""; return `<article class="catalog-row promotion-definition-row"><div class="promotion-definition-copy"><div class="promotion-definition-title"><strong>${esc(promo.name)}</strong><span class="promotion-state ${invalid ? "invalid" : promo.enabled === false ? "invalid" : "active"}">${esc(stateLabel)}</span></div><div class="meta">${esc(promotionConditionSummary(promo.rule))} · Máximo ${promo.max_claims_per_order} ${Number(promo.max_claims_per_order) === 1 ? "uso" : "usos"} por pedido</div><p class="promotion-note">${esc(promo.note || "No hay aclaraciones puntuales")}</p>${recoveryHint ? `<p class="promotion-invalid-notice">${esc(recoveryHint)}</p>` : ""}</div><div class="catalog-actions"><button type="button" class="rowaction" data-view-promotion-detail="${esc(promo.id)}">Ver detalle</button>${isAdmin() ? `${!invalid ? `<button type="button" class="rowaction" data-edit-promotion-definition="${esc(promo.id)}">Editar</button>` : ""}<button type="button" class="rowaction danger-action" data-delete-promotion-definition="${esc(promo.id)}">Eliminar</button>` : ""}</div></article>`; }).join("") || '<div class="empty">Aún no hay promociones.</div>'}${isAdmin() ? '<button type="button" class="promotion-add-placeholder" data-new-promotion>＋ Agregar promoción</button>' : ""}</div></section>`;
      body = `<div class="promotion-workspace"><div class="promotion-subtabs" role="tablist" aria-label="Secciones de promociones">${tabs.map(([id, label]) => `<button type="button" class="catalog-tab ${data.promotionSubtab === id ? "active" : ""}" role="tab" aria-selected="${data.promotionSubtab === id}" data-promotion-subtab="${id}">${label}</button>`).join("")}</div>${promotionContent}</div>`;
    }
    return `<section class="page-head"><div><div class="eyebrow">Administración</div><h1>Administrar catálogo</h1></div></section><div class="catalog-tabs">${tabs.map(([id, label]) => `<button class="catalog-tab ${data.catalogTab === id ? "active" : ""}" data-catalog-tab="${id}">${label}</button>`).join("")}</div><section class="panel catalog-panel">${body}</section>`;
  }

  function openPromotionEditor(existing = null) {
    if (!isAdmin() || !catalogFeatureEnabled("catalog_promotions_enabled")) return;
    if (existing && promotionInvalidReason(existing)) return;
    const d = document.createElement("dialog");
    d.className = "password-dialog entity-dialog catalog-promotion-dialog";
    const builder = { conditions: [], primary: null, primaryCondition: false, primaryConditionSnapshot: null, consequenceSelected: false, consequenceValues: new Map(), get: null, values: new Map() };
    const seed = (name, value) => builder.values.set(name, Array.isArray(value) ? value : value == null ? "" : String(value));
    const storedCheck = (name, fallback = false) => {
      const saved = builder.values.get(name);
      if (saved === undefined) return fallback;
      if (Array.isArray(saved)) return saved.includes("true") || saved.includes("on");
      return String(saved) === "true" || String(saved) === "on";
    };
    const seedItems = (prefix, items = [], { ranges = false } = {}) => {
      seed(`${prefix}_product`, items.map((item) => item.product_id));
      for (const item of items) {
        seed(`${prefix}_variant_${item.product_id}`, item.variant_id || "");
        if (ranges) {
          seed(`${prefix}_min_${item.product_id}`, item.min_quantity || 1);
          seed(`${prefix}_max_${item.product_id}`, item.max_quantity || Math.max(1, item.min_quantity || 1));
          const legacyVariants = item.variant_id ? [item.variant_id] : [];
          seed(`${prefix}_variants_${item.product_id}`, item.variant_ids || legacyVariants);
          seed(`${prefix}_any_variants_${item.product_id}`, item.any_variants === false || legacyVariants.length ? "false" : "true");
          const legacyAddons = (item.addons || []).map((addon) => addon.addon_id);
          seed(`${prefix}_allow_addons_${item.product_id}`, item.allow_addons === false ? "false" : item.allow_addons === true || legacyAddons.length ? "true" : "false");
          seed(`${prefix}_addons_${item.product_id}`, item.addon_ids || legacyAddons);
        } else seed(`${prefix}_qty_${item.product_id}`, item.quantity || 1);
        seed(`${prefix}_addon_${item.product_id}`, (item.addons || []).map((addon) => addon.addon_id));
      }
    };
    const parsePromotionAmount = (raw) => {
      const normalized = String(raw ?? "").trim().replace(",", ".");
      if (!/^\d+(?:\.\d{0,2})?$/.test(normalized)) return NaN;
      const value = Number(normalized);
      return Number.isFinite(value) ? Math.round((value + Number.EPSILON) * 10) / 10 : NaN;
    };
    const formatPromotionAmount = (value) => Number(value).toFixed(1);
    const cartwideTrigger = (raw) => {
      const trigger = parsePromotionAmount(raw);
      return { trigger, valid: Number.isFinite(trigger) && trigger > 0 && trigger <= 800 };
    };
    if (existing) {
      const rule = existing.rule || {};
      seed("name", existing.name); seed("note", existing.note || ""); seed("max_claims", existing.max_claims_per_order || 1);
      builder.conditions = (rule.conditions || []).map((condition) => condition.type);
      for (const [index, condition] of (rule.conditions || []).entries()) {
        const prefix = `condition_${index}`;
        if (condition.type === "coupon") seed(`${prefix}_code`, condition.code_id);
        if (condition.type === "location") seed(`${prefix}_location`, [condition.location_id]);
        if (condition.type === "period") { seed(`${prefix}_start`, dateTimeLocalValue(new Date(condition.starts_at))); seed(`${prefix}_end`, dateTimeLocalValue(new Date(condition.ends_at))); }
        if (condition.type === "weekday") seed(`${prefix}_day`, (condition.days || []).map(String));
        if (condition.type === "daily_window") { seed(`${prefix}_start`, condition.starts_at); seed(`${prefix}_end`, condition.ends_at); }
      }
      const primary = rule.primary || {};
      builder.primary = primary.type || null;
      builder.primaryCondition = Boolean(builder.primary) && primary.condition_enabled !== false;
      builder.consequenceSelected = Boolean(builder.primary);
      if (primary.type === "cartwide") {
        const trigger = parsePromotionAmount(primary.threshold ?? primary.min_total);
        const oldDiscount = parsePromotionAmount(primary.discount?.value);
        const fixedDiscount = primary.discount?.type === "percent"
          ? parsePromotionAmount(trigger * oldDiscount / 100)
          : oldDiscount;
        seed("cart_threshold", formatPromotionAmount(trigger));
        seed("cart_discount_value", Number.isFinite(fixedDiscount) && fixedDiscount > 0 ? formatPromotionAmount(fixedDiscount) : "1.0");
        builder.primaryConditionSnapshot = primary.condition_enabled === false ? null : { type: "cartwide", trigger };
      } else if (primary.type === "fixed_bundle") {
        seedItems("fixed", primary.items || []); seed("fixed_price", primary.price);
      } else if (primary.type === "bcgc") {
        seedItems("buy", primary.buy || [], { ranges: true });
        seed("buy_category", primary.buy_categories || []);
        seed("buy_tag", primary.buy_tags || []);
        seed("buy_group", primary.buy_groups || []);
        builder.get = primary.get?.type || "bundle";
        if (builder.get === "bundle") { seedItems("get", primary.get?.items || []); seed("get_price", primary.get?.price); }
        if (builder.get === "discount_all") { seed("all_discount_type", primary.get?.discount_type || "amount"); seed("all_discount_value", primary.get?.value || 1); seed("all_include_addons", primary.get?.include_addons ? ["on"] : []); }
        if (builder.get === "discount_each") {
          const item = primary.get?.product_id ? primary.get : primary.get?.items?.[0] || {};
          seed("each_product", item.product_id || "");
          seed("each_any_variants", item.any_variants !== false && !item.variant_id ? "true" : "false");
          seed("each_variants", item.variant_ids || (item.variant_id ? [item.variant_id] : []));
          seed("each_allow_addons", item.allow_addons ? "true" : "false");
          seed("each_addons", (item.addons || []).map((addon) => addon.addon_id));
          seed("each_type", item.discount_type || "amount"); seed("each_value", item.value || 1);
        }
      }
    }
    const now = Date.now();
    const availableCodes = data.promotionCodes.filter((code) => code.active && Date.parse(code.starts_at) <= now && Date.parse(code.ends_at) > now);
    const activePromotionLocations = () => data.locations.filter((location) => location.is_active !== false);
    const selectedPromotionLocationIds = (exceptIndex = -1) => builder.conditions.flatMap((type, index) => {
      if (type !== "location" || index === exceptIndex) return [];
      const saved = builder.values.get(`condition_${index}_location`);
      const id = Array.isArray(saved) ? saved[0] : saved;
      return id ? [String(id)] : [];
    });
    const capture = () => {
      const form = d.querySelector("form");
      if (!form) return;
      const values = new FormData(form);
      for (const element of form.querySelectorAll("[name]")) {
        if (element.type === "hidden") continue;
        if (element.type === "checkbox" || element.type === "radio") {
          builder.values.set(element.name, values.getAll(element.name));
        } else builder.values.set(element.name, element.value);
      }
      if (builder.primary === "cartwide" && builder.primaryCondition) {
        const { trigger } = cartwideTrigger(builder.values.get("cart_threshold"));
        builder.primaryConditionSnapshot = { type: "cartwide", trigger };
      }
    };
    const getCartwideTrigger = () => {
      if (builder.primaryConditionSnapshot?.type === "cartwide") {
        return Number.isFinite(builder.primaryConditionSnapshot.trigger) ? builder.primaryConditionSnapshot.trigger : NaN;
      }
      const liveField = d.querySelector('[name="cart_threshold"]');
      if (liveField) return parsePromotionAmount(liveField.value);
      return parsePromotionAmount(builder.values.get("cart_threshold"));
    };
    const clearConsequenceDraft = () => {
      const isConsequenceValue = (name) => name === "fixed_price" || name.startsWith("cart_discount_") || name.startsWith("get_") || name.startsWith("all_discount_") || name === "all_include_addons" || name.startsWith("each_");
      for (const name of builder.values.keys()) if (isConsequenceValue(name)) builder.values.delete(name);
      if (!builder.primaryCondition) builder.values.delete("cart_threshold");
      builder.consequenceValues.clear();
      builder.consequenceSelected = false;
      builder.get = null;
    };
    const restore = () => {
      const form = d.querySelector("form");
      if (!form) return;
      for (const element of form.querySelectorAll("[name]")) {
        if (element.type === "hidden") continue;
        const value = builder.values.get(element.name);
        if (value === undefined) continue;
        if (element.type === "checkbox" || element.type === "radio") element.checked = value.includes(element.value);
        else element.value = value;
      }
    };
    const itemFields = (prefix, { ranges = false, addons = false, optionalVariant = false } = {}) => {
      const html = promoItemEditorRows(prefix, { ranges, addons });
      if (optionalVariant) return html;
      return html.replaceAll("Cualquier variante", "Elige variante");
    };
    const tupleEditorHtml = (prefix, values = builder.values) => {
      const selected = values.get(`${prefix}_product`);
      const ids = Array.isArray(selected) ? selected.map(String) : selected ? [String(selected)] : [];
      const cards = ids.map((id) => {
        const product = byId(data.products, id);
        if (!product) return "";
        const variantId = values.get(`${prefix}_variant_${id}`) || "";
        const variant = byId(data.variants, variantId);
        const quantity = Number(values.get(`${prefix}_qty_${id}`) || 1);
        const addonIds = values.get(`${prefix}_addon_${id}`) || [];
        const addons = (Array.isArray(addonIds) ? addonIds : [addonIds]).map((addonId) => byId(data.addons, addonId)).filter(Boolean);
        return `<input type="hidden" name="${prefix}_product" value="${esc(id)}"><input type="hidden" name="${prefix}_variant_${esc(id)}" value="${esc(variantId)}"><input type="hidden" name="${prefix}_qty_${esc(id)}" value="${esc(quantity)}">${addons.map((addon) => `<input type="hidden" name="${prefix}_addon_${esc(id)}" value="${esc(addon.id)}">`).join("")}<article class="promotion-buy-item" data-tuple-item="${esc(id)}"><div><strong>${esc(product.name)}</strong><small>${esc(variant?.name || "Elige variante")} · ${quantity} unidad(es)${addons.length ? ` · ${addons.map((addon) => esc(addon.name)).join(", ")}` : " · Sin agregados"}</small></div><div class="promotion-buy-item-actions"><button type="button" class="rowaction" data-tuple-edit="${esc(id)}">Editar</button><button type="button" class="rowaction danger-action" data-tuple-remove="${esc(id)}">Quitar</button></div></article>`;
      }).join("");
      return `<div class="promotion-tuple-editor" data-tuple-editor="${prefix}"><div class="promotion-buy-list" data-tuple-list>${cards || '<div class="promotion-buy-empty">Aún no agregas productos a esta tupla.</div>'}</div><button type="button" class="promotion-add-condition-card promotion-buy-add" data-tuple-add="${prefix}">＋ Añadir ítem</button></div>`;
    };
    const wireTuplePicker = (root, prefix, values, onChange = () => {}) => {
      const editor = root.querySelector(`[data-tuple-editor="${CSS.escape(prefix)}"]`);
      if (!editor) return;
      const idsNow = () => {
        const ids = values.get(`${prefix}_product`);
        return Array.isArray(ids) ? ids.map(String) : ids ? [String(ids)] : [];
      };
      const redraw = () => {
        const replacement = document.createElement("div");
        replacement.innerHTML = tupleEditorHtml(prefix, values);
        editor.replaceWith(replacement.firstElementChild);
        wireTuplePicker(root, prefix, values, onChange);
        onChange();
      };
      const remove = (id) => {
        const next = idsNow().filter((current) => current !== id);
        values.set(`${prefix}_product`, next);
        for (const key of [...values.keys()]) if (key.startsWith(`${prefix}_`) && key.endsWith(`_${id}`)) values.delete(key);
        redraw();
      };
      const openPicker = (editingId = null) => {
        const picker = document.createElement("dialog");
        picker.className = "password-dialog entity-dialog promotion-buy-picker";
        let query = "";
        const renderPicker = (product = null) => {
          picker.classList.toggle("is-configuring", Boolean(product));
          if (!product) {
            const selected = idsNow();
            const available = promoProducts().filter((item) => item.is_active && promoVariants(item.id).length > 0 && (item.id === editingId || !selected.includes(item.id)));
            const results = ranked(available, query);
            picker.innerHTML = `<div class="panel-title">${editingId ? "Editar ítem de la tupla" : "Añadir ítem a la tupla"}</div><label class="dialog-label promotion-buy-search-label"><span>Buscar producto</span><input class="search catalog-search promotion-buy-search" data-tuple-search placeholder="⌕ Buscar producto" value="${esc(query)}" autocomplete="off"></label><div class="promotion-buy-results">${results.map((item) => `<button type="button" class="promotion-buy-result" data-tuple-product="${esc(item.id)}"><span><strong>${esc(item.name)}</strong><small>${promoVariants(item.id).length} variante(s) disponible(s)</small></span><span aria-hidden="true">＋</span></button>`).join("") || '<p class="meta">No hay productos disponibles que coincidan con la búsqueda.</p>'}</div><div class="dialog-actions"><button type="button" class="btn secondary" data-tuple-cancel>Cerrar</button></div>`;
            picker.querySelector("[data-tuple-search]").addEventListener("input", (event) => { query = event.target.value; renderPicker(); const input = picker.querySelector("[data-tuple-search]"); input.focus(); input.setSelectionRange(query.length, query.length); });
            picker.querySelectorAll("[data-tuple-product]").forEach((button) => button.onclick = () => renderPicker(byId(data.products, button.dataset.tupleProduct)));
            picker.querySelector("[data-tuple-cancel]").onclick = () => picker.close();
            return;
          }
          const variants = promoVariants(product.id);
          const addons = catalogFeatureEnabled("catalog_addons_enabled") ? data.productAddons.filter((link) => link.product_id === product.id).map((link) => byId(data.addons, link.addon_id)).filter((addon) => addon?.is_active) : [];
          const priorVariant = editingId === product.id ? String(values.get(`${prefix}_variant_${product.id}`) || "") : "";
          const priorQty = editingId === product.id ? Number(values.get(`${prefix}_qty_${product.id}`) || 1) : 1;
          const priorAddons = editingId === product.id ? values.get(`${prefix}_addon_${product.id}`) || [] : [];
          const chosenAddons = new Set(Array.isArray(priorAddons) ? priorAddons : [priorAddons]);
          picker.innerHTML = `<div class="panel-title">${editingId ? "Editar ítem de la tupla" : "Añadir ítem"}</div><div class="promotion-buy-config"><div class="promotion-buy-config-product"><strong>${esc(product.name)}</strong><button type="button" class="rowaction" data-tuple-back>Volver a productos</button></div><div class="promotion-buy-quantity"><label class="dialog-label">Variante<select data-tuple-variant required><option value="">Elige variante</option>${variants.map((variant) => `<option value="${esc(variant.id)}" ${variant.id === priorVariant ? "selected" : ""}>${esc(variant.name)} · ${money(variant.price)}</option>`).join("")}</select></label><label class="dialog-label">Cantidad<input type="number" data-tuple-quantity min="1" max="15" step="1" inputmode="numeric" value="${esc(priorQty)}" required></label></div>${addons.length ? `<fieldset class="promotion-target-options"><legend>Agregados del producto <span class="meta">Opcional</span></legend>${addons.map((addon) => `<label><input type="checkbox" data-tuple-addon="${esc(addon.id)}" ${chosenAddons.has(addon.id) ? "checked" : ""}><span>${esc(addon.name)}</span><strong>+ ${money(addon.price)}</strong></label>`).join("")}</fieldset>` : '<p class="meta">Este producto no tiene agregados activos disponibles.</p>'}<p class="password-error" role="alert" aria-live="polite"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-tuple-cancel>Cerrar</button><button type="button" class="btn primary" data-tuple-save disabled>Guardar ítem</button></div></div>`;
          const variantInput = picker.querySelector("[data-tuple-variant]");
          const quantityInput = picker.querySelector("[data-tuple-quantity]");
          const save = picker.querySelector("[data-tuple-save]");
          const error = picker.querySelector(".password-error");
          const refresh = () => {
            const quantity = Number(quantityInput.value);
            const otherUnits = idsNow().filter((id) => id !== product.id).reduce((sum, id) => sum + Number(values.get(`${prefix}_qty_${id}`) || 1), 0);
            const valid = Boolean(variantInput.value) && Number.isInteger(quantity) && quantity >= 1 && quantity <= 15 && otherUnits + quantity <= 35;
            save.disabled = !valid;
            error.textContent = otherUnits + quantity > 35 ? "La tupla admite como máximo 35 unidades." : quantity > 15 ? "Cada ítem admite como máximo 15 unidades." : "";
          };
          variantInput.addEventListener("change", refresh);
          quantityInput.addEventListener("input", refresh);
          picker.querySelectorAll("[data-tuple-addon]").forEach((field) => field.addEventListener("change", refresh));
          picker.querySelector("[data-tuple-back]").onclick = () => renderPicker();
          picker.querySelector("[data-tuple-cancel]").onclick = () => picker.close();
          save.onclick = () => {
            refresh();
            if (save.disabled) return;
            const selected = idsNow();
            if (!selected.includes(product.id)) selected.push(product.id);
            values.set(`${prefix}_product`, selected);
            values.set(`${prefix}_variant_${product.id}`, variantInput.value);
            values.set(`${prefix}_qty_${product.id}`, String(quantityInput.value));
            values.set(`${prefix}_addon_${product.id}`, [...picker.querySelectorAll("[data-tuple-addon]:checked")].map((field) => field.dataset.tupleAddon));
            picker.close();
            redraw();
          };
          refresh();
        };
        renderPicker(editingId ? byId(data.products, editingId) : null);
        document.body.append(picker);
        picker.showModal();
        picker.addEventListener("close", () => picker.remove(), { once: true });
      };
      editor.querySelector(`[data-tuple-add="${CSS.escape(prefix)}"]`)?.addEventListener("click", () => openPicker());
      editor.querySelectorAll("[data-tuple-edit]").forEach((button) => button.addEventListener("click", () => openPicker(button.dataset.tupleEdit)));
      editor.querySelectorAll("[data-tuple-remove]").forEach((button) => button.addEventListener("click", () => remove(button.dataset.tupleRemove)));
    };
    const promotionMoneyInput = (name, label, { value = "", placeholder = "", required = true, min = 0 } = {}) => `<label class="dialog-label promotion-value-field">${label}<span class="promotion-value-control"><span class="promotion-value-unit">S/</span><input type="text" inputmode="decimal" autocomplete="off" spellcheck="false" data-min="${min}" data-max="800" name="${name}" value="${value}" placeholder="${placeholder}" role="spinbutton" aria-valuemin="${min}" aria-valuemax="800" ${required ? "required" : ""}><span class="promotion-value-steppers"><button type="button" data-value-step="0.1" aria-label="Aumentar en 0.10">▲</button><button type="button" data-value-step="-0.1" aria-label="Reducir en 0.10">▼</button></span></span></label>`;
    const wirePromotionValueInputs = (root) => root.querySelectorAll(".promotion-value-control").forEach((control) => {
      const input = control.querySelector("input[role=spinbutton]"); const buttons = [...control.querySelectorAll("[data-value-step]")];
      const numberValue = () => { const normalized = input.value.trim().replace(",", "."); return normalized === "" ? null : (/^\d+(?:\.\d*)?$/.test(normalized) ? Number(normalized) : NaN); };
      const sync = () => { const value = numberValue(); const min = Number(input.dataset.min || 0); const max = Number(input.dataset.max || 800); input.setAttribute("aria-valuemax", String(max)); input.setAttribute("aria-valuemin", String(min)); if (Number.isFinite(value)) input.setAttribute("aria-valuenow", String(value)); else input.removeAttribute("aria-valuenow"); buttons.forEach((button) => { const next = (Number.isFinite(value) ? value : min) + Number(button.dataset.valueStep); button.disabled = next < min || next > max; }); };
      const round = () => { const value = numberValue(); if (value === null) { sync(); return; } if (!Number.isFinite(value)) { input.value = "0.0"; } else { const rounded = Math.round((value + Number.EPSILON) * 10) / 10; input.value = Math.max(Number(input.dataset.min || 0), Math.min(Number(input.dataset.max || 800), rounded)).toFixed(1); } sync(); };
      input.addEventListener("input", sync); input.addEventListener("change", round); input.addEventListener("blur", round); input.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); round(); input.blur(); } });
      buttons.forEach((button) => button.addEventListener("click", () => { if (button.disabled) return; const current = numberValue(); const min = Number(input.dataset.min || 0); const max = Number(input.dataset.max || 800); const value = Math.max(min, Math.min(max, (Number.isFinite(current) ? current : min) + Number(button.dataset.valueStep))); input.value = value.toFixed(1); input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); }));
      round();
    });
    const conditionHtml = (type, index) => {
      const prefix = `condition_${index}`;
      if (type === "arbitrary") return `<article class="promotion-rule-card"><div class="promotion-rule-card-head"><strong>Autorización arbitraria</strong><button type="button" class="rowaction danger-action" data-remove-condition="${index}">Quitar</button></div><p class="meta">Anula las demás condiciones. Al aplicar en un pedido, se pedirá la contraseña del administrador y el pedido pagado conservará quién autorizó la excepción.</p></article>`;
      if (type === "coupon") return `<article class="promotion-rule-card"><div class="promotion-rule-card-head"><strong>Lista de cupones activos</strong><button type="button" class="rowaction danger-action" data-remove-condition="${index}">Quitar</button></div>${availableCodes.length ? `<div class="promotion-coupon-list">${availableCodes.map((code) => `<label class="promotion-coupon-choice"><input type="radio" name="${prefix}_code" value="${esc(code.id)}" required><span><strong>${esc(code.name)}</strong><small>Código: ${esc(code.code)} · Caduca: ${esc(new Date(code.ends_at).toLocaleString("es-PE"))}</small></span></label>`).join("")}</div>` : '<p class="meta">No hay cupones activos o programados. Crea uno en la pestaña Código de Promoción para usar esta condición.</p>'}</article>`;
      if (type === "location") {
        const excluded = new Set(selectedPromotionLocationIds(index));
        const locations = activePromotionLocations().filter((location) => !excluded.has(location.id));
        return `<article class="promotion-rule-card"><div class="promotion-rule-card-head"><strong>Sede donde se hace el pedido</strong><button type="button" class="rowaction danger-action" data-remove-condition="${index}">Quitar</button></div><p class="meta">El pedido debe realizarse en la sede seleccionada. Puedes agregar otra tarjeta de sede para permitir más de una.</p>${locations.length ? `<div class="promotion-coupon-list promotion-location-list">${locations.map((location) => `<label class="promotion-coupon-choice"><input type="radio" name="${prefix}_location" value="${esc(location.id)}" required><span><strong>${esc(location.name)}</strong><small>Pedidos de esta sede</small></span></label>`).join("")}</div>` : '<p class="meta">No quedan sedes disponibles para agregar a esta promoción.</p>'}</article>`;
      }
      if (type === "period") return `<article class="promotion-rule-card"><div class="promotion-rule-card-head"><strong>Periodo de vigencia</strong><button type="button" class="rowaction danger-action" data-remove-condition="${index}">Quitar</button></div><div class="promotion-rule-grid promotion-period-fields">${promotionDateTimeField(`${prefix}_start`, "Desde")}${promotionDateTimeField(`${prefix}_end`, "Caduca")}</div><p class="meta">El inicio debe quedar al menos cinco minutos en el futuro. La caducidad debe estar veinte minutos después como mínimo.</p></article>`;
      if (type === "weekday") return `<article class="promotion-rule-card"><div class="promotion-rule-card-head"><strong>Día de la semana</strong><button type="button" class="rowaction danger-action" data-remove-condition="${index}">Quitar</button></div><div class="promotion-weekday-list">${[[0,"Domingo"],[1,"Lunes"],[2,"Martes"],[3,"Miércoles"],[4,"Jueves"],[5,"Viernes"],[6,"Sábado"]].map(([day,name]) => `<label><input type="checkbox" name="${prefix}_day" value="${day}">${name}</label>`).join("")}</div></article>`;
      if (type === "daily_window") return `<article class="promotion-rule-card"><div class="promotion-rule-card-head"><strong>Lapso diario</strong><button type="button" class="rowaction danger-action" data-remove-condition="${index}">Quitar</button></div><div class="promotion-rule-grid promotion-period-fields">${promotionClockTimeField(`${prefix}_start`, "Desde")}${promotionClockTimeField(`${prefix}_end`, "Hasta")}</div><p class="meta">Este lapso se evalúa todos los días y puede combinarse con días de semana. Puedes elegir cualquier hora y minuto.</p></article>`;
      return "";
    };
    const primaryConditionHtml = () => {
      if (builder.primary === "cartwide") return `<div class="promotion-rule-card">${promotionMoneyInput("cart_threshold","Monto gatillo",{value:"1.0",min:0.1})}<p class="meta">Cada múltiplo alcanzado del monto gatillo habilita un uso. El máximo de usos de esta promoción limita cuántas veces puedes reclamarla en el pedido.</p></div>`;
      if (builder.primary === "fixed_bundle") return `<div class="promotion-rule-card"><strong>Tupla específica de productos</strong><p class="meta">Añade los productos, variantes, cantidades y agregados que deben coincidir.</p>${tupleEditorHtml("fixed")}</div>`;
      if (builder.primary === "bcgc") {
        const savedIds = builder.values.get("buy_product");
        const ids = Array.isArray(savedIds) ? savedIds.map(String) : [];
        const selectedIds = (name) => {
          const value = builder.values.get(name);
          return Array.isArray(value) ? value.map(String) : [];
        };
        const cards = ids.map((id) => {
          const product = byId(data.products, id);
          if (!product) return "";
          const variants = Array.isArray(builder.values.get(`buy_variants_${id}`)) ? builder.values.get(`buy_variants_${id}`) : [];
          const addons = Array.isArray(builder.values.get(`buy_addons_${id}`)) ? builder.values.get(`buy_addons_${id}`) : [];
          const anyVariants = builder.values.get(`buy_any_variants_${id}`) !== "false";
          const anyAddons = builder.values.get(`buy_allow_addons_${id}`) === "true";
          return `<input type="hidden" name="buy_product" value="${esc(id)}"><input type="hidden" name="buy_min_${esc(id)}" value="${esc(builder.values.get(`buy_min_${id}`) || "1")}"><input type="hidden" name="buy_max_${esc(id)}" value="${esc(builder.values.get(`buy_max_${id}`) || "3")}"><input type="hidden" name="buy_variants_${esc(id)}" value="${esc(JSON.stringify(variants))}"><input type="hidden" name="buy_any_variants_${esc(id)}" value="${anyVariants ? "true" : "false"}"><input type="hidden" name="buy_allow_addons_${esc(id)}" value="${anyAddons ? "true" : "false"}"><input type="hidden" name="buy_addons_${esc(id)}" value="${esc(JSON.stringify(addons))}"><article class="promotion-buy-item" data-buy-item="${esc(id)}"><div><strong>${esc(product.name)}</strong><small>${anyVariants ? "Cualquier variante" : `${variants.length} variante(s)`} · ${esc(builder.values.get(`buy_min_${id}`) || "1")}–${esc(builder.values.get(`buy_max_${id}`) || "3")} unidades · ${anyAddons ? `${addons.length} agregado(s) permitido(s)` : "Sin agregados"}</small></div><div class="promotion-buy-item-actions"><button type="button" class="rowaction" data-buy-edit="${esc(id)}">Editar</button><button type="button" class="rowaction danger-action" data-buy-remove="${esc(id)}">Quitar</button></div></article>`;
        }).join("");
        const groupsEnabled = catalogFeatureEnabled("catalog_category_groups_enabled");
        const groups = new Set(data.groups);
        const categoryOptions = data.categories.filter((category) => !groups.has(category.id));
        const choiceList = (type, items, selected) => `<div class="promotion-buy-selector-list">${items.map((item) => `<label><input type="checkbox" name="${type}" value="${esc(item.id)}" ${selected.includes(item.id) ? "checked" : ""}><span>${esc(item.name)}</span></label>`).join("") || '<p class="meta">No hay opciones disponibles.</p>'}</div>`;
        const itemPanel = `<div class="promotion-buy-tab-panel" data-buy-tab-panel="items"><div class="promotion-buy-list" data-buy-list>${cards || '<div class="promotion-buy-empty" aria-label="Lista vacía"></div>'}</div><button type="button" class="promotion-add-condition-card promotion-buy-add" data-buy-add>＋ Añadir ítem</button></div>`;
        const categoryPanel = `<div class="promotion-buy-tab-panel" data-buy-tab-panel="categories" hidden>${choiceList("buy_category", categoryOptions, selectedIds("buy_category"))}</div>`;
        const tagPanel = `<div class="promotion-buy-tab-panel" data-buy-tab-panel="tags" hidden>${choiceList("buy_tag", data.tags, selectedIds("buy_tag"))}</div>`;
        const groupPanel = groupsEnabled ? `<div class="promotion-buy-tab-panel" data-buy-tab-panel="groups" hidden>${choiceList("buy_group", data.categories.filter((category) => groups.has(category.id)), selectedIds("buy_group"))}</div>` : "";
        return `<div class="promotion-rule-card"><strong>Compra cierta</strong><nav class="promotion-buy-tabs" role="tablist" aria-label="Tipo de ítem de compra"><button type="button" class="active" role="tab" aria-selected="true" data-buy-tab="items">Ítems</button><button type="button" role="tab" aria-selected="false" data-buy-tab="categories">Categorías</button><button type="button" role="tab" aria-selected="false" data-buy-tab="tags">Etiquetas</button>${groupsEnabled ? '<button type="button" role="tab" aria-selected="false" data-buy-tab="groups">Grupos de categorías</button>' : ""}</nav>${itemPanel}${categoryPanel}${tagPanel}${groupPanel}</div>`;
      }
      return "";
    };
    const primaryHtml = (values = builder.values) => {
      if (!builder.primary) return "";
      if (builder.primary === "cartwide") return `<div class="promotion-rule-card"><strong>Descuento fijo por uso</strong>${promotionMoneyInput("cart_discount_value","Descuento",{value:"1.0",min:0.1})}<p class="meta">Este monto se descuenta cada vez que el pedido alcanza un múltiplo del monto gatillo.</p></div>`;
      if (builder.primary === "fixed_bundle") return `<div class="promotion-rule-card"><strong>Precio final de la tupla</strong><label class="dialog-label">Precio final (S/)<input type="number" min="0" step="0.01" name="fixed_price" value="0" required></label></div>`;
      const getOptions = `<div class="promotion-consequence-options" role="group" aria-label="Tipo de beneficio"><button type="button" data-consequence-option="bundle" class="${builder.get === "bundle" ? "active" : ""}">Producto o tupla a precio especial</button><button type="button" data-consequence-option="discount_all" class="${builder.get === "discount_all" ? "active" : ""}">Descuento global</button><button type="button" data-consequence-option="discount_each" class="${builder.get === "discount_each" ? "active" : ""}">Descuento por producto</button></div>`;
      if (!builder.get) return `<div class="promotion-rule-card promotion-consequence-choice"><strong>Elige el beneficio de esta promoción</strong>${getOptions}</div>`;
      const selectedGet = `<div class="promotion-consequence-selected"><strong>${({bundle:"Producto o tupla a precio especial",discount_all:"Descuento global",discount_each:"Descuento por producto"})[builder.get]}</strong><button type="button" class="rowaction danger-action" data-remove-consequence-type>Quitar</button></div>`;
      const get = builder.get === "bundle"
        ? `<div class="promotion-rule-card"><strong>Tupla que se agregará al pedido</strong><p class="meta">Añade los productos que se entregarán con la promoción.</p>${tupleEditorHtml("get", values)}<div class="promotion-bundle-price-preview"><span>Precio actual de la tupla</span><strong data-bundle-current-total>S/ 0.00</strong></div>${promotionMoneyInput("get_price","Precio especial final",{value:String(values.get("get_price") || "0.0"),min:0})}<p class="meta">Al aplicar la promoción se agregan estos productos al pedido con este precio final.</p></div>`
        : builder.get === "discount_all"
          ? `<div class="promotion-rule-card"><strong>Descuento global a la compra</strong><div class="promotion-rule-grid"><label class="dialog-label">Tipo<select name="all_discount_type"><option value="amount">Monto fijo</option><option value="percent">Porcentaje</option></select></label><label class="dialog-label">Valor<input type="number" min="0.01" step="0.01" name="all_discount_value" value="1" required></label></div><label class="promotion-inline-check"><input type="checkbox" name="all_include_addons"> Calcular sobre productos y sus agregados</label></div>`
          : (() => {
            const products = promoProducts();
            const productId = String(values.get("each_product") || "");
            const variants = productId ? promoVariants(productId) : [];
            const linkedAddons = productId && catalogFeatureEnabled("catalog_addons_enabled") ? data.productAddons.filter((link) => link.product_id === productId).map((link) => byId(data.addons, link.addon_id)).filter((addon) => addon?.is_active) : [];
            const readCheck = (name, fallback = false) => { const saved = values.get(name); return saved === undefined ? fallback : Array.isArray(saved) ? saved.includes("true") || saved.includes("on") : String(saved) === "true" || String(saved) === "on"; };
            const anyVariants = readCheck("each_any_variants", true);
            const allowAddons = readCheck("each_allow_addons", false);
            const selectedVariants = new Set(values.get("each_variants") || []);
            const selectedAddons = new Set(values.get("each_addons") || []);
            const discountType = values.get("each_type") || "amount";
            return `<div class="promotion-rule-card"><strong>Producto que recibirá el precio especial</strong><label class="dialog-label">Producto<select name="each_product" required><option value="">Elige un producto</option>${products.map((product) => `<option value="${esc(product.id)}" ${product.id === productId ? "selected" : ""}>${esc(product.name)}</option>`).join("")}</select></label>${productId ? `<label class="promotion-arbitrary-toggle promotion-consequence-switch"><span><strong>Cualquier variante</strong><small>El precio especial acepta todas las variantes de este producto.</small></span><input type="checkbox" name="each_any_variants" value="true" ${anyVariants ? "checked" : ""}><i aria-hidden="true"></i></label>${!anyVariants ? `<fieldset class="promotion-target-options"><legend>Variantes permitidas <span class="required">Elige al menos una</span></legend>${variants.map((variant) => `<label><input type="checkbox" name="each_variant_ids" value="${esc(variant.id)}" ${selectedVariants.has(variant.id) ? "checked" : ""}><span>${esc(variant.name)}</span><strong>${money(variant.price)}</strong></label>`).join("") || '<p class="meta">No hay variantes activas.</p>'}</fieldset>` : ""}${linkedAddons.length ? `<label class="promotion-arbitrary-toggle promotion-consequence-switch"><span><strong>Permitir agregados seleccionados</strong><small>El producto debe llevar solo agregados de esta lista.</small></span><input type="checkbox" name="each_allow_addons" value="true" ${allowAddons ? "checked" : ""}><i aria-hidden="true"></i></label>${allowAddons ? `<fieldset class="promotion-target-options"><legend>Agregados permitidos <span class="required">Elige al menos uno</span></legend>${linkedAddons.map((addon) => `<label><input type="checkbox" name="each_addon_ids" value="${esc(addon.id)}" ${selectedAddons.has(addon.id) ? "checked" : ""}><span>${esc(addon.name)}</span><strong>+ ${money(addon.price)}</strong></label>`).join("")}</fieldset>` : ""}` : ""}<div class="promotion-rule-grid"><label class="dialog-label">Tipo de descuento<select name="each_type"><option value="amount" ${discountType === "amount" ? "selected" : ""}>Monto fijo por unidad</option><option value="percent" ${discountType === "percent" ? "selected" : ""}>Porcentaje</option></select></label><label class="dialog-label">${discountType === "percent" ? "Porcentaje" : "Descuento por unidad (S/)"}<input type="number" name="each_value" min="0.01" max="${discountType === "percent" ? "100" : "800"}" step="0.01" value="${esc(values.get("each_value") || "1")}" required></label></div><p class="meta">Primero se aplica la promoción a la compra que califica. Después el colaborador agrega este producto manualmente para recibir el descuento, hasta alcanzar el máximo de usos.</p>` : '<p class="meta">Selecciona un producto para configurar variante y agregados.</p>'}</div>`;
          })();
      return `${selectedGet}${builder.get ? "" : getOptions}${get}`;
    };
    const storedRuleInputs = () => [...builder.values.entries()]
      .filter(([name]) => name.startsWith("condition_"))
      .flatMap(([name, raw]) => (Array.isArray(raw) ? raw : [raw]).map((value) => `<input type="hidden" name="${esc(name)}" value="${esc(value)}">`)).join("");
    const conditionSummary = (type, index) => {
      const prefix = `condition_${index}`;
      if (type === "coupon") { const id = builder.values.get(`${prefix}_code`); return data.promotionCodes.find((code) => code.id === id)?.name || "Cupón"; }
      if (type === "location") {
        const saved = builder.values.get(`${prefix}_location`);
        const id = Array.isArray(saved) ? saved[0] : saved;
        return `Sede: ${data.locations.find((location) => location.id === id)?.name || "Sede no disponible"}`;
      }
      if (type === "period") return `${builder.values.get(`${prefix}_start`) || "Inicio pendiente"} → ${builder.values.get(`${prefix}_end`) || "Caducidad pendiente"}`;
      if (type === "weekday") return "Días: " + (builder.values.get(`${prefix}_day`) || []).map((day) => ["domingo","lunes","martes","miércoles","jueves","viernes","sábado"][Number(day)]).join(", ");
      if (type === "daily_window") return `${builder.values.get(`${prefix}_start`) || "--:--"}–${builder.values.get(`${prefix}_end`) || "--:--"}`;
      return type;
    };
    const saveConditionDraft = (form, { type, primary }) => {
      const nextValues = new Map(builder.values);
      const submitted = new FormData(form);
      if (primary && type === "bcgc") for (const key of [...nextValues.keys()]) if (key.startsWith("buy_")) nextValues.delete(key);
      if (primary && type === "fixed_bundle") for (const key of [...nextValues.keys()]) if (key.startsWith("fixed_")) nextValues.delete(key);
      for (const field of form.querySelectorAll("[name]")) {
        if (field.type === "checkbox" || field.type === "radio") nextValues.set(field.name, submitted.getAll(field.name));
        else nextValues.set(field.name, field.value);
      }
      if (primary && type === "bcgc") {
        const buyIds = submitted.getAll("buy_product");
        nextValues.set("buy_product", buyIds);
        for (const id of buyIds) for (const key of [`buy_variants_${id}`, `buy_addons_${id}`]) {
          try { nextValues.set(key, JSON.parse(String(submitted.get(key) || "[]"))); }
          catch { nextValues.set(key, []); }
        }
      }
      if (primary && type === "fixed_bundle") {
        const ids = submitted.getAll("fixed_product").map(String);
        nextValues.set("fixed_product", ids);
        for (const id of ids) {
          nextValues.set(`fixed_variant_${id}`, String(submitted.get(`fixed_variant_${id}`) || ""));
          nextValues.set(`fixed_qty_${id}`, String(submitted.get(`fixed_qty_${id}`) || "1"));
          nextValues.set(`fixed_addon_${id}`, submitted.getAll(`fixed_addon_${id}`).map(String));
        }
      }
      let primaryConditionSnapshot = builder.primaryConditionSnapshot;
      if (primary && type === "cartwide") {
        const { trigger, valid } = cartwideTrigger(form.elements.cart_threshold?.value);
        if (!valid) throw new Error("El monto gatillo debe estar entre S/ 0.10 y S/ 800.00.");
        nextValues.set("cart_threshold", formatPromotionAmount(trigger));
        nextValues.delete("cart_max_threshold");
        primaryConditionSnapshot = { type: "cartwide", trigger };
      }
      builder.values = nextValues;
      if (primary) builder.primaryConditionSnapshot = type === "cartwide" ? primaryConditionSnapshot : null;
      return primaryConditionSnapshot;
    };
    const openConditionConfig = (type, index = builder.conditions.length, primary = false, onSaved = null, readOnly = false) => {
      const previousPrimary = builder.primary;
      const editingExisting = !primary && index < builder.conditions.length;
      const prefix = `condition_${index}`;
      if (primary) builder.primary = type;
      const modal = document.createElement("dialog");
      modal.className = "password-dialog entity-dialog promotion-condition-dialog";
      const raw = (primary ? primaryConditionHtml() : conditionHtml(type, index).replace(/<div class="promotion-rule-card-head">[\s\S]*?<\/div>/, "")).replaceAll('class="promotion-rule-card"', 'class="promotion-rule-card is-open"');
      const conditionTitle = primary ? ({cartwide:"Monto gatillo del carrito",fixed_bundle:"Tupla específica de productos",bcgc:"Compra ciertos ítems, recibe ciertos ítems"}[type]) : ({coupon:"Cupón",location:"Sede específica",period:"Periodo de vigencia",weekday:"Día de la semana",daily_window:"Lapso diario"}[type]);
      modal.innerHTML = `<form method="dialog"><div class="panel-title">${readOnly ? "Ver condición" : primary ? conditionTitle : "Configurar condición"}</div><div class="promotion-condition-dialog-body">${raw}</div><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-condition-close>Cerrar</button>${readOnly ? "" : '<button type="button" class="btn primary" data-condition-save>Guardar</button>'}</div></form>`;
      document.body.append(modal);
      const form = modal.querySelector("form");
      for (const field of form.querySelectorAll("[name]")) {
        if (field.closest("[data-tuple-editor]")) continue;
        if (field.type === "hidden" && field.name.startsWith("buy_")) continue;
        const saved = builder.values.get(field.name);
        if (saved === undefined) continue;
        if (field.type === "checkbox" || field.type === "radio") field.checked = saved.includes(field.value);
        else field.value = saved;
      }
      if (readOnly) modal.querySelectorAll(".promotion-condition-dialog-body input,.promotion-condition-dialog-body select,.promotion-condition-dialog-body textarea,.promotion-condition-dialog-body button").forEach((field) => { field.disabled = true; });
      wirePromotionValueInputs(form);
      if (primary && type === "bcgc") {
        const buyList = form.querySelector("[data-buy-list]");
        const addonEnabled = catalogFeatureEnabled("catalog_addons_enabled");
        const encode = (value) => JSON.stringify(value || []);
        const setHidden = (name, value) => {
          let input = [...form.querySelectorAll('input[type="hidden"][name]')].find((field) => field.name === name);
          if (!input) { input = document.createElement("input"); input.type = "hidden"; input.name = name; form.append(input); }
          input.value = String(value);
        };
        const removeBuyItem = (id) => {
          for (const name of ["buy_product", `buy_min_${id}`, `buy_max_${id}`, `buy_variants_${id}`, `buy_any_variants_${id}`, `buy_allow_addons_${id}`, `buy_addons_${id}`]) {
            form.querySelectorAll(`input[name="${CSS.escape(name)}"]`).forEach((field) => { if (name !== "buy_product" || field.value === id) field.remove(); });
          }
          form.querySelector(`[data-buy-item="${CSS.escape(id)}"]`)?.remove();
          if (!buyList.querySelector("[data-buy-item]")) buyList.innerHTML = '<div class="promotion-buy-empty" aria-label="Lista vacía"></div>';
        };
        const drawBuyCard = (item) => {
          const product = byId(data.products, item.product_id);
          if (!product) return;
          const variants = item.variant_ids || [];
          const addons = item.addon_ids || [];
          form.querySelector(`[data-buy-item="${CSS.escape(item.product_id)}"]`)?.remove();
          buyList.querySelector(".promotion-buy-empty")?.remove();
          if (![...form.querySelectorAll('input[type="hidden"][name="buy_product"]')].some((field) => field.value === item.product_id)) {
            const productInput = document.createElement("input"); productInput.type = "hidden"; productInput.name = "buy_product"; productInput.value = item.product_id; form.append(productInput);
          }
          setHidden(`buy_min_${item.product_id}`, item.min_quantity);
          setHidden(`buy_max_${item.product_id}`, item.max_quantity);
          setHidden(`buy_variants_${item.product_id}`, encode(variants));
          setHidden(`buy_any_variants_${item.product_id}`, item.any_variants ? "true" : "false");
          setHidden(`buy_allow_addons_${item.product_id}`, item.allow_addons ? "true" : "false");
          setHidden(`buy_addons_${item.product_id}`, encode(addons));
          const card = document.createElement("article");
          card.className = "promotion-buy-item";
          card.dataset.buyItem = item.product_id;
          card.innerHTML = `<div><strong>${esc(product.name)}</strong><small>${item.any_variants ? "Cualquier variante" : `${variants.length} variante(s)`} · ${esc(item.min_quantity)}–${esc(item.max_quantity)} unidades · ${item.allow_addons ? `${addons.length} agregado(s) permitido(s)` : "Sin agregados"}</small></div><div class="promotion-buy-item-actions"><button type="button" class="rowaction" data-buy-edit="${esc(item.product_id)}">Editar</button><button type="button" class="rowaction danger-action" data-buy-remove="${esc(item.product_id)}">Quitar</button></div>`;
          buyList.append(card);
          card.querySelector("[data-buy-edit]").onclick = () => openBuyItemPicker(item.product_id);
          card.querySelector("[data-buy-remove]").onclick = () => removeBuyItem(item.product_id);
        };
        const readBuyItem = (id) => {
          const readJson = (name) => { try { return JSON.parse(form.querySelector(`[name="${CSS.escape(name)}"]`)?.value || "[]"); } catch { return []; } };
          const variants = readJson(`buy_variants_${id}`);
          const addons = readJson(`buy_addons_${id}`);
          const anyVariants = form.querySelector(`[name="buy_any_variants_${CSS.escape(id)}"]`)?.value !== "false";
          const allowAddons = form.querySelector(`[name="buy_allow_addons_${CSS.escape(id)}"]`)?.value === "true";
          return { product_id: id, min_quantity: Number(form.querySelector(`[name="buy_min_${CSS.escape(id)}"]`)?.value || 0), max_quantity: Number(form.querySelector(`[name="buy_max_${CSS.escape(id)}"]`)?.value || 0), variant_ids: variants, any_variants: anyVariants, addon_ids: addons, allow_addons: allowAddons };
        };
          const openBuyItemPicker = (editingId = null) => {
          const picker = document.createElement("dialog");
          picker.className = "password-dialog entity-dialog promotion-buy-picker";
          let query = "";
          const renderPicker = (configureProduct = null) => {
            picker.classList.toggle("is-configuring", Boolean(configureProduct));
            if (configureProduct) {
              const product = configureProduct;
              const variants = promoVariants(product.id);
              const addons = addonEnabled ? data.productAddons.filter((link) => link.product_id === product.id).map((link) => byId(data.addons, link.addon_id)).filter((addon) => addon?.is_active) : [];
              const prior = editingId === product.id ? readBuyItem(product.id) : null;
              let anyVariants = prior ? prior.any_variants : true;
              let chosenVariants = prior?.variant_ids || [];
              let allowAddons = prior ? prior.allow_addons : addons.length > 0;
              let chosenAddons = prior?.addon_ids || addons.map((addon) => addon.id);
              if (!variants.length) anyVariants = true;
              const drawConfiguration = () => {
                picker.innerHTML = `<div class="panel-title">${editingId ? "Editar ítem de compra" : "Añadir ítem"}</div><div class="promotion-buy-config"><div class="promotion-buy-config-product"><strong>${esc(product.name)}</strong><button type="button" class="rowaction" data-buy-back>Volver a productos</button></div><div class="promotion-buy-quantity"><label class="dialog-label">Mín<input type="number" data-buy-min min="1" max="15" step="1" inputmode="numeric" value="${esc(prior?.min_quantity || 1)}" required></label><label class="dialog-label">Máx<input type="number" data-buy-max min="1" max="15" step="1" inputmode="numeric" value="${esc(prior?.max_quantity || 3)}" required></label></div>${variants.length ? `<label class="promotion-arbitrary-toggle"><span><strong>Cualquier variante</strong><small>La condición acepta cualquiera de las variantes disponibles.</small></span><input type="checkbox" data-buy-any-variant ${anyVariants ? "checked" : ""}><i aria-hidden="true"></i></label><div class="promotion-buy-choice-list" data-buy-variants ${anyVariants ? "hidden" : ""}>${variants.map((variant) => `<label><input type="checkbox" data-buy-variant="${esc(variant.id)}" ${chosenVariants.includes(variant.id) ? "checked" : ""}><span>${esc(variant.name)} · ${money(variant.price)}</span></label>`).join("")}</div>` : '<p class="meta">Este producto no tiene variantes activas.</p>'}${addons.length ? `<label class="promotion-arbitrary-toggle"><span><strong>Permitir agregados para cumplir la condición</strong><small>Solo los agregados seleccionados aquí podrán acompañar el producto.</small></span><input type="checkbox" data-buy-allow-addons ${allowAddons ? "checked" : ""}><i aria-hidden="true"></i></label><div class="promotion-buy-choice-list" data-buy-addons ${allowAddons ? "" : "hidden"}>${addons.map((addon) => `<label><input type="checkbox" data-buy-addon="${esc(addon.id)}" ${chosenAddons.includes(addon.id) ? "checked" : ""}><span>${esc(addon.name)}</span></label>`).join("")}</div>` : ""}<p class="password-error" role="alert" aria-live="polite"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-buy-item-cancel>Cerrar</button><button type="button" class="btn primary" data-buy-item-save disabled>Guardar ítem</button></div></div>`;
                const anySwitch = picker.querySelector("[data-buy-any-variant]");
                const variantList = picker.querySelector("[data-buy-variants]");
                const addonSwitch = picker.querySelector("[data-buy-allow-addons]");
                const addonList = picker.querySelector("[data-buy-addons]");
                const minInput = picker.querySelector("[data-buy-min]");
                const maxInput = picker.querySelector("[data-buy-max]");
                const saveButton = picker.querySelector("[data-buy-item-save]");
                const error = picker.querySelector(".password-error");
                const refresh = () => {
                  const selectedVariants = [...picker.querySelectorAll("[data-buy-variant]:checked")];
                  if (anySwitch && selectedVariants.length === variants.length && variants.length > 0) {
                    anySwitch.checked = true;
                    chosenVariants = [];
                    picker.querySelectorAll("[data-buy-variant]").forEach((field) => { field.checked = false; });
                  }
                  const min = Number(minInput.value);
                  const max = Number(maxInput.value);
                  const selectedVariantCount = picker.querySelectorAll("[data-buy-variant]:checked").length;
                  const selectedAddonCount = picker.querySelectorAll("[data-buy-addon]:checked").length;
                  const validRange = Number.isInteger(min) && Number.isInteger(max) && min >= 1 && max >= min && max <= 15;
                  const validVariants = !anySwitch || anySwitch.checked || selectedVariantCount > 0;
                  const validAddons = !addonSwitch || !addonSwitch.checked || selectedAddonCount > 0;
                  const valid = validRange && validVariants && validAddons;
                  saveButton.disabled = !valid;
                  error.textContent = !validRange
                    ? "El rango debe usar cantidades enteras: mínimo 1 y máximo igual o mayor al mínimo."
                    : !validVariants
                      ? "Elige al menos una variante o activa Cualquier variante."
                      : !validAddons
                        ? "Elige al menos un agregado o desactiva Permitir agregados."
                        : "";
                  if (variantList) variantList.hidden = Boolean(anySwitch?.checked);
                  if (addonList) addonList.hidden = !addonSwitch?.checked;
                };
                anySwitch?.addEventListener("change", () => { if (anySwitch.checked) { chosenVariants = []; picker.querySelectorAll("[data-buy-variant]").forEach((field) => { field.checked = false; }); } refresh(); });
                picker.querySelectorAll("[data-buy-variant]").forEach((field) => field.addEventListener("change", () => { chosenVariants = [...picker.querySelectorAll("[data-buy-variant]:checked")].map((input) => input.dataset.buyVariant); refresh(); }));
                addonSwitch?.addEventListener("change", () => { picker.querySelectorAll("[data-buy-addon]").forEach((field) => { field.checked = addonSwitch.checked; }); refresh(); });
                picker.querySelectorAll("[data-buy-addon]").forEach((field) => field.addEventListener("change", () => { const selected = [...picker.querySelectorAll("[data-buy-addon]:checked")]; chosenAddons = selected.map((input) => input.dataset.buyAddon); if (!selected.length && addonSwitch) addonSwitch.checked = false; refresh(); }));
                minInput.addEventListener("input", refresh);
                maxInput.addEventListener("input", refresh);
                picker.querySelector("[data-buy-back]").onclick = () => renderPicker();
                picker.querySelector("[data-buy-item-cancel]").onclick = () => picker.close();
                picker.querySelector("[data-buy-item-save]").onclick = () => {
                  const min = Number(picker.querySelector("[data-buy-min]").value);
                  const max = Number(picker.querySelector("[data-buy-max]").value);
                  const variantIds = anySwitch?.checked ? [] : [...picker.querySelectorAll("[data-buy-variant]:checked")].map((input) => input.dataset.buyVariant);
                  const addonIds = addonSwitch?.checked ? [...picker.querySelectorAll("[data-buy-addon]:checked")].map((input) => input.dataset.buyAddon) : [];
                  if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < min || max > 15 || (!anySwitch?.checked && !variantIds.length) || (addonSwitch?.checked && !addonIds.length)) { refresh(); return; }
                  drawBuyCard({ product_id: product.id, min_quantity: min, max_quantity: max, any_variants: anySwitch ? anySwitch.checked : true, variant_ids: variantIds, allow_addons: addonSwitch ? addonSwitch.checked : false, addon_ids: addonIds });
                  picker.close(); syncConditionSave();
                };
                refresh();
              };
              drawConfiguration();
              return;
            }
            const eligible = promoProducts().filter((product) => product.is_active && promoVariants(product.id).length > 0 && (product.id === editingId || !form.querySelector(`[data-buy-item="${CSS.escape(product.id)}"]`)));
            const results = ranked(eligible, query);
            picker.innerHTML = `<div class="panel-title">Añadir ítem a Compra cierta</div><label class="promotion-buy-search-label"><span>Buscar producto</span><input class="search catalog-search promotion-buy-search" data-buy-search placeholder="⌕ Buscar producto" value="${esc(query)}" autocomplete="off"></label><div class="promotion-buy-results">${results.map((product) => `<button type="button" class="promotion-buy-result" data-buy-product="${esc(product.id)}"><span><strong>${esc(product.name)}</strong><small>${promoVariants(product.id).length} variante(s) disponible(s)</small></span><span aria-hidden="true">＋</span></button>`).join("") || '<p class="meta">No hay productos disponibles que coincidan con la búsqueda.</p>'}</div><div class="dialog-actions"><button type="button" class="btn secondary" data-buy-item-cancel>Cerrar</button></div>`;
            picker.querySelector("[data-buy-search]").addEventListener("input", (event) => { query = event.target.value; renderPicker(); const input = picker.querySelector("[data-buy-search]"); input.focus(); input.setSelectionRange(query.length, query.length); });
            picker.querySelectorAll("[data-buy-product]").forEach((button) => button.onclick = () => renderPicker(byId(data.products, button.dataset.buyProduct)));
            picker.querySelector("[data-buy-item-cancel]").onclick = () => picker.close();
          };
          renderPicker(editingId ? byId(data.products, editingId) : null);
          document.body.append(picker);
          picker.showModal();
          picker.addEventListener("close", () => picker.remove(), { once: true });
        };
        buyList?.querySelectorAll("[data-buy-edit]").forEach((button) => button.onclick = () => openBuyItemPicker(button.dataset.buyEdit));
        buyList?.querySelectorAll("[data-buy-remove]").forEach((button) => button.onclick = () => removeBuyItem(button.dataset.buyRemove));
        form.querySelector("[data-buy-add]")?.addEventListener("click", () => openBuyItemPicker());
        form.querySelectorAll("[data-buy-tab]").forEach((tab) => tab.addEventListener("click", () => {
          form.querySelectorAll("[data-buy-tab]").forEach((item) => { const active = item === tab; item.classList.toggle("active", active); item.setAttribute("aria-selected", String(active)); });
          form.querySelectorAll("[data-buy-tab-panel]").forEach((panel) => { panel.hidden = panel.dataset.buyTabPanel !== tab.dataset.buyTab; });
        }));
      }
      const dateFields = type === "period" ? [...form.querySelectorAll("[data-promotion-date-value]")] : [];
      const clockFields = type === "daily_window" ? [...form.querySelectorAll("[data-promotion-clock-value]")] : [];
      const refreshClockLabel = (field) => {
        const label = field.closest(".promotion-date-field")?.querySelector("[data-promotion-clock-label]");
        if (label) label.textContent = /^\d{2}:\d{2}$/.test(field.value) ? field.value : "Elige hora";
      };
      clockFields.forEach(refreshClockLabel);
      const openClockPicker = (field) => {
        const isStart = field.name.endsWith("_start");
        const [rawHour, rawMinute] = /^\d{2}:\d{2}$/.test(field.value) ? field.value.split(":").map(Number) : (isStart ? [9, 0] : [17, 0]);
        let selectedHour = rawHour;
        let selectedMinute = rawMinute;
        const picker = document.createElement("dialog");
        picker.className = "promotion-datetime-picker promotion-clock-picker";
        const drawClockPicker = () => {
          picker.innerHTML = `<div class="promotion-datetime-head"><div><span class="eyebrow">Lapso diario</span><h2>${esc(field.closest(".promotion-date-field")?.querySelector("span")?.textContent || "Hora")}</h2></div><button type="button" class="icon" data-clock-close aria-label="Cerrar selector">×</button></div><div class="promotion-clock-preview" aria-live="polite">${String(selectedHour).padStart(2, "0")}<span>:</span>${String(selectedMinute).padStart(2, "0")}</div><div class="promotion-date-time"><label>Hora<select data-clock-hour>${Array.from({ length: 24 }, (_, hour) => `<option value="${hour}" ${hour === selectedHour ? "selected" : ""}>${String(hour).padStart(2, "0")}</option>`).join("")}</select></label><label>Minuto<select data-clock-minute>${Array.from({ length: 60 }, (_, minute) => `<option value="${minute}" ${minute === selectedMinute ? "selected" : ""}>${String(minute).padStart(2, "0")}</option>`).join("")}</select></label></div><p class="promotion-date-minimum">Todos los minutos están disponibles. Este horario se aplica cada día.</p><div class="promotion-date-actions"><button type="button" class="btn secondary" data-clock-cancel>Cancelar</button><button type="button" class="btn primary" data-clock-apply>Usar hora</button></div>`;
          picker.querySelector("[data-clock-close]").onclick = () => picker.close();
          picker.querySelector("[data-clock-cancel]").onclick = () => picker.close();
          picker.querySelector("[data-clock-hour]").onchange = (event) => { selectedHour = Number(event.target.value); drawClockPicker(); };
          picker.querySelector("[data-clock-minute]").onchange = (event) => { selectedMinute = Number(event.target.value); drawClockPicker(); };
          picker.querySelector("[data-clock-apply]").onclick = () => {
            field.value = `${String(selectedHour).padStart(2, "0")}:${String(selectedMinute).padStart(2, "0")}`;
            field.dispatchEvent(new Event("input", { bubbles: true }));
            field.dispatchEvent(new Event("change", { bubbles: true }));
            refreshClockLabel(field); syncConditionSave(); picker.close();
          };
        };
        drawClockPicker();
        document.body.append(picker);
        picker.showModal();
        picker.addEventListener("close", () => picker.remove(), { once: true });
      };
      clockFields.forEach((field) => field.closest(".promotion-date-field")?.querySelector("[data-promotion-clock-trigger]")?.addEventListener("click", () => openClockPicker(field)));
      const dateValue = (field) => field?.value ? new Date(field.value) : null;
      const minimumFor = (field) => {
        if (field.name.endsWith("_end")) {
          const start = form.querySelector(`[name="${CSS.escape(field.name.replace(/_end$/, "_start"))}"]`);
          const startValue = dateValue(start);
          const minimumStart = new Date(Math.ceil((Date.now() + 5 * 60000 + 1) / 60000) * 60000);
          return new Date(Math.max(startValue?.getTime() || minimumStart.getTime(), minimumStart.getTime()) + 20 * 60000);
        }
        return new Date(Math.ceil((Date.now() + 5 * 60000 + 1) / 60000) * 60000);
      };
      const refreshDateLabel = (field) => {
        const label = field.closest(".promotion-date-field")?.querySelector("[data-promotion-date-label]");
        const value = dateValue(field);
        if (label) label.textContent = value && Number.isFinite(value.getTime())
          ? value.toLocaleString("es-PE", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
          : "Elige fecha y hora";
      };
      const adjustPeriod = () => {
        if (type !== "period") return;
        const start = form.querySelector('[data-promotion-date-value][name$="_start"]');
        const end = form.querySelector('[data-promotion-date-value][name$="_end"]');
        if (!start || !end) return;
        const minStart = minimumFor(start);
        if (editingExisting && dateValue(start) && dateValue(start) < minStart) {
          dateFields.forEach(refreshDateLabel);
          return;
        }
        if (!dateValue(start) || dateValue(start) < minStart) start.value = dateTimeLocalValue(minStart);
        const minEnd = minimumFor(end);
        if (!dateValue(end) || dateValue(end) < minEnd) end.value = dateTimeLocalValue(minEnd);
        dateFields.forEach(refreshDateLabel);
      };
      const openDatePicker = (field) => {
        const minValue = minimumFor(field);
        const current = dateValue(field);
        let selected = current && current >= minValue ? new Date(current) : new Date(minValue);
        let month = new Date(selected.getFullYear(), selected.getMonth(), 1);
        const picker = document.createElement("dialog");
        picker.className = "promotion-datetime-picker";
        const drawPicker = () => {
          if (selected < minimumFor(field)) {
            selected = new Date(minimumFor(field));
            month = new Date(selected.getFullYear(), selected.getMonth(), 1);
          }
          const year = month.getFullYear();
          const monthIndex = month.getMonth();
          const firstWeekday = (new Date(year, monthIndex, 1).getDay() + 6) % 7;
          const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
          const monthName = month.toLocaleDateString("es-PE", { month: "long", year: "numeric" });
          const startBoundary = minimumFor(field);
          const weekdays = ["L", "M", "X", "J", "V", "S", "D"];
          const dayButtons = Array.from({ length: firstWeekday + daysInMonth }, (_, index) => {
            if (index < firstWeekday) return '<span class="promotion-date-empty" aria-hidden="true"></span>';
            const day = index - firstWeekday + 1;
            const dayDate = new Date(year, monthIndex, day);
            const disabled = new Date(year, monthIndex, day, 23, 59) < startBoundary;
            const active = selected.getFullYear() === year && selected.getMonth() === monthIndex && selected.getDate() === day;
            const today = new Date().toDateString() === dayDate.toDateString();
            return `<button type="button" class="promotion-date-day ${active ? "selected" : ""} ${today ? "today" : ""}" data-promotion-day="${day}" ${disabled ? "disabled" : ""} aria-pressed="${active}">${day}</button>`;
          }).join("");
          const sameMinDay = selected.toDateString() === startBoundary.toDateString();
          const availableHours = Array.from({ length: 24 }, (_, hour) => hour)
            .filter((hour) => !sameMinDay || hour >= startBoundary.getHours());
          const availableMinutes = Array.from({ length: 60 }, (_, minute) => minute)
            .filter((minute) => !sameMinDay || selected.getHours() !== startBoundary.getHours() || minute >= startBoundary.getMinutes());
          const hours = availableHours.map((hour) => `<option value="${hour}" ${selected.getHours() === hour ? "selected" : ""}>${String(hour).padStart(2, "0")}</option>`).join("");
          const minutes = availableMinutes.map((minute) => `<option value="${minute}" ${selected.getMinutes() === minute ? "selected" : ""}>${String(minute).padStart(2, "0")}</option>`).join("");
          picker.innerHTML = `<div class="promotion-datetime-head"><div><span class="eyebrow">Seleccionar</span><h2>${esc(field.closest(".promotion-date-field")?.querySelector("span")?.textContent || "Fecha y hora")}</h2></div><button type="button" class="icon" data-date-picker-close aria-label="Cerrar selector">×</button></div><div class="promotion-date-calendar"><div class="promotion-date-month"><button type="button" data-month-step="-1" aria-label="Mes anterior">‹</button><strong>${esc(monthName.charAt(0).toLocaleUpperCase("es-PE") + monthName.slice(1))}</strong><button type="button" data-month-step="1" aria-label="Mes siguiente">›</button></div><div class="promotion-date-grid">${weekdays.map((day) => `<span class="promotion-date-weekday">${day}</span>`).join("")}${dayButtons}</div></div><div class="promotion-date-time"><label>Hora<select data-promotion-hour>${hours}</select></label><label>Minuto<select data-promotion-minute>${minutes}</select></label></div><p class="promotion-date-minimum">Disponible desde ${esc(startBoundary.toLocaleString("es-PE", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }))}</p><div class="promotion-date-actions"><button type="button" class="btn secondary" data-date-picker-cancel>Cancelar</button><button type="button" class="btn primary" data-date-picker-apply>Usar fecha</button></div>`;
          picker.querySelector("[data-date-picker-close]").onclick = () => picker.close();
          picker.querySelector("[data-date-picker-cancel]").onclick = () => picker.close();
          picker.querySelectorAll("[data-month-step]").forEach((button) => button.onclick = () => {
            month = new Date(year, monthIndex + Number(button.dataset.monthStep), 1);
            const day = Math.min(selected.getDate(), new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate());
            selected = new Date(month.getFullYear(), month.getMonth(), day, selected.getHours(), selected.getMinutes());
            drawPicker();
          });
          picker.querySelectorAll("[data-promotion-day]").forEach((button) => button.onclick = () => { selected.setDate(Number(button.dataset.promotionDay)); drawPicker(); });
          picker.querySelector("[data-promotion-hour]").onchange = (event) => { selected.setHours(Number(event.target.value)); drawPicker(); };
          picker.querySelector("[data-promotion-minute]").onchange = (event) => { selected.setMinutes(Number(event.target.value)); drawPicker(); };
          picker.querySelector("[data-date-picker-apply]").onclick = () => {
            selected.setSeconds(0, 0);
            if (selected < minimumFor(field)) { selected = new Date(minimumFor(field)); drawPicker(); return; }
            field.value = dateTimeLocalValue(selected);
            field.dispatchEvent(new Event("input", { bubbles: true }));
            field.dispatchEvent(new Event("change", { bubbles: true }));
            adjustPeriod(); syncConditionSave(); picker.close();
          };
        };
        drawPicker();
        document.body.append(picker);
        picker.showModal();
        const timer = setInterval(() => { if (!picker.open) return; if (selected < minimumFor(field)) selected = new Date(minimumFor(field)); drawPicker(); }, 15000);
        picker.addEventListener("close", () => { clearInterval(timer); picker.remove(); }, { once: true });
      };
      dateFields.forEach((field) => {
        field.closest(".promotion-date-field")?.querySelector("[data-promotion-date-trigger]")?.addEventListener("click", () => openDatePicker(field));
      });
      adjustPeriod();
      const conditionTimer = setInterval(adjustPeriod, 15000);
      const buySelectionIsValid = (productId, min, max, anyVariants, variantIds, allowAddons, addonIds) => {
        const product = byId(data.products, productId);
        if (!product?.is_active || product.product_kind !== "standard" || !Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < min || max > 15) return false;
        if (!anyVariants) {
          const activeVariantIds = new Set(data.variants.filter((variant) => variant.product_id === productId && variant.is_active).map((variant) => variant.id));
          if (!variantIds.length || variantIds.some((id) => !activeVariantIds.has(id))) return false;
        }
        if (allowAddons) {
          if (!catalogFeatureEnabled("catalog_addons_enabled") || !addonIds.length) return false;
          const availableAddonIds = new Set(data.productAddons.filter((link) => link.product_id === productId).map((link) => byId(data.addons, link.addon_id)).filter((addon) => addon?.is_active).map((addon) => addon.id));
          if (addonIds.some((id) => !availableAddonIds.has(id))) return false;
        } else if (addonIds.length) return false;
        return true;
      };
      const syncConditionSave = () => {
        const save = form.querySelector("[data-condition-save]");
        let complete = form.checkValidity();
        if (type === "coupon" && !form.querySelector('[name$="_code"]:checked')) complete = false;
        if (type === "location" && !form.querySelector('[name$="_location"]:checked')) complete = false;
        if (type === "weekday" && !form.querySelector('[name$="_day"]:checked')) complete = false;
        if (type === "period") {
          const start = dateValue(form.querySelector('[data-promotion-date-value][name$="_start"]'));
          const end = dateValue(form.querySelector('[data-promotion-date-value][name$="_end"]'));
          if (!start || !end || start < minimumFor(form.querySelector('[data-promotion-date-value][name$="_start"]')) || end < new Date(start.getTime() + 20 * 60000)) complete = false;
        }
        if (type === "daily_window") {
          const start = form.querySelector('[data-promotion-clock-value][name$="_start"]')?.value || "";
          const end = form.querySelector('[data-promotion-clock-value][name$="_end"]')?.value || "";
          if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end) || start === end) complete = false;
        }
        if (primary && type === "cartwide" && !cartwideTrigger(form.elements.cart_threshold?.value).valid) complete = false;
        if (primary && type === "fixed_bundle") {
          const values = new FormData(form);
          const items = values.getAll("fixed_product");
          const total = items.reduce((sum, id) => sum + Number(values.get(`fixed_qty_${id}`) || 0), 0);
          if (!items.length || total > 35 || items.some((id) => {
            const quantity = Number(values.get(`fixed_qty_${id}`));
            const variant = values.get(`fixed_variant_${id}`);
            return !variant || !Number.isInteger(quantity) || quantity < 1 || quantity > 15;
          })) complete = false;
        }
        if (primary && type === "bcgc") {
          const values = new FormData(form);
          const items = values.getAll("buy_product");
          const hasAlternative = items.length || values.getAll("buy_category").length || values.getAll("buy_tag").length || values.getAll("buy_group").length;
          const readJson = (name) => { try { return JSON.parse(String(values.get(name) || "[]")); } catch { return []; } };
          if (!hasAlternative || items.some((id) => {
            const min = Number(values.get(`buy_min_${id}`));
            const max = Number(values.get(`buy_max_${id}`));
            const anyVariants = values.get(`buy_any_variants_${id}`) !== "false";
            const variants = readJson(`buy_variants_${id}`);
            const allowsAddons = values.get(`buy_allow_addons_${id}`) === "true";
            const addons = readJson(`buy_addons_${id}`);
            return !buySelectionIsValid(id, min, max, anyVariants, variants, allowsAddons, addons);
          })) complete = false;
        }
        if (save) save.disabled = !complete;
      };
      const conditionTupleDraft = new Map(builder.values);
      if (primary && type === "fixed_bundle" && !readOnly) wireTuplePicker(form, "fixed", conditionTupleDraft, syncConditionSave);
      form.addEventListener("input", syncConditionSave);
      form.addEventListener("change", syncConditionSave);
      syncConditionSave();
      modal.querySelector("[data-condition-close]").onclick = () => modal.close();
      const saveConditionConfiguration = () => {
        if (readOnly) return;
        const error = modal.querySelector(".password-error");
        if (!form.checkValidity()) { form.reportValidity(); return; }
        if (type === "coupon" && !form.querySelector('[name$="_code"]:checked')) { error.textContent = "Selecciona un cupón activo para continuar."; return; }
        if (type === "location") {
          const locationId = new FormData(form).get(`${prefix}_location`);
          const location = activePromotionLocations().find((item) => item.id === locationId);
          if (!location) { error.textContent = "Selecciona una sede activa para continuar."; return; }
          if (selectedPromotionLocationIds(index).includes(locationId)) { error.textContent = "Cada sede solo puede añadirse una vez."; return; }
        }
        if (type === "weekday" && !form.querySelector('[name$="_day"]:checked')) { error.textContent = "Elige al menos un día de la semana."; return; }
        if (type === "period") {
          const start = new Date(form.querySelector('[name$="_start"]').value);
          const end = new Date(form.querySelector('[name$="_end"]').value);
          if (start.getTime() < minimumFor(form.querySelector('[data-promotion-date-value][name$="_start"]')).getTime() || end.getTime() < start.getTime()+20*60000) { error.textContent = "El inicio debe quedar al menos cinco minutos adelante y la caducidad veinte minutos después."; return; }
        }
        if (type === "daily_window" && form.querySelector('[name$="_start"]').value === form.querySelector('[name$="_end"]').value) { error.textContent = "Elige horas distintas para el inicio y el final del lapso."; return; }
        if (primary && type === "cartwide") {
          const { trigger, valid } = cartwideTrigger(form.elements.cart_threshold.value);
          if (!valid) {
            error.textContent = "El monto gatillo debe estar entre S/ 0.10 y S/ 800.00.";
            return;
          }
          builder.values.set("cart_threshold", formatPromotionAmount(trigger));
          builder.primaryConditionSnapshot = { type: "cartwide", trigger };
        }
        if (primary && type === "fixed_bundle") {
          const values = new FormData(form);
          const selected = values.getAll("fixed_product");
          const total = selected.reduce((sum, id) => sum + Number(values.get(`fixed_qty_${id}`) || 0), 0);
          if (!selected.length || total > 35 || selected.some((id) => !values.get(`fixed_variant_${id}`) || Number(values.get(`fixed_qty_${id}`)) < 1 || Number(values.get(`fixed_qty_${id}`)) > 15)) { error.textContent = "Añade productos con variante y cantidad válida; la tupla admite hasta 35 unidades y 15 por producto."; return; }
        }
        if (primary && type === "bcgc") {
          const values = new FormData(form);
          const selected = values.getAll("buy_product");
          const readJson = (name) => { try { return JSON.parse(String(values.get(name) || "[]")); } catch { return []; } };
          if (!selected.length && !values.getAll("buy_category").length && !values.getAll("buy_tag").length && !values.getAll("buy_group").length) { error.textContent = "Añade al menos un ítem, categoría, etiqueta o grupo de categorías."; return; }
          if (selected.some((id) => !buySelectionIsValid(id, Number(values.get(`buy_min_${id}`)), Number(values.get(`buy_max_${id}`)), values.get(`buy_any_variants_${id}`) !== "false", readJson(`buy_variants_${id}`), values.get(`buy_allow_addons_${id}`) === "true", readJson(`buy_addons_${id}`)))) { error.textContent = "Revisa el rango entero, las variantes activas y los agregados disponibles de cada ítem."; return; }
        }
        try {
          saveConditionDraft(form, { type, primary });
        } catch (saveError) {
          error.textContent = saveError.message || "No se pudo guardar la condición.";
          return;
        }
        if (primary) {
          if (previousPrimary !== type) {
            clearConsequenceDraft();
            if (previousPrimary === "bcgc") for (const key of [...builder.values.keys()]) if (key.startsWith("buy_")) builder.values.delete(key);
          }
          builder.primary = type;
          builder.primaryCondition = true;
        }
        else if (!editingExisting) builder.conditions.push(type);
        modal.close(); draw(); onSaved?.();
      };
      modal.querySelector("[data-condition-save]")?.addEventListener("click", saveConditionConfiguration);
      form.onsubmit = (event) => { event.preventDefault(); saveConditionConfiguration(); };
      modal.addEventListener("close", () => { clearInterval(conditionTimer); if (primary && !builder.primaryCondition) builder.primary = previousPrimary; modal.remove(); }, {once:true});
      modal.showModal();
    };
    const draw = () => {
      const conditionCards = builder.conditions.map((type,index) => `<article class="promotion-condition-card"><strong>${esc({coupon:"Por cupón",location:"Sede específica",period:"Periodo de vigencia",weekday:"Día de la semana",daily_window:"Lapso diario"}[type] || type)}</strong><span class="meta">${esc(conditionSummary(type,index))}</span><button type="button" class="rowaction" data-condition-view="${index}">Ver</button><button type="button" class="rowaction" data-condition-edit="${index}">Editar</button><button type="button" class="rowaction danger-action" data-condition-remove="${index}">Eliminar</button></article>`).join("");
      const primaryName = { cartwide: "Monto gatillo del carrito", fixed_bundle: "Tupla específica de productos", bcgc: "Compra ciertos ítems, recibe ciertos ítems" }[builder.primary];
      const consequenceTitle = builder.primary === "bcgc" ? ({bundle:"Tupla a precio especial",discount_all:"Descuento global a la compra",discount_each:"Precio especial para un producto"}[builder.get] || "Beneficio en la compra de ciertos ítems") : ({cartwide:"Descuento fijo por monto gatillo",fixed_bundle:"Precio fijo para la tupla"}[builder.primary] || "Consecuencia");
      d.innerHTML = `<form method="dialog"><div class="panel-title">${existing ? "Editar promoción" : "Crear promoción"}</div><nav class="promotion-editor-tabs" aria-label="Editor de promoción"><button type="button" class="active" data-editor-tab="conditions">Condiciones</button><button type="button" data-editor-tab="consequences">Consecuencias</button></nav><div class="promotion-editor-layout"><aside class="promotion-editor-basics"><label class="dialog-label">Nombre<input name="name" maxlength="100" required placeholder="Ej. Almuerzo de miércoles"></label><label class="dialog-label">Aclaraciones para el equipo<textarea name="note" maxlength="2000" placeholder="Escribe aquí políticas que quieras aclarar para que los empleados tengan mejor panorama"></textarea></label><label class="dialog-label">Máximo de usos de esta promoción por pedido<input type="number" name="max_claims" min="1" max="5" step="1" value="1" required readonly aria-readonly="true"></label></aside><div class="promotion-editor-panels"><section class="promotion-editor-section" data-editor-panel="conditions"><label class="promotion-arbitrary-toggle"><span><strong>Condición arbitraria</strong><small>Se puede aplicar sin cumplir otras condiciones y solicita contraseña al aplicarla.</small></span><input type="checkbox" data-arbitrary-toggle aria-label="Usar condición arbitraria" ${builder.conditions.includes("arbitrary") ? "checked" : ""}><i aria-hidden="true"></i></label><div class="promotion-condition-list" data-condition-list ${builder.conditions.includes("arbitrary") ? "hidden" : ""}>${conditionCards}</div><button type="button" class="promotion-add-condition-card" data-add-condition ${builder.conditions.includes("arbitrary") ? "hidden" : ""}>＋ Añadir condición</button></section><section class="promotion-editor-section" data-editor-panel="consequences"><div class="promotion-consequence-list">${builder.consequenceSelected ? `<article class="promotion-condition-card promotion-consequence-card"><strong>${esc(consequenceTitle)}</strong><span class="meta">Una consecuencia configurada</span><button type="button" class="rowaction" data-view-consequence>Ver</button><button type="button" class="rowaction" data-edit-consequence>Editar</button><button type="button" class="rowaction danger-action" data-remove-consequence>Eliminar</button></article>` : ""}</div><button type="button" class="promotion-add-condition-card" data-add-consequence ${builder.consequenceSelected ? "hidden" : ""}>＋ Añadir consecuencia</button></section></div></div>${storedRuleInputs()}<p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel-promotion>Cerrar</button><button type="submit" class="btn primary" disabled>${existing ? "Guardar cambios" : "Crear promoción"}</button></div></form>`;
      restore();
      const editorForm = d.querySelector("form");
      editorForm?.addEventListener("input", capture);
      editorForm?.addEventListener("change", capture);
      const basics = d.querySelector(".promotion-editor-basics");
      const actions = d.querySelector(".dialog-actions");
      if (basics && actions) basics.append(actions);
      const conditionPanel = d.querySelector('[data-editor-panel="conditions"]');
      const consequencePanel = d.querySelector('[data-editor-panel="consequences"]');
      const arbitraryToggle = d.querySelector("[data-arbitrary-toggle]");
      const openConditionPicker = () => {
        const picker = document.createElement("dialog");
        picker.className = "password-dialog entity-dialog promotion-condition-picker";
        const option = (label, type, primary = false, disabled = false) => `<button type="button" data-picker-type="${type}" data-picker-primary="${primary}" ${disabled ? "disabled" : ""}>${label}</button>`;
        const availableLocations = activePromotionLocations().filter((location) => !selectedPromotionLocationIds().includes(location.id));
        const showLocationCondition = activePromotionLocations().length > 1;
        picker.innerHTML = `<div class="promotion-condition-picker-list"><section><strong>Primarias</strong><small>Solo puedes elegir una; es compatible con secundarias y cupón.</small>${option("Compra ciertos ítems, recibe ciertos ítems","bcgc",true,builder.primaryCondition)}${option("Monto gatillo del carrito","cartwide",true,builder.primaryCondition)}${option("Tupla específica de productos","fixed_bundle",true,builder.primaryCondition)}</section><section><strong>Secundarias</strong><small>Se combinan con AND; puedes añadir una sede por tarjeta y las sedes elegidas forman las opciones permitidas.</small>${option("Periodo de vigencia","period",false,builder.conditions.includes("period"))}${option("Día de la semana","weekday",false,builder.conditions.includes("weekday"))}${option("Lapso diario","daily_window",false,builder.conditions.includes("daily_window"))}${showLocationCondition ? option("Sede específica","location",false,availableLocations.length === 0) : ""}${option("Canal de venta · Próximamente","channel",false,true)}</section><section><strong>Cupón</strong>${option("Por cupón","coupon",false,builder.conditions.includes("coupon"))}</section></div><button type="button" class="btn secondary promotion-picker-close">Cerrar</button>`;
        document.body.append(picker);
        picker.querySelector(".promotion-picker-close").onclick = () => picker.close();
        picker.querySelectorAll("[data-picker-type]").forEach((button) => button.onclick = () => {
          const type = button.dataset.pickerType; const primary = button.dataset.pickerPrimary === "true";
          openConditionConfig(type, primary ? 0 : builder.conditions.length, primary, () => picker.close());
        });
        picker.addEventListener("close", () => picker.remove(), {once:true});
        picker.showModal();
      };
      if (conditionPanel) {
        const list = conditionPanel.querySelector("[data-condition-list]");
        const add = conditionPanel.querySelector("[data-add-condition]");
        add.onclick = openConditionPicker;
        if (builder.primary && builder.primaryCondition) {
          const card = document.createElement("article"); card.className = "promotion-condition-card";
          card.innerHTML = `<div class="promotion-rule-card-head"><strong>${esc(primaryName)}</strong><span class="meta">Condición primaria</span><button type="button" class="rowaction" data-view-primary>Ver</button><button type="button" class="rowaction" data-edit-primary>Editar</button><button type="button" class="rowaction danger-action" data-remove-primary>Eliminar</button></div>${primaryConditionHtml()}`;
          list.append(card);
          for (const field of card.querySelectorAll("[name]")) {
            const saved = builder.values.get(field.name);
            if (saved === undefined) continue;
            if (field.type === "checkbox" || field.type === "radio") {
              const selected = Array.isArray(saved) ? saved.map(String) : [String(saved)];
              field.checked = selected.includes(field.value);
            } else field.value = saved;
          }
          wirePromotionValueInputs(card);
          if (builder.primary === "fixed_bundle" && builder.primaryCondition) wireTuplePicker(card, "fixed", builder.values, () => { capture(); updateSaveState(); });
          card.querySelector("[data-view-primary]").onclick = () => openConditionConfig(builder.primary, 0, true, null, true);
          card.querySelector("[data-edit-primary]").onclick = () => openConditionConfig(builder.primary, 0, true);
          card.querySelector("[data-remove-primary]").onclick = () => {
            capture();
            for (const key of [...builder.values.keys()]) if (/^(buy_|fixed_|cart_)/.test(key)) builder.values.delete(key);
            builder.primary = null;
            builder.primaryCondition = false;
            builder.primaryConditionSnapshot = null;
            clearConsequenceDraft();
            draw();
          };
        }
        list?.querySelectorAll("[data-condition-view]").forEach((button) => button.onclick = () => openConditionConfig(builder.conditions[Number(button.dataset.conditionView)], Number(button.dataset.conditionView), false, null, true));
        list?.querySelectorAll("[data-condition-edit]").forEach((button) => button.onclick = () => openConditionConfig(builder.conditions[Number(button.dataset.conditionEdit)], Number(button.dataset.conditionEdit), false));
        list?.querySelectorAll("[data-condition-remove]").forEach((button) => button.onclick = () => {
          const index = Number(button.dataset.conditionRemove); const prefix = `condition_${index}_`;
          builder.conditions.splice(index,1);
          const next = new Map();
          for (const [name,value] of builder.values.entries()) {
            const match = name.match(/^condition_(\d+)_(.*)$/);
            if (!match) { next.set(name,value); continue; }
            const current = Number(match[1]);
            if (current < index) next.set(name,value);
            else if (current > index) next.set(`condition_${current-1}_${match[2]}`,value);
          }
          builder.values = next;
          if (!builder.primaryCondition && builder.conditions.length === 0) clearConsequenceDraft();
          draw();
        });
        arbitraryToggle.onchange = () => {
          capture();
          builder.conditions = arbitraryToggle.checked ? ["arbitrary"] : [];
          builder.primaryCondition = false;
          if (!arbitraryToggle.checked && !builder.primaryCondition) clearConsequenceDraft();
          draw();
        };
      }
      const openConsequenceConfig = (type, readOnly = false) => {
        const previousType = builder.primary;
        const previousGet = builder.get;
        builder.primary = type;
        const modal = document.createElement("dialog");
        modal.className = "password-dialog entity-dialog promotion-condition-dialog promotion-consequence-config";
        const openConsequenceFields = () => primaryHtml(consequenceDraft).replace(/class="([^"]*\bpromotion-rule-card\b[^"]*)"/g, (_match, classes) => `class="${classes.includes("is-open") ? classes : `${classes} is-open`}"`);
        const consequenceDraft = new Map(builder.values);
        for (const [name, value] of builder.consequenceValues) consequenceDraft.set(name, value);
        const captureConsequenceForm = () => {
          for (const field of modal.querySelectorAll(".promotion-condition-dialog-body [name]")) {
            if (field.closest("[data-tuple-editor]")) continue;
            if (field.type === "checkbox" || field.type === "radio") {
              const checked = [...modal.querySelectorAll(`[name="${CSS.escape(field.name)}"]:checked`)].map((item) => item.value);
              consequenceDraft.set(field.name, checked);
            } else consequenceDraft.set(field.name, field.value);
          }
          if (builder.get === "bundle") {
            const submitted = new FormData(modal.querySelector("form"));
            const ids = submitted.getAll("get_product").map(String);
            consequenceDraft.set("get_product", ids);
            for (const id of ids) {
              consequenceDraft.set(`get_variant_${id}`, String(submitted.get(`get_variant_${id}`) || ""));
              consequenceDraft.set(`get_qty_${id}`, String(submitted.get(`get_qty_${id}`) || "1"));
              consequenceDraft.set(`get_addon_${id}`, submitted.getAll(`get_addon_${id}`).map(String));
            }
          }
        };
        const drawConsequenceFields = () => {
          modal.querySelector(".promotion-condition-dialog-body").innerHTML = openConsequenceFields();
          for (const field of modal.querySelectorAll(".promotion-condition-dialog-body [name]")) {
            if (field.closest("[data-tuple-editor]")) continue;
            const saved = consequenceDraft.get(field.name);
            if (saved !== undefined) field.type === "checkbox" ? field.checked = Array.isArray(saved) ? saved.includes(field.value) : String(saved) === field.value : field.value = Array.isArray(saved) ? saved[0] || "" : saved;
            if (readOnly) field.disabled = true;
          }
          if (readOnly) modal.querySelectorAll(".promotion-condition-dialog-body button").forEach((field) => { field.disabled = true; });
          wirePromotionValueInputs(modal);
          if (builder.get === "bundle" && !readOnly) wireTuplePicker(modal.querySelector(".promotion-condition-dialog-body"), "get", consequenceDraft, () => { refreshBundleTotal(); updateConsequenceSave(); });
          modal.querySelectorAll("[data-consequence-option]").forEach((button) => button.addEventListener("click", () => {
            captureConsequenceForm(); builder.get = button.dataset.consequenceOption; drawConsequenceFields();
          }));
          modal.querySelector("[data-remove-consequence-type]")?.addEventListener("click", () => {
            captureConsequenceForm(); builder.get = null;
            for (const key of ["get_product","get_price","all_discount_type","all_discount_value","all_include_addons","each_product","each_any_variants","each_variants","each_allow_addons","each_addons","each_type","each_value"]) consequenceDraft.delete(key);
            drawConsequenceFields();
          });
          modal.querySelector('[name="each_product"]')?.addEventListener("change", (event) => {
            captureConsequenceForm(); consequenceDraft.set("each_product", event.target.value); consequenceDraft.delete("each_variants"); consequenceDraft.delete("each_addons"); drawConsequenceFields();
          });
          modal.querySelector('[name="each_any_variants"]')?.addEventListener("change", (event) => { captureConsequenceForm(); consequenceDraft.set("each_any_variants", event.target.checked ? "true" : "false"); consequenceDraft.delete("each_variants"); drawConsequenceFields(); });
          modal.querySelector('[name="each_allow_addons"]')?.addEventListener("change", (event) => { captureConsequenceForm(); consequenceDraft.set("each_allow_addons", event.target.checked ? "true" : "false"); if (!event.target.checked) consequenceDraft.delete("each_addons"); drawConsequenceFields(); });
          modal.querySelector('[name="each_type"]')?.addEventListener("change", (event) => { captureConsequenceForm(); consequenceDraft.set("each_type", event.target.value); drawConsequenceFields(); });
          const refreshBundleTotal = () => {
            const output = modal.querySelector("[data-bundle-current-total]");
            if (!output) return;
            let total = 0;
            for (const field of modal.querySelectorAll('[name="get_product"]')) {
              const id = field.value;
              const variantId = modal.querySelector(`[name="get_variant_${CSS.escape(id)}"]`)?.value;
              const variant = byId(data.variants, variantId);
              const quantity = Math.max(1, Number(modal.querySelector(`[name="get_qty_${CSS.escape(id)}"]`)?.value || 1));
              if (variant) total += Number(variant.price) * quantity;
              for (const addonInput of modal.querySelectorAll(`[name="get_addon_${CSS.escape(id)}"]`)) {
                const addon = byId(data.addons, addonInput.value);
                if (addon) total += Number(addon.price) * quantity;
              }
            }
            output.textContent = money(total);
          };
          modal.querySelector(".promotion-condition-dialog-body")?.addEventListener("input", refreshBundleTotal);
          modal.querySelector(".promotion-condition-dialog-body")?.addEventListener("change", refreshBundleTotal);
          refreshBundleTotal();
          updateConsequenceSave();
        };
        modal.innerHTML = `<form method="dialog"><div class="panel-title">${readOnly ? "Ver consecuencia" : builder.consequenceSelected ? "Editar consecuencia" : "Configurar consecuencia"}</div><div class="promotion-condition-dialog-body"></div><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-consequence-cancel>Cerrar</button>${readOnly ? "" : '<button type="button" class="btn primary" data-consequence-save disabled>Guardar</button>'}</div></form>`;
        const updateConsequenceSave = () => {
          const form = modal.querySelector("form"); const save = modal.querySelector("[data-consequence-save]");
          if (!save) return;
          const tupleComplete = (prefix) => {
            const rows = [...form.querySelectorAll(`[name="${prefix}_product"]`)].map((field) => field.closest("[data-tuple-item]"));
            return rows.length > 0 && rows.every((row) => {
              const id = row?.dataset.tupleItem;
              const variant = form.elements.namedItem(`${prefix}_variant_${id}`); const quantity = form.elements.namedItem(`${prefix}_qty_${id}`);
              const record = byId(data.variants, variant?.value);
              return Boolean(record?.is_active && record.product_id === id) && Number.isInteger(Number(quantity?.value)) && Number(quantity.value) >= 1 && Number(quantity.value) <= 15;
            }) && rows.reduce((sum, row) => sum + Number(form.elements.namedItem(`${prefix}_qty_${row?.dataset.tupleItem}`)?.value || 0), 0) <= 35;
          };
          const valid = builder.primary === "cartwide" ? Boolean(Number(form.elements.cart_discount_value?.value) > 0 && Number(form.elements.cart_discount_value.value) <= 800)
            : builder.primary === "fixed_bundle" ? Boolean(tupleComplete("fixed") && Number.isFinite(Number(form.elements.fixed_price?.value)) && Number(form.elements.fixed_price.value) >= 0)
            : builder.primary === "bcgc" && builder.get === "bundle" ? Boolean(tupleComplete("get") && Number.isFinite(Number(form.elements.get_price?.value)) && Number(form.elements.get_price.value) >= 0)
            : builder.primary === "bcgc" && builder.get === "discount_all" ? Boolean(Number(form.elements.all_discount_value?.value) > 0 && (form.elements.all_discount_type?.value !== "percent" || Number(form.elements.all_discount_value.value) <= 100))
            : builder.primary === "bcgc" && builder.get === "discount_each" ? Boolean(form.elements.each_product?.value && promoVariants(form.elements.each_product.value).length && (form.elements.each_any_variants?.checked || form.querySelectorAll('[name="each_variant_ids"]:checked').length) && (!form.elements.each_allow_addons?.checked || form.querySelectorAll('[name="each_addon_ids"]:checked').length) && Number(form.elements.each_value?.value) > 0 && Number(form.elements.each_value?.value) <= 800 && (form.elements.each_type?.value !== "percent" || Number(form.elements.each_value.value) <= 100)) : false;
          save.disabled = !valid || !form.checkValidity();
        };
        drawConsequenceFields();
        modal.querySelector(".promotion-condition-dialog-body").addEventListener("input", updateConsequenceSave);
        modal.querySelector(".promotion-condition-dialog-body").addEventListener("change", updateConsequenceSave);
        modal.querySelector("[data-consequence-cancel]").onclick = () => { builder.primary = previousType; builder.get = previousGet; modal.close(); };
        modal.querySelector("[data-consequence-save]")?.addEventListener("click", () => {
          const form = modal.querySelector("form");
          captureConsequenceForm();
          if ((builder.primary === "bcgc" && !builder.get) || !form.checkValidity()) { form.reportValidity(); return; }
          if (builder.get === "bundle" && !form.querySelectorAll('[name="get_product"]').length) { modal.querySelector(".password-error").textContent = "Añade al menos un producto a la tupla que se entregará."; return; }
          if (builder.get === "discount_each" && (!form.elements.each_product?.value || !promoVariants(form.elements.each_product.value).length || (!form.elements.each_any_variants?.checked && !form.querySelectorAll('[name="each_variant_ids"]:checked').length) || (form.elements.each_allow_addons?.checked && !form.querySelectorAll('[name="each_addon_ids"]:checked').length))) { modal.querySelector(".password-error").textContent = "Completa producto, variantes activas y agregados permitidos."; return; }
          const nextValues = new Map(builder.values);
          for (const key of [...nextValues.keys()]) if (key === "fixed_price" || key.startsWith("get_") || key.startsWith("all_discount_") || key === "all_include_addons" || key.startsWith("each_") || key.startsWith("cart_discount_")) nextValues.delete(key);
          const nextConsequenceValues = new Map();
          for (const [name, saved] of consequenceDraft) { nextValues.set(name, saved); nextConsequenceValues.set(name, saved); }
          if (type === "cartwide") {
            if (!builder.primaryCondition && !consequenceDraft.has("cart_threshold")) {
              consequenceDraft.set("cart_threshold", "0.1");
              nextValues.set("cart_threshold", "0.1");
              nextConsequenceValues.set("cart_threshold", "0.1");
            }
            const trigger = builder.primaryCondition ? getCartwideTrigger() : 0.1;
            const discountValueNumber = parsePromotionAmount(form.elements.cart_discount_value?.value);
            if (!Number.isFinite(trigger) || trigger <= 0 || !Number.isFinite(discountValueNumber) || discountValueNumber <= 0 || discountValueNumber > 800) {
              modal.querySelector(".password-error").textContent = "El monto gatillo y el descuento fijo deben estar entre S/ 0.10 y S/ 800.00.";
              return;
            }
            const canonicalValue = formatPromotionAmount(discountValueNumber);
            nextValues.set("cart_discount_value", canonicalValue);
            nextConsequenceValues.set("cart_discount_value", canonicalValue);
          }
          builder.values = nextValues;
          builder.consequenceValues = nextConsequenceValues;
          builder.primary = type; builder.consequenceSelected = true; modal.close(); draw();
        });
        modal.addEventListener("close", () => modal.remove(), { once: true });
        document.body.append(modal); modal.showModal();
      };
      const addConsequence = consequencePanel?.querySelector("[data-add-consequence]");
      if (addConsequence) addConsequence.disabled = !builder.primaryCondition && builder.conditions.length === 0;
      addConsequence?.addEventListener("click", () => {
        capture();
        const picker = document.createElement("dialog"); picker.className = "password-dialog entity-dialog promotion-condition-picker";
        const hasCondition = builder.primaryCondition || builder.conditions.length > 0;
        if (!hasCondition) return;
        const available = builder.primaryCondition ? [builder.primary] : ["cartwide", "bcgc"];
        const labels = { cartwide:"Descuento fijo por monto gatillo", fixed_bundle:"Precio fijo para la tupla de productos", bcgc:"Beneficio en la compra de ciertos ítems" };
        picker.innerHTML = `<div class="promotion-condition-picker-list"><section><strong>Consecuencia</strong><small>Elige una sola. La condición primaria limita las opciones compatibles.</small>${available.map((type) => `<button type="button" data-consequence-choice="${type}">${labels[type]}</button>`).join("")}</section></div><button type="button" class="btn secondary promotion-picker-close">Cerrar</button>`;
        picker.querySelector(".promotion-picker-close").onclick = () => picker.close();
        picker.querySelectorAll("[data-consequence-choice]").forEach((button) => button.onclick = () => { picker.close(); openConsequenceConfig(button.dataset.consequenceChoice); });
        picker.addEventListener("close", () => picker.remove(), { once: true }); document.body.append(picker); picker.showModal();
      });
      d.querySelector("[data-view-consequence]")?.addEventListener("click", () => { capture(); openConsequenceConfig(builder.primary, true); });
      d.querySelector("[data-edit-consequence]")?.addEventListener("click", () => { capture(); openConsequenceConfig(builder.primary); });
      d.querySelector("[data-remove-consequence]")?.addEventListener("click", () => { capture(); clearConsequenceDraft(); draw(); });
      const maxClaimsInput = d.querySelector('[name="max_claims"]');
      if (maxClaimsInput) {
        const control = document.createElement("span");
        control.className = "promotion-number-control";
        maxClaimsInput.parentNode.insertBefore(control, maxClaimsInput);
        control.append(maxClaimsInput);
        const steppers = document.createElement("span");
        steppers.className = "promotion-number-steppers";
        steppers.innerHTML = '<button type="button" data-step="1" aria-label="Aumentar usos">▲</button><button type="button" data-step="-1" aria-label="Reducir usos">▼</button>';
        control.append(steppers);
        const syncSteppers = () => {
          const current = Number(maxClaimsInput.value);
          steppers.querySelector('[data-step="1"]').disabled = !Number.isFinite(current) || current >= 5;
          steppers.querySelector('[data-step="-1"]').disabled = !Number.isFinite(current) || current <= 1;
        };
        steppers.addEventListener("click", (event) => {
          const button = event.target.closest("[data-step]");
          if (!button || button.disabled) return;
          maxClaimsInput.value = String(Math.max(1, Math.min(5, Number(maxClaimsInput.value) + Number(button.dataset.step))));
          maxClaimsInput.dispatchEvent(new Event("input", { bubbles: true }));
          maxClaimsInput.dispatchEvent(new Event("change", { bubbles: true }));
          syncSteppers();
        });
        maxClaimsInput.addEventListener("input", syncSteppers);
        maxClaimsInput.addEventListener("change", () => {
          const current = Number(maxClaimsInput.value);
          if (Number.isFinite(current)) maxClaimsInput.value = String(Math.max(1, Math.min(5, Math.round(current))));
          syncSteppers();
        });
        syncSteppers();
      }
      const updateSaveState = () => {
        const form = d.querySelector("form");
        const submit = form?.querySelector('button[type="submit"]');
        const hasCondition = builder.conditions.includes("arbitrary") || builder.conditions.length > 0 || builder.primaryCondition;
        const readValue = (name) => {
          const field = form?.elements.namedItem(name);
          if (field && typeof field.value === "string") return field.value;
          const saved = builder.values.get(name);
          return Array.isArray(saved) ? saved[0] ?? "" : saved ?? "";
        };
        const selected = (name) => {
          const liveCount = form?.querySelectorAll(`[name="${name}"]:checked`).length || 0;
          if (liveCount) return liveCount;
          const saved = builder.values.get(name);
          return Array.isArray(saved) ? saved.length : saved ? 1 : 0;
        };
        const itemsReady = (prefix, variantRequired = false) => {
          const formData = form ? new FormData(form) : null;
          const liveItems = formData?.getAll(`${prefix}_product`) || [];
          const savedIds = builder.values.get(`${prefix}_product`);
          const ids = liveItems.length ? liveItems.map(String) : Array.isArray(savedIds) ? savedIds : [];
          return ids.length > 0 && ids.every((id) => {
            const liveQuantity = formData?.get(`${prefix}_qty_${id}`);
            const liveVariant = formData?.get(`${prefix}_variant_${id}`);
            const savedQuantity = builder.values.get(`${prefix}_qty_${id}`);
            const savedVariant = builder.values.get(`${prefix}_variant_${id}`);
            const amount = Number(liveQuantity ?? savedQuantity ?? 1);
            const variantId = String(liveVariant || savedVariant || "");
            const variant = variantId ? byId(data.variants, variantId) : null;
            const product = byId(data.products, id);
            return Boolean(product?.is_active && product.product_kind === "standard") && Number.isInteger(amount) && amount >= 1 && amount <= 15 && (!variantRequired || Boolean(variant?.is_active && variant.product_id === id));
          });
        };
        const selectedTupleUnits = (prefix) => {
          const formData = form ? new FormData(form) : null;
          const liveIds = formData?.getAll(`${prefix}_product`) || [];
          const savedIds = builder.values.get(`${prefix}_product`);
          const ids = liveIds.length ? liveIds.map(String) : Array.isArray(savedIds) ? savedIds : [];
          return ids.reduce((sum, id) => sum + Number(formData?.get(`${prefix}_qty_${id}`) ?? builder.values.get(`${prefix}_qty_${id}`) ?? 0), 0);
        };
        const buyItemsReady = () => {
          const formData = form ? new FormData(form) : null;
          const liveIds = formData?.getAll("buy_product") || [];
          const savedIds = builder.values.get("buy_product");
          const ids = liveIds.length ? liveIds : Array.isArray(savedIds) ? savedIds : [];
          const hasNonProductAlternative = ["buy_category", "buy_tag", "buy_group"].some((name) => {
            const live = formData?.getAll(name) || [];
            const saved = builder.values.get(name);
            return live.length > 0 || Array.isArray(saved) && saved.length > 0;
          });
          const selectorIds = (name) => {
            const live = formData?.getAll(name) || [];
            const saved = builder.values.get(name);
            return live.length ? live : Array.isArray(saved) ? saved : [];
          };
          const categoriesReady = selectorIds("buy_category").every((id) => data.categories.some((category) => category.id === id));
          const tagsReady = selectorIds("buy_tag").every((id) => data.tags.some((tag) => tag.id === id));
          const groupIds = selectorIds("buy_group");
          const groupsReady = !groupIds.length || catalogFeatureEnabled("catalog_category_groups_enabled") && groupIds.every((id) => data.groups.includes(id));
          const readJson = (name) => {
            const liveValue = formData?.get(name);
            const savedValue = builder.values.get(name);
            try { return JSON.parse(String(liveValue ?? savedValue ?? "[]")); } catch { return []; }
          };
          return (ids.length > 0 || hasNonProductAlternative) && categoriesReady && tagsReady && groupsReady && ids.every((id) => {
            const product = byId(data.products, id);
            const min = Number(formData?.get(`buy_min_${id}`) ?? builder.values.get(`buy_min_${id}`));
            const max = Number(formData?.get(`buy_max_${id}`) ?? builder.values.get(`buy_max_${id}`));
            const anyVariants = String(formData?.get(`buy_any_variants_${id}`) ?? builder.values.get(`buy_any_variants_${id}`) ?? "true") !== "false";
            const allowAddons = String(formData?.get(`buy_allow_addons_${id}`) ?? builder.values.get(`buy_allow_addons_${id}`) ?? "false") === "true";
            const variantIds = readJson(`buy_variants_${id}`);
            const addonIds = readJson(`buy_addons_${id}`);
            const activeVariantIds = new Set(data.variants.filter((variant) => variant.product_id === id && variant.is_active).map((variant) => variant.id));
            const availableAddonIds = new Set(data.productAddons.filter((link) => link.product_id === id).map((link) => byId(data.addons, link.addon_id)).filter((addon) => addon?.is_active).map((addon) => addon.id));
            return Boolean(product?.is_active && product.product_kind === "standard")
              && Number.isInteger(min) && Number.isInteger(max) && min >= 1 && max >= min && max <= 15
              && (anyVariants || variantIds.length > 0 && variantIds.every((variantId) => activeVariantIds.has(variantId)))
              && (allowAddons
                ? catalogFeatureEnabled("catalog_addons_enabled") && addonIds.length > 0 && addonIds.every((addonId) => availableAddonIds.has(addonId))
                : addonIds.length === 0);
          });
        };
        let complete = Boolean(form?.checkValidity() && String(new FormData(form).get("name") || "").trim() && hasCondition && builder.consequenceSelected && builder.primary);
        for (const [index, type] of builder.conditions.entries()) {
          if (type === "weekday" && !selected(`condition_${index}_day`)) complete = false;
          if (type === "coupon" && !new FormData(form).get(`condition_${index}_code`)) complete = false;
          if (type === "location" && !selected(`condition_${index}_location`)) complete = false;
        }
        if (builder.primaryCondition && builder.primary === "cartwide" && !cartwideTrigger(readValue("cart_threshold")).valid) complete = false;
        if (builder.primaryCondition && builder.primary === "fixed_bundle" && (!itemsReady("fixed", true) || selectedTupleUnits("fixed") > 35)) complete = false;
        if (builder.primaryCondition && builder.primary === "bcgc" && !buyItemsReady()) complete = false;
        if (builder.consequenceSelected && builder.primary === "fixed_bundle" && (!Number.isFinite(Number(readValue("fixed_price"))) || Number(readValue("fixed_price")) < 0)) complete = false;
        if (builder.consequenceSelected && builder.primary === "bcgc") {
          if (builder.get === "bundle" && (!itemsReady("get", true) || selectedTupleUnits("get") > 35 || !Number.isFinite(Number(readValue("get_price"))) || Number(readValue("get_price")) < 0)) complete = false;
          if (builder.get === "discount_all" && (!Number.isFinite(Number(readValue("all_discount_value"))) || Number(readValue("all_discount_value")) <= 0 || !["amount", "percent"].includes(String(readValue("all_discount_type"))) || (readValue("all_discount_type") === "percent" && Number(readValue("all_discount_value")) > 100))) complete = false;
          if (builder.get === "discount_each") {
            const productId = readValue("each_product");
            const checkboxState = (name, fallback = false) => {
              const live = form?.elements.namedItem(name);
              if (live && live.type === "checkbox") return live.checked;
              return storedCheck(name, fallback);
            };
            const anyVariants = checkboxState("each_any_variants", true);
            const allowAddons = checkboxState("each_allow_addons", false);
            const chosenVariants = form?.querySelectorAll('[name="each_variant_ids"]:checked').length || (builder.values.get("each_variants") || []).length;
            const chosenAddons = form?.querySelectorAll('[name="each_addon_ids"]:checked').length || (builder.values.get("each_addons") || []).length;
            const product = byId(data.products, productId);
            const activeVariants = data.variants.filter((variant) => variant.product_id === productId && variant.is_active);
            const linkedAddons = data.productAddons.filter((link) => link.product_id === productId).map((link) => byId(data.addons, link.addon_id)).filter((addon) => addon?.is_active);
            if (!product?.is_active || product.product_kind !== "standard" || !activeVariants.length || (!anyVariants && !chosenVariants) || (allowAddons && (!catalogFeatureEnabled("catalog_addons_enabled") || !linkedAddons.length || !chosenAddons)) || !Number.isFinite(Number(readValue("each_value"))) || Number(readValue("each_value")) <= 0 || Number(readValue("each_value")) > 800 || (readValue("each_type") === "percent" && Number(readValue("each_value")) > 100)) complete = false;
          }
        }
        if (builder.consequenceSelected && builder.primary === "cartwide") { const discountValue = parsePromotionAmount(readValue("cart_discount_value")); if (!Number.isFinite(discountValue) || discountValue <= 0 || discountValue > 800) complete = false; }
        if (submit) submit.disabled = !complete;
      };
      d.querySelector("form").addEventListener("input", updateSaveState);
      d.querySelector("form").addEventListener("change", updateSaveState);
      updateSaveState();
      d.querySelectorAll("[data-editor-tab]").forEach((tab) => tab.addEventListener("click", () => {
        d.querySelectorAll("[data-editor-tab]").forEach((item) => item.classList.toggle("active", item === tab));
        d.querySelectorAll("[data-editor-panel]").forEach((panel) => { panel.hidden = panel.dataset.editorPanel !== tab.dataset.editorTab; });
      }));
      if (window.matchMedia("(max-width: 900px)").matches) {
        d.querySelector('[data-editor-panel="consequences"]').hidden = true;
      }
      d.querySelector("[data-cancel-promotion]").onclick = () => d.close();
      d.querySelector("form").onsubmit = async (event) => {
        event.preventDefault();
        capture();
        const form = new FormData(event.currentTarget);
        for (const [name, saved] of builder.values) {
          if (form.has(name)) continue;
          const entries = Array.isArray(saved) ? saved : [saved];
          for (const item of entries) form.append(name, String(item ?? ""));
        }
        const errorBox = d.querySelector(".password-error");
        const value = (name) => String(form.get(name) ?? "").trim();
          const selectedItems = (prefix, { ranges = false, optionalVariant = false } = {}) => form.getAll(`${prefix}_product`).map((productId) => {
          const item = { product_id: productId };
            if (ranges && prefix === "buy") {
              const readJson = (name) => { try { return JSON.parse(value(name) || "[]"); } catch { return []; } };
              const product = byId(data.products, productId);
              if (!product?.is_active || product.product_kind !== "standard") throw new Error("Un producto de compra ya no está disponible.");
              const anyVariants = value(`buy_any_variants_${productId}`) !== "false";
              const variantIds = readJson(`buy_variants_${productId}`);
              const allowAddons = value(`buy_allow_addons_${productId}`) === "true";
              const addonIds = readJson(`buy_addons_${productId}`);
              item.min_quantity = Number(value(`buy_min_${productId}`));
              item.max_quantity = Number(value(`buy_max_${productId}`));
              item.any_variants = anyVariants;
              if (!anyVariants) {
                if (!variantIds.length) throw new Error("Selecciona al menos una variante o activa Cualquier variante.");
                const activeVariantIds = new Set(data.variants.filter((variant) => variant.product_id === productId && variant.is_active).map((variant) => variant.id));
                if (variantIds.some((id) => !activeVariantIds.has(id))) throw new Error("Una variante seleccionada ya no está disponible para este producto.");
                item.variant_ids = variantIds;
              }
              item.allow_addons = allowAddons;
              if (!Number.isInteger(item.min_quantity) || !Number.isInteger(item.max_quantity) || item.min_quantity < 1 || item.max_quantity < item.min_quantity || item.max_quantity > 15) throw new Error("Mín y Máx deben ser cantidades enteras entre 1 y 15; Máx debe ser igual o mayor que Mín.");
              if (allowAddons) {
                if (!catalogFeatureEnabled("catalog_addons_enabled")) throw new Error("Activa Agregados para permitirlos en esta condición.");
                const availableAddonIds = new Set(data.productAddons.filter((link) => link.product_id === productId).map((link) => byId(data.addons, link.addon_id)).filter((addon) => addon?.is_active).map((addon) => addon.id));
                if (!addonIds.length || addonIds.some((id) => !availableAddonIds.has(id))) throw new Error("Elige agregados activos vinculados a este producto.");
              } else if (addonIds.length) throw new Error("Desactiva Permitir agregados o selecciona una configuración válida.");
              item.addons = allowAddons ? addonIds.map((addon_id) => ({ addon_id, min_quantity: 1, max_quantity: 10000, quantity: 1 })) : [];
              return item;
            }
          const variantId = value(`${prefix}_variant_${productId}`);
          if (variantId) item.variant_id = variantId; else if (!optionalVariant) throw new Error("Elige una variante para cada producto de la tupla.");
          if (prefix !== "buy") {
            const selectedVariant = byId(data.variants, variantId);
            if (!selectedVariant?.is_active || selectedVariant.product_id !== productId) throw new Error("Elige una variante activa del producto seleccionado.");
          }
          if (ranges) { item.min_quantity = Number(value(`${prefix}_min_${productId}`)); item.max_quantity = Number(value(`${prefix}_max_${productId}`)); }
          else item.quantity = Number(value(`${prefix}_qty_${productId}`));
          if ((ranges && (item.min_quantity < 1 || item.max_quantity < item.min_quantity || item.max_quantity > 15)) || (!ranges && (item.quantity < 1 || item.quantity > 15))) throw new Error("Cada producto admite entre 1 y 15 unidades; revisa las cantidades seleccionadas.");
          const addonIds = form.getAll(`${prefix}_addon_${productId}`);
          if (addonIds.length) {
            const linked = new Set(data.productAddons.filter((link) => link.product_id === productId).map((link) => byId(data.addons, link.addon_id)).filter((addon) => addon?.is_active).map((addon) => addon.id));
            if (!catalogFeatureEnabled("catalog_addons_enabled") || addonIds.some((id) => !linked.has(id))) throw new Error("Un agregado de la tupla ya no está disponible para este producto.");
          }
          if (addonIds.length) item.addons = addonIds.map((addon_id) => ({ addon_id, min_quantity: 1, max_quantity: 10000, quantity: 1 }));
          return item;
        });
        try {
          if (!value("name") || !builder.primary || !builder.consequenceSelected || (!builder.conditions.length && !builder.primaryCondition)) {
            throw new Error("Completa el nombre, añade una condición (o activa la arbitraria) y configura una consecuencia.");
          }
          const conditions = builder.conditions.map((type,index) => {
            const prefix = `condition_${index}`;
            if (type === "arbitrary") return { type };
            if (type === "coupon") { const code_id = value(`${prefix}_code`); if (!code_id) throw new Error("Elige el código que activa la promoción."); return { type, code_id }; }
            if (type === "location") {
              const location_id = value(`${prefix}_location`);
              if (!activePromotionLocations().some((location) => location.id === location_id)) throw new Error("Selecciona una sede activa para esta condición.");
              return { type, location_id };
            }
            if (type === "period") { const start = new Date(value(`${prefix}_start`)); const end = new Date(value(`${prefix}_end`)); if (!Number.isFinite(start.getTime()) || start.getTime() < Date.now() + 5 * 60000) throw new Error("El inicio debe estar al menos cinco minutos en el futuro."); if (!Number.isFinite(end.getTime()) || end.getTime() < start.getTime() + 20 * 60000) throw new Error("La caducidad debe ser al menos veinte minutos después del inicio."); return { type, starts_at: start.toISOString(), ends_at: end.toISOString() }; }
            if (type === "weekday") { const days = form.getAll(`${prefix}_day`).map(Number); if (!days.length) throw new Error("Elige al menos un día de la semana."); return { type, days }; }
            if (type === "daily_window") { const starts_at = value(`${prefix}_start`); const ends_at = value(`${prefix}_end`); if (!starts_at || !ends_at || starts_at === ends_at) throw new Error("Define un lapso diario con inicio y fin distintos."); return { type, starts_at, ends_at }; }
            throw new Error("La condición seleccionada ya no está disponible.");
          });
          const locationConditions = conditions.filter((condition) => condition.type === "location");
          const selectedLocationIds = locationConditions.map((condition) => condition.location_id);
          if (new Set(selectedLocationIds).size !== selectedLocationIds.length) throw new Error("Cada sede solo puede añadirse una vez.");
          const activeLocationIds = activePromotionLocations().map((location) => location.id);
          if (locationConditions.length && (activeLocationIds.length < 2 || selectedLocationIds.some((id) => !activeLocationIds.includes(id)))) throw new Error("Las sedes de esta condición cambiaron. Revisa la lista y vuelve a guardar.");
          if (selectedLocationIds.length === activeLocationIds.length && activeLocationIds.length > 1 && activeLocationIds.every((id) => selectedLocationIds.includes(id))) {
            for (let index = conditions.length - 1; index >= 0; index -= 1) if (conditions[index].type === "location") conditions.splice(index, 1);
          }
          if (conditions.some((condition) => condition.type === "arbitrary") && conditions.length !== 1) throw new Error("La condición arbitraria no se combina con otras condiciones.");
          let primary;
          if (builder.primary === "cartwide") {
            const { trigger, valid } = cartwideTrigger(value("cart_threshold"));
          primary = { type: "cartwide", condition_enabled: builder.primaryCondition, threshold: trigger, discount: { type: "amount", value: parsePromotionAmount(value("cart_discount_value")) } };
            if (!valid || !Number.isFinite(primary.discount.value) || primary.discount.value <= 0 || primary.discount.value > 800) throw new Error("Revisa el monto gatillo y el descuento fijo.");
          } else if (builder.primary === "fixed_bundle") {
            const items = selectedItems("fixed"); if (!items.length) throw new Error("Selecciona al menos un producto para la tupla.");
            if (items.reduce((sum, item) => sum + item.quantity, 0) > 35) throw new Error("Una tupla admite como máximo 35 unidades en total.");
            primary = { type: "fixed_bundle", items, price: Number(value("fixed_price")) }; if (primary.price < 0) throw new Error("El precio final de la tupla no puede ser negativo.");
          } else {
            const buy = selectedItems("buy", { ranges: true, optionalVariant: true });
            const get = { type: builder.get };
            if (builder.get === "bundle") { get.items = selectedItems("get"); if (!get.items.length) throw new Error("Selecciona al menos un producto en Recibe."); if (get.items.reduce((sum, item) => sum + item.quantity, 0) > 35) throw new Error("Una tupla admite como máximo 35 unidades en total."); get.price = Number(value("get_price")); if (get.price < 0) throw new Error("El precio especial no puede ser negativo."); }
            if (builder.get === "discount_all") { get.discount_type = value("all_discount_type"); get.value = Number(value("all_discount_value")); get.include_addons = form.has("all_include_addons"); if (get.value <= 0 || (get.discount_type === "percent" && get.value > 100)) throw new Error("Revisa el valor del descuento global."); }
            if (builder.get === "discount_each") {
              const product_id = value("each_product");
              const product = byId(data.products, product_id);
              const any_variants = form.getAll("each_any_variants").includes("true");
              const variant_ids = form.getAll("each_variant_ids");
              const allow_addons = value("each_allow_addons") === "true";
              const addon_ids = form.getAll("each_addon_ids");
              const activeVariants = new Set(data.variants.filter((variant) => variant.product_id === product_id && variant.is_active).map((variant) => variant.id));
              const activeAddons = new Set(data.productAddons.filter((link) => link.product_id === product_id).map((link) => byId(data.addons, link.addon_id)).filter((addon) => addon?.is_active).map((addon) => addon.id));
              get = { type: "discount_each", product_id, any_variants, variant_ids: any_variants ? [] : variant_ids, allow_addons, addons: allow_addons ? addon_ids.map((addon_id) => ({ addon_id })) : [], discount_type: value("each_type"), value: Number(value("each_value")) };
              if (!product?.is_active || product.product_kind !== "standard" || !activeVariants.size || (!any_variants && (!variant_ids.length || variant_ids.some((id) => !activeVariants.has(id)))) || (allow_addons && (!catalogFeatureEnabled("catalog_addons_enabled") || !addon_ids.length || addon_ids.some((id) => !activeAddons.has(id)))) || get.value <= 0 || get.value > 800 || (get.discount_type === "percent" && get.value > 100)) throw new Error("Elige un producto con variantes activas, completa sus variantes y agregados permitidos, y define un descuento válido.");
            }
            const buyCategories = form.getAll("buy_category");
            const buyTags = form.getAll("buy_tag");
            const buyGroups = form.getAll("buy_group");
            if (buyCategories.some((id) => !data.categories.some((category) => category.id === id))) throw new Error("Una categoría seleccionada ya no está disponible.");
            if (buyTags.some((id) => !data.tags.some((tag) => tag.id === id))) throw new Error("Una etiqueta seleccionada ya no está disponible.");
            if (buyGroups.length && (!catalogFeatureEnabled("catalog_category_groups_enabled") || buyGroups.some((id) => !data.groups.includes(id)))) throw new Error("Los grupos de categorías cambiaron o se desactivaron. Revisa esa pestaña antes de guardar.");
            if (builder.primaryCondition && !buy.length && !buyCategories.length && !buyTags.length && !buyGroups.length) throw new Error("Añade al menos una alternativa de Compra cierta.");
            primary = { type: "bcgc", condition_enabled: builder.primaryCondition, buy, buy_categories: buyCategories, buy_tags: buyTags, buy_groups: buyGroups, get };
          }
          const name = value("name"); const note = value("note"); const maxClaims = Number(value("max_claims"));
          if (!name || maxClaims < 1 || maxClaims > 5) throw new Error("Completa el nombre y elige un máximo de usos entre 1 y 5.");
          const submit = d.querySelector('button[type="submit"]'); submit.disabled = true;
          const rule = { conditions, primary };
          const detailSnapshot = buildPromotionDetailSnapshot(name, note, rule, maxClaims);
          const { error } = await supabase.rpc("save_catalog_promotion_definition", { p_promotion_id: existing?.id || null, p_name: name, p_note: note, p_rule: rule, p_max_claims: maxClaims, p_detail_snapshot: detailSnapshot });
          if (error) { submit.disabled = false; throw error; }
          d.close(); await loadCatalog(); toast(existing ? "Promoción actualizada." : "Promoción creada.");
        } catch (error) { const submit = d.querySelector('button[type="submit"]'); if (submit) submit.disabled = false; errorBox.textContent = explainOrderOperationError(error) || error.message || "No se pudo crear la promoción."; }
      };
    };
    draw();
    document.body.appendChild(d);
    d.showModal();
    d.addEventListener("close", () => d.remove(), { once: true });
  }

  function openPromotionCodeEditor() {
    if (!isAdmin() || !catalogFeatureEnabled("catalog_promotions_enabled")) return;
    const d = document.createElement("dialog");
    d.className = "password-dialog entity-dialog catalog-promotion-dialog promotion-code-dialog";
    d.innerHTML = `<form method="dialog"><div class="panel-title">Generar código de promoción</div><label class="dialog-label">Nombre<input name="name" maxlength="100" required placeholder="Ej. Campaña de mayo"></label><label class="dialog-label">Código<input name="code" minlength="3" maxlength="16" pattern="[A-Za-z0-9]{3,16}" autocapitalize="characters" autocomplete="off" required placeholder="MAYO2026"><span class="promotion-code-format" data-code-format role="status">El código debe tener entre 3 y 16 caracteres: solo letras de la A a la Z y números del 0 al 9. No uses espacios, tildes ni símbolos. No distingue mayúsculas de minúsculas.</span></label><div class="promotion-rule-grid">${promotionDateTimeField("start", "Entra en circulación")}${promotionDateTimeField("end", "Caduca")}</div><p class="meta">El inicio debe estar al menos cinco minutos en el futuro y el código debe durar al menos veinte minutos. El nombre, el código y las fechas no se pueden editar después.</p><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel-code>Cancelar</button><button type="submit" class="btn primary" disabled>Crear código</button></div></form>`;
    const form = d.querySelector("form"); const nameInput = form.elements.name; const codeInput = form.elements.code;
    const start = form.elements.start; const end = form.elements.end; const submit = form.querySelector('button[type="submit"]');
    const codeFormat = d.querySelector("[data-code-format]");
    const codePattern = /^[A-Za-z0-9]{3,16}$/;
    const refreshValidity = () => {
      const validCode = codePattern.test(codeInput.value);
      codeInput.setAttribute("aria-invalid", codeInput.value && !validCode ? "true" : "false");
      codeFormat.classList.toggle("is-valid", validCode);
      codeFormat.classList.toggle("is-invalid", Boolean(codeInput.value) && !validCode);
      const startsAt = new Date(start.value);
      const endsAt = new Date(end.value);
      const minStart = new Date(Math.ceil((Date.now() + 5 * 60000 + 1) / 60000) * 60000);
      submit.disabled = !(nameInput.value.trim() && validCode && Number.isFinite(startsAt.getTime()) && startsAt >= minStart && Number.isFinite(endsAt.getTime()) && endsAt >= new Date(startsAt.getTime() + 20 * 60000));
    };
    const adjust = () => {
      const minStart = new Date(Math.ceil((Date.now() + 5 * 60000 + 1) / 60000) * 60000); start.min = dateTimeLocalValue(minStart);
      if (!start.value || new Date(start.value) < minStart) start.value = dateTimeLocalValue(minStart);
      const minEnd = new Date(new Date(start.value).getTime() + 20 * 60000); end.min = dateTimeLocalValue(minEnd);
      if (!end.value || new Date(end.value) < minEnd) end.value = dateTimeLocalValue(minEnd);
      d.querySelectorAll("[data-promotion-date-label]").forEach((label) => {
        const field = label.closest(".promotion-date-field")?.querySelector("[data-promotion-date-value]");
        const value = field?.value ? new Date(field.value) : null;
        label.textContent = value && Number.isFinite(value.getTime()) ? value.toLocaleString("es-PE", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : "Elige fecha y hora";
      });
      refreshValidity();
    };
    const minimumFor = (field) => {
      const minStart = new Date(Math.ceil((Date.now() + 5 * 60000 + 1) / 60000) * 60000);
      if (field === end) return new Date(Math.max(new Date(start.value).getTime() || minStart.getTime(), minStart.getTime()) + 20 * 60000);
      return minStart;
    };
    const openDatePicker = (field) => {
      const minValue = minimumFor(field);
      const current = field.value ? new Date(field.value) : null;
      let selected = current && current >= minValue ? new Date(current) : new Date(minValue);
      let month = new Date(selected.getFullYear(), selected.getMonth(), 1);
      const picker = document.createElement("dialog");
      picker.className = "promotion-datetime-picker";
      const drawPicker = () => {
        const boundary = minimumFor(field);
        if (selected < boundary) { selected = new Date(boundary); month = new Date(selected.getFullYear(), selected.getMonth(), 1); }
        const year = month.getFullYear(); const monthIndex = month.getMonth();
        const firstWeekday = (new Date(year, monthIndex, 1).getDay() + 6) % 7;
        const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
        const monthName = new Date(year, monthIndex, 1).toLocaleDateString("es-PE", { month: "long", year: "numeric" });
        const weekdays = ["L", "M", "X", "J", "V", "S", "D"];
        const dayButtons = Array.from({ length: firstWeekday + daysInMonth }, (_, index) => {
          if (index < firstWeekday) return '<span class="promotion-date-empty" aria-hidden="true"></span>';
          const day = index - firstWeekday + 1; const dayDate = new Date(year, monthIndex, day);
          const disabled = new Date(year, monthIndex, day, 23, 59) < boundary;
          const active = selected.getFullYear() === year && selected.getMonth() === monthIndex && selected.getDate() === day;
          const today = new Date().toDateString() === dayDate.toDateString();
          return `<button type="button" class="promotion-date-day ${active ? "selected" : ""} ${today ? "today" : ""}" data-promotion-day="${day}" ${disabled ? "disabled" : ""} aria-pressed="${active}">${day}</button>`;
        }).join("");
        const sameMinDay = selected.toDateString() === boundary.toDateString();
        const hours = Array.from({ length: 24 }, (_, hour) => hour).filter((hour) => !sameMinDay || hour >= boundary.getHours()).map((hour) => `<option value="${hour}" ${selected.getHours() === hour ? "selected" : ""}>${String(hour).padStart(2, "0")}</option>`).join("");
        const minutes = Array.from({ length: 60 }, (_, minute) => minute).filter((minute) => !sameMinDay || selected.getHours() !== boundary.getHours() || minute >= boundary.getMinutes()).map((minute) => `<option value="${minute}" ${selected.getMinutes() === minute ? "selected" : ""}>${String(minute).padStart(2, "0")}</option>`).join("");
        picker.innerHTML = `<div class="promotion-datetime-head"><div><span class="eyebrow">Seleccionar</span><h2>${esc(field === start ? "Entra en circulación" : "Caduca")}</h2></div><button type="button" class="icon" data-date-picker-close aria-label="Cerrar selector">×</button></div><div class="promotion-date-calendar"><div class="promotion-date-month"><button type="button" data-month-step="-1" aria-label="Mes anterior">‹</button><strong>${esc(monthName.charAt(0).toLocaleUpperCase("es-PE") + monthName.slice(1))}</strong><button type="button" data-month-step="1" aria-label="Mes siguiente">›</button></div><div class="promotion-date-grid">${weekdays.map((day) => `<span class="promotion-date-weekday">${day}</span>`).join("")}${dayButtons}</div></div><div class="promotion-date-time"><label>Hora<select data-promotion-hour>${hours}</select></label><label>Minuto<select data-promotion-minute>${minutes}</select></label></div><p class="promotion-date-minimum">Disponible desde ${esc(boundary.toLocaleString("es-PE", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }))}</p><div class="promotion-date-actions"><button type="button" class="btn secondary" data-date-picker-cancel>Cancelar</button><button type="button" class="btn primary" data-date-picker-apply>Usar fecha</button></div>`;
        picker.querySelector("[data-date-picker-close]").onclick = () => picker.close();
        picker.querySelector("[data-date-picker-cancel]").onclick = () => picker.close();
        picker.querySelectorAll("[data-month-step]").forEach((button) => button.onclick = () => { month = new Date(year, monthIndex + Number(button.dataset.monthStep), 1); const day = Math.min(selected.getDate(), new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate()); selected = new Date(month.getFullYear(), month.getMonth(), day, selected.getHours(), selected.getMinutes()); drawPicker(); });
        picker.querySelectorAll("[data-promotion-day]").forEach((button) => button.onclick = () => { selected.setDate(Number(button.dataset.promotionDay)); drawPicker(); });
        picker.querySelector("[data-promotion-hour]").onchange = (event) => { selected.setHours(Number(event.target.value)); drawPicker(); };
        picker.querySelector("[data-promotion-minute]").onchange = (event) => { selected.setMinutes(Number(event.target.value)); drawPicker(); };
        picker.querySelector("[data-date-picker-apply]").onclick = () => {
          selected.setSeconds(0, 0);
          if (selected < minimumFor(field)) { selected = new Date(minimumFor(field)); drawPicker(); return; }
          field.value = dateTimeLocalValue(selected);
          field.dispatchEvent(new Event("input", { bubbles: true })); field.dispatchEvent(new Event("change", { bubbles: true }));
          adjust(); picker.close();
        };
      };
      drawPicker(); document.body.append(picker); picker.showModal();
      const pickerTimer = setInterval(() => { if (picker.open && selected < minimumFor(field)) drawPicker(); }, 15000);
      picker.addEventListener("close", () => { clearInterval(pickerTimer); picker.remove(); }, { once: true });
    };
    const timer = setInterval(adjust, 15000);
    d.querySelectorAll("[data-promotion-date-trigger]").forEach((button) => {
      const field = button.closest(".promotion-date-field")?.querySelector("[data-promotion-date-value]");
      if (field) button.addEventListener("click", () => openDatePicker(field));
    });
    start.addEventListener("change", adjust);
    end.addEventListener("change", refreshValidity);
    nameInput.addEventListener("input", refreshValidity);
    codeInput.addEventListener("input", refreshValidity);
    d.querySelector("[data-cancel-code]").onclick = () => d.close();
    form.onsubmit = async (event) => {
      event.preventDefault(); adjust();
      const values = new FormData(event.currentTarget); const name = String(values.get("name") || "").trim(); const rawCode = String(values.get("code") || ""); const code = rawCode.toUpperCase();
      const startsAt = new Date(String(values.get("start") || "")); const endsAt = new Date(String(values.get("end") || "")); const errorBox = d.querySelector(".password-error");
      if (!name || !codePattern.test(rawCode)) { errorBox.textContent = "Completa el nombre y escribe un código de 3 a 16 caracteres, solo con letras de la A a la Z y números del 0 al 9."; refreshValidity(); return; }
      if (!Number.isFinite(startsAt.getTime()) || startsAt.getTime() < Math.ceil((Date.now() + 5 * 60000 + 1) / 60000) * 60000 || !Number.isFinite(endsAt.getTime()) || endsAt.getTime() < startsAt.getTime() + 20 * 60000) { errorBox.textContent = "Revisa el inicio y la caducidad del código."; return; }
      submit.disabled = true;
      const { error } = await supabase.rpc("create_catalog_promotion_code", { p_name: name, p_code: code, p_starts_at: startsAt.toISOString(), p_ends_at: endsAt.toISOString() });
      if (error) { submit.disabled = false; errorBox.textContent = explainOrderOperationError(error) || "No se pudo crear el código."; return; }
      d.close(); await loadCatalog(); toast("Código creado.");
    };
    adjust();
    document.body.appendChild(d); d.showModal();
    d.addEventListener("close", () => { clearInterval(timer); d.remove(); });
  }

  // Permite clasificar un producto sin abrir sus datos, variantes ni precios.
  function openProductClassificationEditor(product) {
    if (!product || product.product_kind !== "standard" || !canManageCatalogClassification()) return;
    const selectedCategories = new Set(productCats(product.id));
    const selectedTags = new Set(productTags(product.id));
    const d = document.createElement("dialog");
    d.className = "password-dialog entity-dialog catalog-classification-dialog";
    const draw = () => {
      d.innerHTML = `<form method="dialog"><div class="panel-title">Clasificar producto</div><p class="meta">${esc(product.name)}. Puedes cambiar sus categorías y etiquetas; los datos y precios del producto no se modifican.</p><label class="dialog-label">Categorías<div class="check-list">${data.categories.map((category) => `<label><input type="checkbox" name="category" value="${esc(category.id)}" ${selectedCategories.has(category.id) ? "checked" : ""}> ${esc(category.name)}</label>`).join("") || '<span class="meta">Aún no hay categorías.</span>'}</div></label><label class="dialog-label">Etiquetas<div class="check-list">${data.tags.map((tag) => `<label><input type="checkbox" name="tag" value="${esc(tag.id)}" ${selectedTags.has(tag.id) ? "checked" : ""}> ${esc(tag.name)}</label>`).join("") || '<span class="meta">Aún no hay etiquetas.</span>'}</div></label><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel-classification>Cancelar</button><button type="submit" class="btn primary">Guardar clasificación</button></div></form>`;
      d.querySelector("[data-cancel-classification]").onclick = () => d.close();
      d.querySelector("form").onsubmit = async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const submit = d.querySelector('button[type="submit"]');
        submit.disabled = true;
        const { error } = await supabase.rpc("save_catalog_product_classification", {
          p_product_id: product.id,
          p_category_ids: form.getAll("category"),
          p_tag_ids: form.getAll("tag"),
        });
        if (error) {
          submit.disabled = false;
          d.querySelector(".password-error").textContent = error.message || "No se pudo guardar la clasificación.";
          return;
        }
        d.close();
        await loadCatalog();
        toast("Clasificación guardada.");
      };
    };
    draw();
    document.body.appendChild(d);
    d.showModal();
    d.addEventListener("close", () => d.remove());
  }

  // Obtiene los productos relacionados con una categoría.
  function productCatsByCategory(categoryId) {
    return data.productCategories
      .filter((x) => x.category_id === categoryId)
      .map((x) => x.product_id);
  }

  // Sincroniza una relación de muchos a muchos con sus identificadores.
  function syncRelation(table, key, ownerId, ids, ownerKey) {
    return supabase
      .from(table)
      .delete()
      .eq(ownerKey, ownerId)
      .then(async ({ error }) => {
        if (error || !ids.length) return { error };
        return supabase
          .from(table)
          .insert(ids.map((id) => ({ [ownerKey]: ownerId, [key]: id })));
      });
  }

  // Confirma la eliminación de una variante.
  function confirmVariantDelete(variant) {
    return new Promise((resolve) => {
      const dialog = document.createElement("dialog");
      dialog.className = "password-dialog entity-dialog";
      dialog.innerHTML = `<div class="panel-title">Eliminar variante</div><p>¿Quieres eliminar <strong>${esc(variant.name)}</strong> de este producto?</p><p class="meta">Esta acción no se puede deshacer.</p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel>Cancelar</button><button type="button" class="btn primary danger-button" data-confirm>Eliminar variante</button></div>`;
      let confirmed = false;
      dialog.querySelector("[data-cancel]").onclick = () => dialog.close();
      dialog.querySelector("[data-confirm]").onclick = () => {
        confirmed = true;
        dialog.close();
      };
      dialog.addEventListener(
        "close",
        () => {
          dialog.remove();
          resolve(confirmed);
        },
        { once: true },
      );
      document.body.appendChild(dialog);
      dialog.showModal();
    });
  }

  // Abre el editor para crear o modificar un producto.
  function openProductEditor(product = null) {
    if (product && product.product_kind !== "standard") return;
    const original = product || {
      id: "",
      name: "",
      description: "",
      category_id: null,
      product_kind: "standard",
      is_active: true,
    };
    const editor = {
      product: original,
      categoryIds: product ? productCats(product.id) : [],
      tagIds: product ? productTags(product.id) : [],
      addonIds: product ? productAddonIds(product.id) : [],
      newAddons: [],
      variants: product
        ? variantsForEditor(product.id).map((v) => ({
            ...v,
            locations: data.variantLocations
              .filter((x) => x.variant_id === v.id && x.is_available)
              .map((x) => x.location_id),
          }))
        : [],
      busy: false,
    };
    const d = document.createElement("dialog");
    d.className = "password-dialog catalog-editor";
    const openVariantDialog = (variant = null) => {
      const v = variant || {
        name: "",
        price: "",
        is_active: true,
        locations: data.locations.map((x) => x.id),
      };
      const modal = document.createElement("dialog");
      modal.className = "password-dialog catalog-editor entity-dialog";
      modal.innerHTML = `<form method="dialog"><div class="panel-title">${variant ? "Editar variante" : "Nueva variante"}</div><label class="dialog-label">Nombre<input name="name" maxlength="100" required value="${esc(v.name)}"></label><label class="dialog-label">Precio (S/)<input name="price" type="number" min="0" step="any" required placeholder="0.00" value="${esc(v.price)}"></label><div class="dialog-label">Disponible en sedes<div class="check-list">${data.locations.map((l) => `<label><input type="checkbox" name="location" value="${esc(l.id)}" ${v.locations.includes(l.id) ? "checked" : ""}> ${esc(l.name)}</label>`).join("")}</div></div><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel>Cancelar</button><button type="submit" class="btn primary">Guardar variante</button></div></form>`;
      modal.querySelector("[data-cancel]").onclick = () => modal.close();
      modal.querySelector("form").onsubmit = (event) => {
        event.preventDefault();
        const f = new FormData(event.currentTarget),
          name = String(f.get("name") || "").trim(),
          price = Number(f.get("price"));
        if (!name || !Number.isFinite(price) || price < 0) {
          modal.querySelector(".password-error").textContent =
            "Revisa el nombre y el precio.";
          return;
        }
        if ((!variant || Number(variant.price) !== price) && !isTenthSol(f.get("price"))) {
          window.alert(tenthSolValidationMessage);
          return;
        }
        const next = {
          ...v,
          id: variant?.id || `new-${crypto.randomUUID()}`,
          name,
          price,
          locations: f.getAll("location"),
        };
        if (!next.locations.length) {
          modal.querySelector(".password-error").textContent =
            "Selecciona al menos una sede.";
          return;
        }
        if (variant) Object.assign(variant, next);
        else editor.variants.push(next);
        modal.close();
        draw();
      };
      document.body.appendChild(modal);
      modal.showModal();
      modal.addEventListener("close", () => modal.remove());
    };
    const openAddonForm = (addon = null, onSave = null) => {
      if (!catalogFeatureEnabled("catalog_addons_enabled")) return;
      const modal = document.createElement("dialog");
      modal.className = "password-dialog entity-dialog";
      modal.innerHTML = `<form method="dialog"><div class="panel-title">${addon ? "Editar agregado" : "Crear agregado"}</div><label class="dialog-label">Nombre<input name="name" maxlength="100" required value="${esc(addon?.name || "")}"></label><label class="dialog-label">Precio (S/)<input name="price" type="number" min="0" step="any" required placeholder="0.00" value="${esc(addon?.price ?? "")}"></label><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel>Cancelar</button><button type="submit" class="btn primary">${addon ? "Guardar cambios" : "Crear agregado"}</button></div></form>`;
      modal.querySelector("[data-cancel]").onclick = () => modal.close();
      modal.querySelector("form").onsubmit = async (event) => {
        event.preventDefault();
        const f = new FormData(event.currentTarget),
          name = String(f.get("name") || "").trim(),
          price = Number(f.get("price")),
          err = modal.querySelector(".password-error");
        if (!name || !Number.isFinite(price) || price < 0) {
          err.textContent = "Revisa el nombre y el precio.";
          return;
        }
        if ((!addon || Number(addon.price) !== price) && !isTenthSol(f.get("price"))) {
          window.alert(tenthSolValidationMessage);
          return;
        }
        const submit = modal.querySelector("button[type=submit]");
        submit.disabled = true;
        if (onSave && !addon) {
          const created = {
            id: `new-addon-${crypto.randomUUID()}`,
            name,
            price,
            is_active: true,
          };
          modal.close();
          onSave(created);
          return;
        }
        const result = addon
          ? await supabase
              .from("addons")
              .update({ name, price })
              .eq("id", addon.id)
              .select("id,name,price,is_active")
              .single()
          : await supabase
              .from("addons")
              .insert({ name, price, is_active: true })
              .select("id,name,price,is_active")
              .single();
        if (result.error) {
          submit.disabled = false;
          err.textContent =
            result.error.message || "No se pudo guardar el agregado.";
          return;
        }
        modal.close();
        if (onSave) onSave(result.data);
        else {
          await loadCatalog();
          toast(addon ? "Agregado actualizado." : "Agregado creado.");
        }
      };
      document.body.appendChild(modal);
      modal.showModal();
      modal.addEventListener("close", () => modal.remove());
    };
    const openAddonPicker = () => {
      if (!catalogFeatureEnabled("catalog_addons_enabled")) return;
      const modal = document.createElement("dialog");
      modal.className = "password-dialog picker-dialog";
      const drawPicker = (query = "") => {
        const available = ranked(
          data.addons.filter((x) => !editor.addonIds.includes(x.id)),
          query,
        );
        modal.innerHTML = `<div class="panel-title">Agregar a este producto</div><p class="meta">Los agregados se comparten entre sedes.</p><input class="search catalog-search" data-addon-picker-search placeholder="Buscar agregado" value="${esc(query)}"><div class="picker-list">${available.map((x) => `<button type="button" class="picker-option" data-pick-addon="${esc(x.id)}"><span><strong>${esc(x.name)}${x.is_active ? "" : " · Fuera de stock"}</strong><strong>${money(x.price)}</strong></span></button>`).join("") || '<div class="empty">No hay agregados para asignar.</div>'}</div><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel>Cancelar</button><button type="button" class="btn secondary" data-create-addon>Crear nuevo</button><button type="button" class="btn primary" data-assign-addon disabled>Asignar agregado</button></div>`;
        let selected = "";
        modal.querySelectorAll("[data-pick-addon]").forEach(
          (b) =>
            (b.onclick = () => {
              selected = b.dataset.pickAddon;
              modal
                .querySelectorAll("[data-pick-addon]")
                .forEach((x) => x.classList.toggle("selected", x === b));
              modal.querySelector("[data-assign-addon]").disabled = false;
            }),
        );
        modal.querySelector("[data-addon-picker-search]").oninput = (e) => {
          const val = e.target.value;
          drawPicker(val);
        };
        modal.querySelector("[data-cancel]").onclick = () => modal.close();
        modal.querySelector("[data-assign-addon]").onclick = () => {
          if (selected) {
            editor.addonIds.push(selected);
            modal.close();
            draw();
          }
        };
        modal.querySelector("[data-create-addon]").onclick = () => {
          modal.close();
          openAddonForm(null, (created) => {
            editor.newAddons.push(created);
            editor.addonIds.push(created.id);
            data.addons.push(created);
            draw();
          });
        };
      };
      drawPicker();
      document.body.appendChild(modal);
      modal.showModal();
      modal.addEventListener("close", () => modal.remove());
    };
    const draw = () => {
      const previousForm = d.querySelector("form");
      if (previousForm) {
        const previousValues = new FormData(previousForm);
        editor.product = {
          ...editor.product,
          name: String(previousValues.get("name") || ""),
          description: String(previousValues.get("description") || ""),
        };
        editor.categoryIds = previousValues.getAll("category");
        editor.tagIds = previousValues.getAll("tag");
      }
      const variants = [...editor.variants].sort((a, b) =>
        a.name.localeCompare(b.name, "es", { sensitivity: "base" }),
      );
      d.innerHTML = `<form method="dialog"><div class="panel-title">${product ? "Editar producto" : "Crear producto"}</div>
        <label class="dialog-label">Nombre<input name="name" maxlength="120" required value="${esc(editor.product.name)}"></label>
        <label class="dialog-label">Descripción<input name="description" maxlength="300" value="${esc(editor.product.description || "")}"></label>
        <label class="dialog-label">Categorías<div class="check-list">${data.categories.map((x) => `<label><input type="checkbox" name="category" value="${esc(x.id)}" ${editor.categoryIds.includes(x.id) ? "checked" : ""}> ${esc(x.name)}</label>`).join("") || '<span class="meta">Aún no hay categorías.</span>'}</div></label>
        <label class="dialog-label">Etiquetas<div class="check-list">${data.tags.map((x) => `<label><input type="checkbox" name="tag" value="${esc(x.id)}" ${editor.tagIds.includes(x.id) ? "checked" : ""}> ${esc(x.name)}</label>`).join("") || '<span class="meta">Aún no hay etiquetas.</span>'}</div></label>
        <div class="editor-section"><div class="editor-heading"><strong>Variantes</strong><button type="button" class="rowaction" data-add-variant>＋ Agregar variante</button></div><div class="variant-editor-list">${
          variants
            .map(
              (v) =>
                `<div class="variant-editor-row"><div><strong>${esc(v.name)}</strong><span class="meta">${money(v.price)} · ${v.is_active ? "Disponible" : "Fuera de stock"}</span><span class="meta">Sedes: ${
                  v.locations
                    .map((id) => esc(byId(data.locations, id)?.name || ""))
                    .filter(Boolean)
                    .join(", ") || "ninguna"
                }</span></div><div><button type="button" class="rowaction" data-edit-variant="${esc(v.id)}">Editar</button><button type="button" class="rowaction danger-action" data-remove-variant="${esc(v.id)}">${v.is_active ? "Marcar fuera de stock" : "Marcar disponible"}</button><button type="button" class="rowaction danger-action" data-delete-variant="${esc(v.id)}">Eliminar</button></div></div>`,
            )
            .join("") ||
          '<div class="empty">Agrega al menos una variante.</div>'
        }</div></div>
        ${catalogFeatureEnabled("catalog_addons_enabled") ? `<div class="editor-section"><div class="editor-heading"><strong>Agregados permitidos</strong><button type="button" class="rowaction" data-new-addon>＋ Agregar agregado</button></div><div class="product-addon-list">${
          editor.addonIds
            .map((id) => byId(data.addons, id))
            .filter(Boolean)
            .map(
              (x) =>
                `<div class="product-addon-row"><span><strong>${esc(x.name)}</strong><small>${money(x.price)} · ${x.is_active ? "Disponible" : "Fuera de stock"}</small></span><button type="button" class="rowaction danger-action" data-unassign-addon="${esc(x.id)}">Quitar</button><input type="hidden" name="addon" value="${esc(x.id)}"></div>`,
            )
            .join("") ||
          '<div class="empty">Este producto aún no tiene agregados permitidos.</div>'
        }</div></div>` : ""}
        <p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel-editor>Cancelar</button><button type="submit" class="btn primary" ${editor.busy ? "disabled" : ""}>Guardar producto</button></div></form>`;
      d.querySelector("[data-cancel-editor]").onclick = () => d.close();
      d.querySelector("[data-add-variant]").onclick = () => openVariantDialog();
      d.querySelectorAll("[data-edit-variant]").forEach(
        (b) =>
          (b.onclick = () => {
            const v = editor.variants.find(
              (x) => x.id === b.dataset.editVariant,
            );
            if (!v) return;
            openVariantDialog(v);
          }),
      );
      d.querySelectorAll("[data-remove-variant]").forEach(
        (b) =>
          (b.onclick = async () => {
            const v = editor.variants.find(
              (x) => x.id === b.dataset.removeVariant,
            );
            if (!v) return;
            v.is_active = !v.is_active;
            draw();
          }),
      );
      d.querySelectorAll("[data-delete-variant]").forEach(
        (b) =>
          (b.onclick = async () => {
            const v = editor.variants.find(
              (x) => x.id === b.dataset.deleteVariant,
            );
            if (!v || !(await confirmVariantDelete(v))) return;
            if (v.id.startsWith("new-")) {
              editor.variants = editor.variants.filter((x) => x !== v);
              draw();
              return;
            }
            const { error } = await supabase
              .from("variants")
              .delete()
              .eq("id", v.id);
            if (error) {
              toast(error.message || "No se pudo eliminar la variante.");
              return;
            }
            editor.variants = editor.variants.filter((x) => x.id !== v.id);
            data.variantLocations = data.variantLocations.filter(
              (x) => x.variant_id !== v.id,
            );
            draw();
          }),
      );
      d.querySelector("[data-new-addon]")?.addEventListener("click", openAddonPicker);
      d.querySelectorAll("[data-unassign-addon]").forEach(
        (b) =>
          (b.onclick = () => {
            const id = b.dataset.unassignAddon;
            editor.addonIds = editor.addonIds.filter((x) => x !== id);
            if (id.startsWith("new-addon-")) {
              editor.newAddons = editor.newAddons.filter((x) => x.id !== id);
              data.addons = data.addons.filter((x) => x.id !== id);
            }
            draw();
          }),
      );
      d.querySelector("form").onsubmit = async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const values = new FormData(form);
        const errorBox = d.querySelector(".password-error");
        const name = String(values.get("name") || "").trim();
        if (!name) {
          errorBox.textContent = "Escribe el nombre del producto.";
          return;
        }
        if (
          editor.product.product_kind === "standard" &&
          !editor.variants.length
        ) {
          errorBox.textContent = "Agrega al menos una variante.";
          return;
        }
        const categoryIds = values.getAll("category");
        const tagIds = values.getAll("tag");
        let addonIds = values.getAll("addon");
        editor.busy = true;
        d.querySelector("button[type=submit]").disabled = true;
        try {
          const firstCategory = categoryIds[0] || null;
          let savedProduct;
          if (product) {
            const { data: updated, error } = await supabase
              .from("products")
              .update({
                name,
                description:
                  String(values.get("description") || "").trim() || null,
                category_id: firstCategory,
              })
              .eq("id", product.id)
              .select("id,name,description,category_id,product_kind,is_active")
              .single();
            if (error) throw error;
            savedProduct = updated;
          } else {
            const { data: created, error } = await supabase
              .from("products")
              .insert({
                name,
                description:
                  String(values.get("description") || "").trim() || null,
                category_id: firstCategory,
                product_kind: "standard",
                is_active: false,
              })
              .select("id,name,description,category_id,product_kind,is_active")
              .single();
            if (error) throw error;
            savedProduct = created;
          }
          for (const pendingAddon of (catalogFeatureEnabled("catalog_addons_enabled") ? editor.newAddons : []).filter((x) =>
            addonIds.includes(x.id),
          )) {
            const { data: createdAddon, error } = await supabase
              .from("addons")
              .insert({
                name: pendingAddon.name,
                price: pendingAddon.price,
                is_active: true,
              })
              .select("id,name,price,is_active")
              .single();
            if (error) throw error;
            data.addons = data.addons.filter((x) => x.id !== pendingAddon.id);
            data.addons.push(createdAddon);
            addonIds = addonIds.map((id) =>
              id === pendingAddon.id ? createdAddon.id : id,
            );
          }
          const categoriesSync = await syncRelation(
            "product_categories",
            "category_id",
            savedProduct.id,
            categoryIds,
            "product_id",
          );
          if (categoriesSync.error) throw categoriesSync.error;
          const tagsSync = await syncRelation(
            "product_tags",
            "tag_id",
            savedProduct.id,
            tagIds,
            "product_id",
          );
          if (tagsSync.error) throw tagsSync.error;
          if (catalogFeatureEnabled("catalog_addons_enabled")) {
            const addonsSync = await syncRelation(
              "product_addons",
              "addon_id",
              savedProduct.id,
              addonIds,
              "product_id",
            );
            if (addonsSync.error) throw addonsSync.error;
          }
          for (const variant of editor.variants) {
            let savedVariant;
            if (variant.id.startsWith("new-")) {
              const { data: created, error } = await supabase
                .from("variants")
                .insert({
                  product_id: savedProduct.id,
                  name: variant.name,
                  price: variant.price,
                  is_active: variant.is_active,
                })
                .select("id,product_id,name,price,is_active")
                .single();
              if (error) throw error;
              savedVariant = created;
            } else {
              const { data: updated, error } = await supabase
                .from("variants")
                .update({
                  name: variant.name,
                  price: variant.price,
                  is_active: variant.is_active,
                })
                .eq("id", variant.id)
                .select("id,product_id,name,price,is_active")
                .single();
              if (error) throw error;
              savedVariant = updated;
            }
            const locationRows = data.variantLocations.filter(
              (x) => x.variant_id === savedVariant.id,
            );
            const currentLocations = locationRows.map((x) => x.location_id);
            const toRemove = locationRows
              .filter(
                (x) =>
                  x.is_available && !variant.locations.includes(x.location_id),
              )
              .map((x) => x.location_id);
            if (toRemove.length) {
              const { error } = await supabase
                .from("variant_locations")
                .delete()
                .eq("variant_id", savedVariant.id)
                .in("location_id", toRemove);
              if (error) throw error;
            }
            const toEnable = variant.locations.filter((id) =>
              locationRows.some((x) => x.location_id === id && !x.is_available),
            );
            if (toEnable.length) {
              const { error } = await supabase
                .from("variant_locations")
                .update({ is_available: true })
                .eq("variant_id", savedVariant.id)
                .in("location_id", toEnable);
              if (error) throw error;
            }
            const toAdd = variant.locations.filter(
              (id) => !currentLocations.includes(id),
            );
            if (toAdd.length) {
              const { error } = await supabase
                .from("variant_locations")
                .insert(
                  toAdd.map((location_id) => ({
                    variant_id: savedVariant.id,
                    location_id,
                    is_available: true,
                  })),
                );
              if (error) throw error;
            }
          }
          if (!product) {
            const { error: activateError } = await supabase
              .from("products")
              .update({ is_active: true })
              .eq("id", savedProduct.id);
            if (activateError) throw activateError;
          }
          d.close();
          await loadCatalog();
          toast(product ? "Producto actualizado." : "Producto creado.");
        } catch (error) {
          editor.busy = false;
          errorBox.textContent =
            error.message || "No se pudo guardar el producto.";
          d.querySelector("button[type=submit]").disabled = false;
        }
      };
    };
    draw();
    document.body.appendChild(d);
    d.showModal();
    d.addEventListener("close", () => {
      const pendingIds = new Set(editor.newAddons.map((x) => x.id));
      data.addons = data.addons.filter((x) => !pendingIds.has(x.id));
      d.remove();
    });
  }

  // Abre el editor para crear o modificar una categoría.
  function openCategoryEditor(category = null) {
    const selected = category ? productCatsByCategory(category.id) : [];
    const d = document.createElement("dialog");
    d.className = "password-dialog catalog-editor";
    d.innerHTML = `<form method="dialog"><div class="panel-title">${category ? "Editar categoría" : "Crear categoría"}</div><label class="dialog-label">Nombre<input name="name" maxlength="100" required value="${esc(category?.name || "")}"></label><label class="dialog-label">Productos (opcional)<div class="check-list">${data.products
      .filter((x) => x.product_kind === "standard")
      .map(
        (x) =>
          `<label><input type="checkbox" name="product" value="${esc(x.id)}" ${selected.includes(x.id) ? "checked" : ""}> ${esc(x.name)}</label>`,
      )
      .join(
        "",
      )}</div></label><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel>Cancelar</button><button type="submit" class="btn primary">Guardar</button></div></form>`;
    d.querySelector("[data-cancel]").onclick = () => d.close();
    d.querySelector("form").onsubmit = async (event) => {
      event.preventDefault();
      const f = new FormData(event.currentTarget),
        name = String(f.get("name") || "").trim(),
        productIds = f.getAll("product"),
        err = d.querySelector(".password-error");
      if (!name) {
        err.textContent = "Escribe el nombre de la categoría.";
        return;
      }
      let saved;
      if (category) {
        const result = await supabase
          .from("categories")
          .update({ name })
          .eq("id", category.id)
          .select("id,name,sort_order")
          .single();
        if (result.error) {
          err.textContent = result.error.message;
          return;
        }
        saved = result.data;
      } else {
        const result = await supabase
          .from("categories")
          .insert({ name })
          .select("id,name,sort_order")
          .single();
        if (result.error) {
          err.textContent = result.error.message;
          return;
        }
        saved = result.data;
      }
      for (const product of data.products) {
        const has = data.productCategories.some(
            (x) => x.product_id === product.id && x.category_id === saved.id,
          ),
          want = productIds.includes(product.id);
        if (want && !has) {
          const { error } = await supabase
            .from("product_categories")
            .insert({ product_id: product.id, category_id: saved.id });
          if (error) {
            err.textContent = error.message;
            return;
          }
        }
        if (!want && has) {
          const { error } = await supabase
            .from("product_categories")
            .delete()
            .eq("product_id", product.id)
            .eq("category_id", saved.id);
          if (error) {
            err.textContent = error.message;
            return;
          }
        }
      }
      d.close();
      await loadCatalog();
      toast(category ? "Categoría actualizada." : "Categoría creada.");
    };
    document.body.appendChild(d);
    d.showModal();
    d.addEventListener("close", () => d.remove());
  }

  // Abre el editor para crear o modificar una etiqueta.
  function openTagEditor(tag = null) {
    const selected = tag
      ? data.productTags
          .filter((x) => x.tag_id === tag.id)
          .map((x) => x.product_id)
      : [];
    const d = document.createElement("dialog");
    d.className = "password-dialog catalog-editor";
    d.innerHTML = `<form method="dialog"><div class="panel-title">${tag ? "Editar etiqueta" : "Crear etiqueta"}</div><label class="dialog-label">Nombre<input name="name" maxlength="100" required value="${esc(tag?.name || "")}"></label><label class="dialog-label">Productos (opcional)<div class="check-list">${data.products
      .filter((x) => x.product_kind === "standard")
      .map(
        (x) =>
          `<label><input type="checkbox" name="product" value="${esc(x.id)}" ${selected.includes(x.id) ? "checked" : ""}> ${esc(x.name)}</label>`,
      )
      .join(
        "",
      )}</div></label><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel>Cancelar</button><button type="submit" class="btn primary">Guardar</button></div></form>`;
    d.querySelector("[data-cancel]").onclick = () => d.close();
    d.querySelector("form").onsubmit = async (event) => {
      event.preventDefault();
      const f = new FormData(event.currentTarget),
        name = String(f.get("name") || "").trim(),
        productIds = f.getAll("product"),
        err = d.querySelector(".password-error");
      if (!name) {
        err.textContent = "Escribe el nombre de la etiqueta.";
        return;
      }
      let saved;
      if (tag) {
        const result = await supabase
          .from("tags")
          .update({ name })
          .eq("id", tag.id)
          .select("id,name")
          .single();
        if (result.error) {
          err.textContent = result.error.message;
          return;
        }
        saved = result.data;
      } else {
        const result = await supabase
          .from("tags")
          .insert({ name })
          .select("id,name")
          .single();
        if (result.error) {
          err.textContent = result.error.message;
          return;
        }
        saved = result.data;
      }
      for (const product of data.products) {
        const has = data.productTags.some(
            (x) => x.product_id === product.id && x.tag_id === saved.id,
          ),
          want = productIds.includes(product.id);
        if (want && !has) {
          const { error } = await supabase
            .from("product_tags")
            .insert({ product_id: product.id, tag_id: saved.id });
          if (error) {
            err.textContent = error.message;
            return;
          }
        }
        if (!want && has) {
          const { error } = await supabase
            .from("product_tags")
            .delete()
            .eq("product_id", product.id)
            .eq("tag_id", saved.id);
          if (error) {
            err.textContent = error.message;
            return;
          }
        }
      }
      d.close();
      await loadCatalog();
      toast(tag ? "Etiqueta actualizada." : "Etiqueta creada.");
    };
    document.body.appendChild(d);
    d.showModal();
    d.addEventListener("close", () => d.remove());
  }

  // Abre el administrador de agregados.
  function openAddonManager(addon = null) {
    if (!catalogFeatureEnabled("catalog_addons_enabled")) return;
    const selected = addon ? productAddonIdsForAddon(addon.id) : [];
    const d = document.createElement("dialog");
    d.className = "password-dialog catalog-editor";
    d.innerHTML = `<form method="dialog"><div class="panel-title">${addon ? "Editar agregado" : "Crear agregado"}</div><p class="meta">Los agregados son compartidos entre sedes.</p><label class="dialog-label">Nombre<input name="name" maxlength="100" required value="${esc(addon?.name || "")}"></label><label class="dialog-label">Precio (S/)<input name="price" type="number" min="0" step="any" required placeholder="0.00" value="${esc(addon?.price ?? "")}"></label><label class="dialog-label">Productos que lo permiten<div class="check-list">${
      data.products
        .filter((x) => x.product_kind === "standard")
        .map(
          (x) =>
            `<label><input type="checkbox" name="product" value="${esc(x.id)}" ${selected.includes(x.id) ? "checked" : ""}> ${esc(x.name)}</label>`,
        )
        .join("") || '<span class="meta">Aún no hay productos.</span>'
    }</div></label><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel>Cancelar</button><button type="submit" class="btn primary">${addon ? "Guardar cambios" : "Crear agregado"}</button></div></form>`;
    d.querySelector("[data-cancel]").onclick = () => d.close();
    d.querySelector("form").onsubmit = async (event) => {
      event.preventDefault();
      const f = new FormData(event.currentTarget),
        name = String(f.get("name") || "").trim(),
        price = Number(f.get("price")),
        products = f.getAll("product"),
        err = d.querySelector(".password-error");
      if (!name || !Number.isFinite(price) || price < 0) {
        err.textContent = "Revisa el nombre y el precio.";
        return;
      }
      if ((!addon || Number(addon.price) !== price) && !isTenthSol(f.get("price"))) {
        window.alert(tenthSolValidationMessage);
        return;
      }
      const submit = d.querySelector("button[type=submit]");
      submit.disabled = true;
      const result = addon
        ? await supabase
            .from("addons")
            .update({ name, price })
            .eq("id", addon.id)
            .select("id,name,price,is_active")
            .single()
        : await supabase
            .from("addons")
            .insert({ name, price, is_active: true })
            .select("id,name,price,is_active")
            .single();
      if (result.error) {
        submit.disabled = false;
        err.textContent =
          result.error.message || "No se pudo guardar el agregado.";
        return;
      }
      const saved = result.data;
      for (const product of data.products.filter(
        (x) => x.product_kind === "standard",
      )) {
        const has = data.productAddons.some(
            (x) => x.product_id === product.id && x.addon_id === saved.id,
          ),
          want = products.includes(product.id);
        if (want && !has) {
          const { error } = await supabase
            .from("product_addons")
            .insert({ product_id: product.id, addon_id: saved.id });
          if (error) {
            err.textContent = error.message;
            submit.disabled = false;
            return;
          }
        }
        if (!want && has) {
          const { error } = await supabase
            .from("product_addons")
            .delete()
            .eq("product_id", product.id)
            .eq("addon_id", saved.id);
          if (error) {
            err.textContent = error.message;
            submit.disabled = false;
            return;
          }
        }
      }
      d.close();
      await loadCatalog();
      toast(addon ? "Agregado actualizado." : "Agregado creado.");
    };
    document.body.appendChild(d);
    d.showModal();
    d.addEventListener("close", () => d.remove());
  }

  function promotionInvalidReason(promo) {
    const conditions = promo.rule?.conditions || [];
    const coupon = conditions.find((condition) => condition.type === "coupon");
    if (coupon) {
      const code = data.promotionCodes.find((item) => item.id === coupon.code_id);
      if (!code || !code.active || Date.parse(code.ends_at) <= Date.now()) return "Código inválido, pausado o vencido";
    }
    if (conditions.some((condition) => condition.type === "location" && !data.locations.some((location) => location.id === condition.location_id))) return "Sede requerida ya no disponible";
    const productIds = new Set();
    const addonIds = new Set();
    const categoryIds = new Set();
    const tagIds = new Set();
    const groupIds = new Set();
    const primary = promo.rule?.primary || {};
      const referenced = primary.type === "fixed_bundle" ? primary.items || []
      : primary.type === "bcgc" ? [...(primary.buy || []), ...(primary.get?.type === "bundle" ? primary.get.items || [] : primary.get?.type === "discount_each" ? [primary.get] : [])] : [];
    for (const item of referenced) {
      if (item.product_id) productIds.add(item.product_id);
      for (const addon of item.addons || []) addonIds.add(addon.addon_id);
      for (const variantId of item.variant_ids || []) if (!byId(data.variants, variantId)?.is_active || byId(data.variants, variantId)?.product_id !== item.product_id) return "Variante de la regla ya no disponible";
    }
    (primary.buy_categories || []).forEach((id) => categoryIds.add(id));
    (primary.buy_tags || []).forEach((id) => tagIds.add(id));
    (primary.buy_groups || []).forEach((id) => groupIds.add(id));
    if ([...productIds].some((id) => {
      const product = byId(data.products, id);
      return !product || !product.is_active || product.product_kind !== "standard";
    })) return "Producto de la regla ya no disponible";
    if (primary.type === "bcgc" && primary.get?.type === "discount_each") {
      const target = primary.get;
      if (!promoVariants(target.product_id).length) return "El producto de precio especial ya no tiene variantes activas";
      if (target.allow_addons && (!catalogFeatureEnabled("catalog_addons_enabled") || (target.addons || []).some((entry) => !data.addons.some((addon) => addon.id === entry.addon_id && addon.is_active) || !data.productAddons.some((link) => link.product_id === target.product_id && link.addon_id === entry.addon_id)))) return "Un agregado del producto de precio especial ya no está disponible";
    }
    if ([...categoryIds].some((id) => !data.categories.some((category) => category.id === id))) return "Categoría requerida ya no disponible";
    if ([...tagIds].some((id) => !data.tags.some((tag) => tag.id === id))) return "Etiqueta requerida ya no disponible";
    if (groupIds.size && !catalogFeatureEnabled("catalog_category_groups_enabled")) return "groups_disabled";
    if ([...groupIds].some((id) => !data.groups.includes(id) || !data.categories.some((category) => category.id === id))) return "Grupo de categorías requerido ya no disponible";
    const referencedItems = primary.type === "fixed_bundle" ? primary.items || []
      : primary.type === "bcgc" ? [...(primary.buy || []), ...(primary.get?.type === "bundle" ? primary.get.items || [] : primary.get?.type === "discount_each" ? [primary.get] : [])] : [];
    if (referencedItems.some((item) => item.variant_id && (!byId(data.variants, item.variant_id)?.is_active || byId(data.variants, item.variant_id)?.product_id !== item.product_id))) return "Variante de la regla ya no disponible";
    if (addonIds.size && !catalogFeatureEnabled("catalog_addons_enabled")) return "Agregados desactivados";
    if ([...addonIds].some((id) => !byId(data.addons, id)?.is_active)) return "Agregado de la regla ya no disponible";
    for (const item of referencedItems) {
      if ((item.addons || []).some((addon) => !data.productAddons.some((link) => link.product_id === item.product_id && link.addon_id === addon.addon_id))) return "El agregado ya no está vinculado a su producto";
    }
    return "";
  }

  const promoProducts = () => data.products.filter((product) => product.product_kind === "standard");
  const promoVariants = (productId) => data.variants.filter((variant) => variant.product_id === productId && variant.is_active);
  function promoItemEditorRows(prefix, { ranges = false, addons = false } = {}) {
    return promoProducts().map((product) => {
      const variants = promoVariants(product.id);
      const addonChoices = catalogFeatureEnabled("catalog_addons_enabled")
        ? data.productAddons.filter((link) => link.product_id === product.id).map((link) => byId(data.addons, link.addon_id)).filter((addon) => addon?.is_active)
        : [];
          return `<div class="promotion-product-config" data-promo-product-row="${prefix}" data-product-id="${esc(product.id)}"><label class="promotion-product-pick"><input type="checkbox" name="${prefix}_product" value="${esc(product.id)}"><span>${esc(product.name)}</span></label><select name="${prefix}_variant_${esc(product.id)}" aria-label="Variante de ${esc(product.name)}"><option value="">${prefix === "condition" || prefix === "buy" ? "Cualquier variante" : "Elige variante"}</option>${variants.map((variant) => `<option value="${esc(variant.id)}">${esc(variant.name)} · ${money(variant.price)}</option>`).join("")}</select>${ranges ? `<label>Mín<input type="number" name="${prefix}_min_${esc(product.id)}" min="1" max="15" value="1"></label><label>Máx<input type="number" name="${prefix}_max_${esc(product.id)}" min="1" max="15" value="3"></label>` : `<label>Cant.<input type="number" name="${prefix}_qty_${esc(product.id)}" min="1" max="15" value="1"></label>`}${addons && addonChoices.length ? `<details class="promotion-addon-picks"><summary>Agregados permitidos</summary>${addonChoices.map((addon) => `<label><input type="checkbox" name="${prefix}_addon_${esc(product.id)}" value="${esc(addon.id)}">${esc(addon.name)}</label>`).join("")}</details>` : ""}</div>`;
    }).join("") || '<p class="meta">Crea productos antes de configurar esta promoción.</p>';
  }

  function promotionConditionSummary(rule) {
    const names = { arbitrary: "Autorización arbitraria", coupon: "Cupón", location: "Sede específica", period: "Período", weekday: "Día de semana", daily_window: "Hora del día", channel: "Canal de venta" };
    const conditions = (rule.conditions || []).map((condition) => {
      if (condition.type === "coupon") return `Cupón: ${data.promotionCodes.find((code) => code.id === condition.code_id)?.name || "Código"}`;
      if (condition.type === "location") return `Sede: ${data.locations.find((location) => location.id === condition.location_id)?.name || "Sede no disponible"}`;
      if (condition.type === "period") return `Período: ${new Date(condition.starts_at).toLocaleString("es-PE")} – ${new Date(condition.ends_at).toLocaleString("es-PE")}`;
      if (condition.type === "weekday") return `Días: ${(condition.days || []).map((day) => ["dom","lun","mar","mié","jue","vie","sáb"][day]).join(", ")}`;
      if (condition.type === "daily_window") return `Horario: ${condition.starts_at}–${condition.ends_at}`;
      return names[condition.type] || condition.type;
    });
    const primary = rule.primary || {};
    let consequence = "";
    if (primary.type === "cartwide") {
      const trigger = Number(primary.threshold ?? primary.min_total ?? 0);
      consequence = `Monto gatillo ${money(trigger)} · ${money(primary.discount?.value)} de descuento fijo por uso`;
    }
    if (primary.type === "fixed_bundle") consequence = `Tupla por ${money(primary.price)}`;
    if (primary.type === "bcgc") consequence = primary.get.type === "bundle" ? `Recibe productos por ${money(primary.get.price)}` : primary.get.type === "discount_all" ? `Descuento global a productos de compra: ${primary.get.value}${primary.get.discount_type === "percent" ? "%" : " soles"}` : "Descuento definido para cada producto de compra";
    return `${conditions.length ? conditions.join(" Y ") : "Sin condiciones adicionales"} · ${consequence}`;
  }

  function promotionInvalidLabel(reason) {
    return ({
      coupon_invalidated: "el cupón requerido no está disponible",
      product_invalidated: "un producto o variante requerido ya no está disponible",
      category_invalidated: "una categoría requerida ya no está disponible",
      tag_invalidated: "una etiqueta requerida ya no está disponible",
      groups_disabled: "los grupos de categorías están desactivados",
      group_invalidated: "un grupo de categorías requerido ya no está disponible",
      addon_invalidated: "un agregado requerido ya no está disponible",
      addons_disabled: "los agregados requeridos están desactivados",
      location_invalidated: "una sede requerida ya no está activa",
      promotion_missing: "la promoción ya no existe",
      promotion_rule_invalid: "la regla guardada no es válida",
    })[reason] || String(reason || "una dependencia dejó de estar disponible").replaceAll("_", " ");
  }

  function promotionInvalidationHint(promo, reason) {
    if (["groups_disabled", "addons_disabled"].includes(reason))
      return "Puede recuperarse al volver a activar esa función del catálogo.";
    if (reason === "coupon_invalidated") {
      const coupon = (promo.rule?.conditions || [])
        .filter((condition) => condition.type === "coupon")
        .map((condition) => data.promotionCodes.find((code) => code.id === condition.code_id))
        .find(Boolean);
      if (coupon && coupon.active === false && Date.parse(coupon.ends_at) > Date.now())
        return "Puede recuperarse al reactivar el código antes de su caducidad.";
      return "El código fue eliminado o caducó. Esta promoción no se puede reparar; elimínala y crea otra si aún la necesitas.";
    }
    const primary = promo.rule?.primary || {};
    const items = primary.type === "fixed_bundle" ? [...(primary.items || [])]
      : primary.type === "bcgc" ? [...(primary.buy || []), ...(primary.get?.type === "bundle" ? primary.get.items || [] : [])]
      : [];
    if (primary.type === "bcgc" && primary.get?.type === "discount_each") items.push(primary.get);
    if (reason === "product_invalidated") {
      const missingProduct = items.some((item) => !byId(data.products, item.product_id));
      const missingVariant = items.some((item) => [item.variant_id, ...(item.variant_ids || [])].filter(Boolean).some((id) => !byId(data.variants, id)));
      return missingProduct || missingVariant
        ? "Se eliminó un producto o variante requerido. Esta promoción no se puede reparar; elimínala y crea otra si aún la necesitas."
        : "Puede recuperarse al volver a activar el producto o sus variantes requeridas.";
    }
    if (reason === "addon_invalidated") {
      const addonRefs = [...items.flatMap((item) => item.addons || []), ...(primary.get?.type === "discount_each" ? primary.get.addons || [] : [])];
      return addonRefs.some((entry) => !byId(data.addons, entry.addon_id))
        ? "Se eliminó un agregado requerido. Esta promoción no se puede reparar; elimínala y crea otra si aún la necesitas."
        : "Puede recuperarse al volver a activar o vincular el agregado requerido.";
    }
    if (reason === "location_invalidated") {
      const locationId = (promo.rule?.conditions || []).find((condition) => condition.type === "location")?.location_id;
      return byId(data.allLocations, locationId)
        ? "Puede recuperarse al volver a activar la sede requerida."
        : "Se eliminó la sede requerida. Esta promoción no se puede reparar; elimínala y crea otra si aún la necesitas.";
    }
    if (["category_invalidated", "tag_invalidated", "group_invalidated", "promotion_missing"].includes(reason))
      return "Se eliminó una dependencia requerida. Esta promoción no se puede reparar; elimínala y crea otra si aún la necesitas.";
    return "La regla no se puede aplicar en su estado actual. Revísala antes de volver a usarla.";
  }

  function promotionDetailLines(promo) {
    const snapshot = promo.detail_snapshot || {};
    const rule = snapshot.rule || promo.rule || {};
    const productNames = snapshot.product_names || {};
    const variantNames = snapshot.variant_names || {};
    const addonNames = snapshot.addon_names || {};
    const codeNames = snapshot.code_names || {};
    const locationNames = snapshot.location_names || {};
    const itemText = (item) => {
      const name = productNames[item.product_id] || byId(data.products, item.product_id)?.name || `Producto ${String(item.product_id || "").slice(0, 8)}`;
      const variant = item.variant_id ? variantNames[item.variant_id] || byId(data.variants, item.variant_id)?.name || `variante ${String(item.variant_id).slice(0, 8)}` : "cualquier variante";
      const selectedVariants = (item.variant_ids || []).map((id) => variantNames[id] || byId(data.variants, id)?.name || `variante ${String(id).slice(0, 8)}`);
      const qty = item.min_quantity != null ? `${item.min_quantity}–${item.max_quantity} unidades` : `${item.quantity || 1} unidad(es)`;
      const addons = (item.addons || []).map((addon) => addonNames[addon.addon_id] || byId(data.addons, addon.addon_id)?.name || `agregado ${String(addon.addon_id).slice(0, 8)}`);
      const variantText = selectedVariants.length ? selectedVariants.join(", ") : variant;
      return `${name} · ${variantText} · ${qty}${addons.length ? ` · Agregados permitidos: ${addons.join(", ")}` : item.allow_addons === false ? " · Sin agregados" : ""}`;
    };
    const conditions = (rule.conditions || []).map((condition) => {
      if (condition.type === "arbitrary") return "Autorización arbitraria: no requiere otras condiciones; al aplicarla exige contraseña de Admin.";
      if (condition.type === "coupon") return `Cupón requerido: ${codeNames[condition.code_id] || data.promotionCodes.find((code) => code.id === condition.code_id)?.name || `código ${String(condition.code_id || "").slice(0, 8)}`}`;
      if (condition.type === "location") return `Sede del pedido: ${locationNames[condition.location_id] || data.locations.find((location) => location.id === condition.location_id)?.name || `Sede ${String(condition.location_id || "").slice(0, 8)} no disponible`}`;
      if (condition.type === "period") return `Periodo de vigencia: ${new Date(condition.starts_at).toLocaleString("es-PE")} a ${new Date(condition.ends_at).toLocaleString("es-PE")}`;
      if (condition.type === "weekday") return `Días de la semana: ${(condition.days || []).map((day) => ["domingo","lunes","martes","miércoles","jueves","viernes","sábado"][day]).join(", ")}`;
      if (condition.type === "daily_window") return `Lapso diario: ${condition.starts_at} a ${condition.ends_at}`;
      if (condition.type === "channel") return "Canal de venta";
      return String(condition.type || "Condición");
    });
    const primary = rule.primary || {};
    let primaryTitle = "";
    let primaryLines = [];
    let consequence = "";
    if (primary.type === "cartwide") {
      if (primary.condition_enabled !== false) {
        primaryTitle = "Monto gatillo del carrito";
        const trigger = Number(primary.threshold ?? primary.min_total ?? 0);
        primaryLines = [`Cada múltiplo de ${money(trigger)} alcanzado en el pedido habilita un reclamo; el excedente cuenta para el siguiente.`];
      }
      consequence = `Descuento fijo por uso: ${money(primary.discount?.value)}.`;
    } else if (primary.type === "fixed_bundle") {
      primaryTitle = "Tupla específica de productos";
      primaryLines = (primary.items || []).map(itemText);
      consequence = `Precio final de la tupla: ${money(primary.price)}.`;
    } else if (primary.type === "bcgc") {
      if (primary.condition_enabled !== false) {
        primaryTitle = "Compra ciertos ítems, recibe ciertos ítems";
        primaryLines = [
          ...(primary.buy || []).map((item) => `OR · Producto: ${itemText(item)}`),
          ...(primary.buy_categories || []).map((id) => `OR · Cualquier producto de la categoría ${snapshot.category_names?.[id] || byId(data.categories, id)?.name || "no disponible"}`),
          ...(primary.buy_tags || []).map((id) => `OR · Cualquier producto con la etiqueta ${snapshot.tag_names?.[id] || byId(data.tags, id)?.name || "no disponible"}`),
          ...(primary.buy_groups || []).map((id) => `OR · Cualquier producto del grupo ${snapshot.category_names?.[id] || byId(data.categories, id)?.name || "no disponible"}`),
        ];
      }
      const get = primary.get || {};
      if (get.type === "bundle") consequence = `Al cumplir la compra, recibe: ${(get.items || []).map(itemText).join("; ")}. Precio final: ${money(get.price)}.`;
      else if (get.type === "discount_all") consequence = `Descuento global a la compra: ${get.discount_type === "percent" ? `${get.value}%` : money(get.value)}${get.include_addons ? ", incluye agregados" : ""}.`;
      else if (get.type === "discount_each") consequence = `Al aplicar, el colaborador agrega manualmente ${itemText({ product_id: get.product_id, variant_ids: get.variant_ids, any_variants: get.any_variants, allow_addons: get.allow_addons, addons: get.addons })}; recibe ${get.discount_type === "percent" ? `${get.value}%` : `${money(get.value)} de descuento por unidad`}${get.allow_addons ? " con los agregados permitidos" : " sin agregados"}. Cada agregado cuenta como un uso.`;
    }
    return { rule, conditions, primaryTitle, primaryLines, consequence, snapshot };
  }

  function buildPromotionDetailSnapshot(name, note, rule, maxClaims) {
    const snapshot = { name, note: note || "", rule: JSON.parse(JSON.stringify(rule)), max_claims_per_order: maxClaims, product_names: {}, variant_names: {}, addon_names: {}, category_names: {}, tag_names: {}, code_names: {}, location_names: {} };
    const primary = rule.primary || {};
    const items = [
      ...(primary.items || []), ...(primary.buy || []), ...(primary.get?.items || []), ...(primary.get?.type === "discount_each" ? [primary.get] : []),
    ];
    for (const item of items) {
      const product = byId(data.products, item.product_id);
      if (product) snapshot.product_names[item.product_id] = product.name;
      const variant = item.variant_id ? byId(data.variants, item.variant_id) : null;
      if (variant) snapshot.variant_names[item.variant_id] = variant.name;
      for (const variantId of item.variant_ids || []) {
        const selectedVariant = byId(data.variants, variantId);
        if (selectedVariant) snapshot.variant_names[variantId] = selectedVariant.name;
      }
      for (const addon of item.addons || []) {
        const record = byId(data.addons, addon.addon_id);
        if (record) snapshot.addon_names[addon.addon_id] = record.name;
      }
    }
    for (const id of [...(primary.buy_categories || []), ...(primary.buy_groups || [])]) {
      const category = byId(data.categories, id);
      if (category) snapshot.category_names[id] = category.name;
    }
    for (const id of primary.buy_tags || []) {
      const tag = byId(data.tags, id);
      if (tag) snapshot.tag_names[id] = tag.name;
    }
    for (const condition of rule.conditions || []) {
      if (condition.type === "coupon") {
        const code = data.promotionCodes.find((item) => item.id === condition.code_id);
        if (code) snapshot.code_names[condition.code_id] = code.name;
      }
      if (condition.type === "location") {
        const location = data.locations.find((item) => item.id === condition.location_id);
        if (location) snapshot.location_names[condition.location_id] = location.name;
      }
    }
    return snapshot;
  }

  function openPromotionDetail(promo, { orderContext = false } = {}) {
    if (!promo) return;
    const invalidReason = promotionInvalidReason(promo);
    const { conditions, primaryTitle, primaryLines, consequence, snapshot } = promotionDetailLines(promo);
    const d = document.createElement("dialog");
    d.className = "password-dialog entity-dialog promotion-detail-dialog";
    const reasonLine = invalidReason ? `<p class="promotion-invalid-notice">Promoción invalidada: ${esc(promotionInvalidLabel(invalidReason))}. No se puede aplicar. ${esc(promotionInvalidationHint(promo, invalidReason))}</p>` : "";
    d.innerHTML = `<div class="promotion-detail-header"><div><div class="panel-title">${esc(snapshot.name || promo.name)}</div>${orderContext ? '<p class="meta">Detalle de la promoción disponible para este pedido.</p>' : ""}</div><button type="button" class="icon" data-close-promotion-detail aria-label="Cerrar detalle">×</button></div>${reasonLine}<section class="promotion-detail-section"><h3>Condiciones</h3>${conditions.length ? `<ul>${conditions.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>` : '<p class="meta">Esta promoción no añade condiciones secundarias.</p>'}${primaryTitle ? `<h4>${esc(primaryTitle)}</h4>${primaryLines.length ? `<ul>${primaryLines.map((line) => `<li>${esc(line)}</li>`).join("")}</ul>` : ""}` : ""}</section><section class="promotion-detail-section"><h3>Consecuencia</h3><p>${esc(consequence || "No hay una consecuencia disponible en la regla guardada.")}</p></section><section class="promotion-detail-section"><h3>Máximo por pedido</h3><p>${Number(snapshot.max_claims_per_order || promo.max_claims_per_order)} ${Number(snapshot.max_claims_per_order || promo.max_claims_per_order) === 1 ? "uso" : "usos"}</p></section><section class="promotion-detail-section"><h3>Aclaraciones para el equipo</h3><p>${esc(snapshot.note || promo.note || "No hay aclaraciones puntuales")}</p></section><div class="dialog-actions"><button type="button" class="btn secondary" data-close-promotion-detail>Cerrar</button></div>`;
    d.querySelectorAll("[data-close-promotion-detail]").forEach((button) => button.onclick = () => d.close());
    document.body.append(d);
    d.showModal();
    d.addEventListener("close", () => d.remove(), { once: true });
  }

  function dateTimeLocalValue(date) {
    const d = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return d.toISOString().slice(0, 16);
  }

  function promotionDateTimeField(name, label) {
    return `<label class="dialog-label promotion-date-field"><span>${esc(label)}</span><input type="hidden" name="${esc(name)}" data-promotion-date-value><button type="button" class="promotion-date-trigger" data-promotion-date-trigger aria-haspopup="dialog"><span data-promotion-date-label>Elige fecha y hora</span><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="16" rx="2"/><path d="M7.5 3v4M16.5 3v4M3.5 9.5h17"/></svg></button></label>`;
  }

  function promotionClockTimeField(name, label) {
    return `<label class="dialog-label promotion-date-field"><span>${esc(label)}</span><input type="hidden" name="${esc(name)}" data-promotion-clock-value><button type="button" class="promotion-date-trigger" data-promotion-clock-trigger aria-haspopup="dialog"><span data-promotion-clock-label>Elige hora</span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg></button></label>`;
  }

  // Obtiene los productos relacionados con un agregado.
  function productAddonIdsForAddon(addonId) {
    return data.productAddons
      .filter((x) => x.addon_id === addonId)
      .map((x) => x.product_id);
  }

  // Elimina un agregado en una sola operación sin romper las instantáneas pagadas.
  async function deleteAddon(addon) {
    if (!catalogFeatureEnabled("catalog_addons_enabled")) return;
    if (!(await confirmInApp("Eliminar agregado", `¿Eliminar ${addon.name} del catálogo?`, "Eliminar agregado"))) return;
    const result = await supabase.rpc("delete_catalog_addon", { p_addon_id: addon.id });
    if (result.error) {
      toast(explainOrderOperationError(result.error));
      return;
    }
    await loadCatalog();
    toast("Agregado eliminado.");
  }

  // Conecta un campo de búsqueda con el estado correspondiente.
  function bindSearch(inputId, property) {
    document.getElementById(inputId)?.addEventListener("input", (event) => {
      data[property] = event.target.value;
      const value = event.target.value,
        start = event.target.selectionStart;
      render();
      const next = document.getElementById(inputId);
      if (next) {
        next.focus();
        next.setSelectionRange(start, start);
      }
    });
  }

  // Conecta los eventos de la página activa.
  function bind() {
    if (state.page === "orders") bindOrders();
    if (state.page === "catalog") bindCatalog();
  }

  // Conecta las interacciones de la vista de pedidos.
  function bindOrders() {
    bindSearch("menu-search", "query");
    document.querySelectorAll("[data-product-card]").forEach((card) => {
      card.onclick = async (event) => {
        if (event.target.closest("[data-menu-add],[data-menu-edit]")) return;
        const product = byId(data.products, card.dataset.productCard);
        if (!product) return;
        if (!product.is_active || (product.product_kind === "standard" && !variantsAtLocation(product).some((variant) => variant.is_active))) {
          await addProductToOrder(product);
          return;
        }
        if (
          !activeOrder() &&
          window.matchMedia("(hover: none)").matches &&
          !data.selectedMenuProduct
        ) {
          if (!(await prepareAdminOrderLocation())) return;
          data.selectedMenuProduct = product.id;
          render();
          return;
        }
        await addProductToOrder(product);
      };
      card.onkeydown = (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          card.click();
        }
      };
    });
    document.querySelectorAll("[data-menu-add]").forEach(
      (b) =>
        (b.onclick = async (e) => {
          e.stopPropagation();
          const p = byId(data.products, b.dataset.menuAdd);
          if (p) await addProductToOrder(p);
        }),
    );
    document.querySelectorAll("[data-menu-stock]").forEach((button) => {
      button.onclick = async (event) => {
        event.stopPropagation();
        const product = byId(data.products, button.dataset.menuStock);
        if (!product) return;
        const { error } = await supabase.rpc("set_catalog_stock_availability", {
          p_entity: "product",
          p_entity_id: product.id,
          p_is_available: !product.is_active,
        });
        if (error) {
          toast(error.message || "No se pudo actualizar la disponibilidad.");
          return;
        }
        await loadCatalog();
        toast(product.is_active ? "Producto marcado fuera de stock." : "Producto disponible.");
      };
    });
    document.querySelectorAll("[data-menu-edit]").forEach(
      (b) =>
        (b.onclick = (e) => {
          e.stopPropagation();
          const p = byId(data.products, b.dataset.menuEdit);
          if (p && !activeOrder()) openProductEditor(p);
        }),
    );
    document
      .querySelector("[data-add-category]")
      ?.addEventListener("click", chooseCategory);
    document
      .querySelector("[data-add-tag]")
      ?.addEventListener("click", chooseTag);
    document
      .querySelector("[data-remove-group]")
      ?.addEventListener("click", () => {
        data.groupId = "";
        data.categoryAfterGroupId = "";
        render();
      });
    document
      .querySelector("[data-remove-category]")
      ?.addEventListener("click", () => {
        data.categoryId = "";
        render();
      });
    document
      .querySelector("[data-remove-after-category]")
      ?.addEventListener("click", () => {
        data.categoryAfterGroupId = "";
        render();
      });
    document.querySelectorAll("[data-remove-tag]").forEach(
      (b) =>
        (b.onclick = () => {
          data.tagIds = data.tagIds.filter((x) => x !== b.dataset.removeTag);
          render();
        }),
    );
    document.getElementById("new-order")?.addEventListener("click", async () => {
      if (!(await prepareAdminOrderLocation({ creatingDraft: true }))) return;
      data.activeDraft = { location_id: currentLocationId(), items: [], note: "", showNotes: false };
      data.activeOpen = null;
      data.promotionCouponCode = "";
      data.pendingArbitraryAuthorizationAt = 0;
      data.eligiblePromotions = [];
      render();
    });
    document
      .getElementById("publish-order")
      ?.addEventListener("click", publishDraft);
    document
      .getElementById("cancel-draft")
      ?.addEventListener("click", cancelDraft);
    document
      .getElementById("cancel-open-order")
      ?.addEventListener("click", cancelOpenOrder);
    document.getElementById("pay-order")?.addEventListener("click", payDialog);
    document
      .querySelectorAll("[data-line]")
      .forEach(
        (b) =>
          (b.onclick = () =>
            void alterLine(Number(b.dataset.index), b.dataset.line)),
      );
    document.querySelectorAll("[data-remove-promotion-claim]").forEach((button) => {
      button.onclick = async () => {
        if (!(await prepareAdminOrderLocation())) return;
        const order = activeOrder();
        const claimId = button.dataset.removePromotionClaim;
        if (!order || !claimId) return;
        const before = order.items.length;
        order.items = order.items.filter((item) => item.promotion_claim_id !== claimId);
        if (order.items.length === before) return;
        if (isOpenOrder() && !(await persistIfOpen())) return;
        await refreshEligiblePromotions(false);
        render();
        toast("Se quitó la promoción del pedido.");
      };
    });
    document.querySelectorAll("[data-expand-line]").forEach(
      (b) =>
        (b.onclick = () => {
          const item = activeOrder()?.items[Number(b.dataset.expandLine)];
          if (item) item.expanded = !item.expanded;
          render();
        }),
    );
    document.querySelectorAll("[data-toggle-line]").forEach((row) => {
      const toggle = (event) => {
        if (event.target.closest("button")) return;
        const item = activeOrder()?.items[Number(row.dataset.toggleLine)];
        if (item) {
          item.expanded = !item.expanded;
          render();
        }
      };
      row.onclick = toggle;
      row.onkeydown = (event) => {
        if (
          event.target === row &&
          (event.key === "Enter" || event.key === " ")
        ) {
          event.preventDefault();
          toggle(event);
        }
      };
    });
    document.querySelectorAll("[data-edit-line]").forEach(
      (b) =>
        (b.onclick = () => {
          const index = Number(b.dataset.editLine),
            item = activeOrder()?.items[index],
            product = item && byId(data.products, item.product_id);
          if (!item || !product) return;
          if (item.manual_amount != null) specialDialog(product, index);
          else
            productOptionsDialog(
              product,
              variantsAtLocation(product),
              addonsFor(product.id),
              index,
            );
        }),
    );
    document.querySelectorAll("[data-open]").forEach((b) => {
      b.onclick = () => openOrder(b.dataset.open);
      b.onkeydown = (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openOrder(b.dataset.open);
        }
      };
    });
    document
      .getElementById("order-note-button")
      ?.addEventListener("click", notesDialog);
    document.getElementById("order-promotions-button")?.addEventListener("click", activePromotionsDialog);
    document
      .getElementById("order-location")
      ?.addEventListener("change", (e) => {
        if (data.activeOpen) {
          toast("No se puede cambiar la sede de un pedido publicado.");
          return;
        }
        const requestedLocationId = e.target.value;
        void refreshRunningShiftLocations(true).then((running) => {
          if (isAdmin() && !running.includes(requestedLocationId)) {
            toast("Solo puedes usar sedes que tengan un turno corriendo.");
            render();
            return;
          }
          data.orderLocationId = requestedLocationId;
          data.orderLocationExplicit = true;
          if (data.activeDraft) data.activeDraft.location_id = requestedLocationId;
          render();
        }).catch(() => {
          toast("No se pudieron comprobar los turnos activos. Inténtalo otra vez.");
          render();
        });
      });
    document
      .getElementById("open-site-filter")
      ?.addEventListener("change", async (e) => {
        data.openFilterLocationId = e.target.value;
        await refreshOpenOrders();
      });
  }

  // Conecta las interacciones de la vista de catálogo.
  function bindCatalog() {
    bindSearch("product-admin-search", "productQuery");
    bindSearch("category-admin-search", "categoryQuery");
    bindSearch("tag-admin-search", "tagQuery");
    bindSearch("addon-admin-search", "addonQuery");
    document.querySelectorAll("[data-catalog-tab]").forEach(
      (b) =>
        (b.onclick = () => {
          data.catalogTab = b.dataset.catalogTab;
          render();
        }),
    );
    document
      .querySelector("[data-new-product]")
      ?.addEventListener("click", () => openProductEditor());
    document.querySelectorAll("[data-promotion-subtab]").forEach((button) => button.addEventListener("click", () => {
      data.promotionSubtab = button.dataset.promotionSubtab;
      render();
    }));
    document.querySelector("[data-new-promotion]")?.addEventListener("click", openPromotionEditor);
    document.querySelectorAll("[data-view-promotion-detail]").forEach((button) => button.addEventListener("click", () => {
      const promotion = byId(data.promotionDefinitions, button.dataset.viewPromotionDetail);
      if (promotion) openPromotionDetail(promotion);
    }));
    document.querySelectorAll("[data-edit-promotion-definition]").forEach((button) => button.addEventListener("click", () => {
      const promotion = byId(data.promotionDefinitions, button.dataset.editPromotionDefinition);
      if (promotion && !promotionInvalidReason(promotion)) openPromotionEditor(promotion);
    }));
    document.querySelector("[data-new-promotion-code]")?.addEventListener("click", openPromotionCodeEditor);
    document.querySelectorAll("[data-promotion-limit]").forEach((button) => button.addEventListener("click", async () => {
      const limit = Number(button.dataset.promotionLimit);
      if (limit === Number(data.promotionLimit)) return;
      button.disabled = true;
      const { error } = await supabase.rpc("set_catalog_promotions_per_order", { p_limit: limit });
      if (error) { button.disabled = false; toast(explainOrderOperationError(error)); return; }
      data.promotionLimit = limit; render(); toast(limit === 6 ? "Promociones ilimitadas por pedido." : `Máximo de ${limit} promociones por pedido.`);
    }));
    document.querySelectorAll("[data-delete-promotion-definition]").forEach((button) => {
      button.onclick = async () => {
        const promotion = byId(data.promotionDefinitions, button.dataset.deletePromotionDefinition);
        if (!promotion || !(await confirmInApp("Eliminar promoción", `¿Eliminar ${promotion.name}? Los pedidos pagados conservarán el nombre y las reglas aplicadas.`, "Eliminar promoción"))) return;
        button.disabled = true;
        const { error } = await supabase.rpc("delete_catalog_promotion_definition", { p_promotion_id: promotion.id });
        if (error) {
          button.disabled = false;
          toast(explainOrderOperationError(error));
          return;
        }
        await loadCatalog();
        toast("Promoción eliminada.");
      };
    });
    document.querySelectorAll("[data-toggle-promotion-code]").forEach((button) => button.addEventListener("click", async () => {
      const active = button.dataset.active === "true";
      button.disabled = true;
      const { error } = await supabase.rpc("set_catalog_promotion_code_active", { p_code_id: button.dataset.togglePromotionCode, p_active: !active });
      if (error) { button.disabled = false; toast(explainOrderOperationError(error)); return; }
      await loadCatalog(); toast(active ? "Código pausado. Las promociones que lo usan quedan invalidadas." : "Código activado.");
    }));
    document.querySelectorAll("[data-edit-product]").forEach(
      (b) =>
        (b.onclick = () => {
          const p = byId(data.products, b.dataset.editProduct);
          if (p?.product_kind === "standard") openProductEditor(p);
        }),
    );
    document.querySelectorAll("[data-classify-product]").forEach((button) => {
      button.onclick = () => openProductClassificationEditor(byId(data.products, button.dataset.classifyProduct));
    });
    document.querySelectorAll("[data-toggle-variant]").forEach((button) => {
      button.onclick = async () => {
        const variant = byId(data.variants, button.dataset.toggleVariant);
        if (!variant) return;
        const { error } = await supabase.rpc("set_catalog_stock_availability", {
          p_entity: "variant",
          p_entity_id: variant.id,
          p_is_available: !variant.is_active,
        });
        if (error) toast(error.message || "No se pudo cambiar la disponibilidad.");
        else {
          await loadCatalog();
          toast(variant.is_active ? "Variante marcada fuera de stock." : "Variante disponible.");
        }
      };
    });
    document.querySelectorAll("[data-toggle-product]").forEach(
      (b) =>
        (b.onclick = async () => {
          const p = byId(data.products, b.dataset.toggleProduct);
          if (!p) return;
          if (
            !(await confirmInApp(
              p.is_active ? "Marcar fuera de stock" : "Marcar disponible",
              `${p.name} ${p.is_active ? "seguirá visible, pero no se podrá agregar a pedidos" : "volverá a poder agregarse a pedidos"}.`,
              p.is_active ? "Fuera de stock" : "Disponible",
            ))
          )
            return;
          const { error } = await supabase.rpc("set_catalog_stock_availability", {
            p_entity: "product",
            p_entity_id: p.id,
            p_is_available: !p.is_active,
          });
          if (error)
            toast(
              error.message || "No se pudo cambiar el estado del producto.",
            );
          else {
            await loadCatalog();
            toast(p.is_active ? "Producto marcado fuera de stock." : "Producto disponible.");
          }
        }),
    );
    document.querySelectorAll("[data-delete-product]").forEach(
      (b) =>
        (b.onclick = async () => {
          const p = byId(data.products, b.dataset.deleteProduct);
          if (
            !p ||
            !(await confirmInApp(
              "Eliminar producto",
              `¿Eliminar ${p.name} del catálogo? Si ya está en pedidos históricos, la base de datos impedirá borrarlo; puedes marcarlo fuera de stock.`,
              "Eliminar producto",
            ))
          )
            return;
          const { error } = await supabase
            .from("products")
            .delete()
            .eq("id", p.id);
          if (error) {
            toast(error.message || "No se pudo eliminar el producto.");
            return;
          }
          await loadCatalog();
          toast("Producto eliminado.");
        }),
    );
    document.querySelectorAll("[data-toggle-addon]").forEach((b) => {
      b.onclick = async () => {
        const addon = byId(data.addons, b.dataset.toggleAddon);
        if (!addon) return;
        const { error } = await supabase.rpc("set_catalog_stock_availability", {
          p_entity: "addon",
          p_entity_id: addon.id,
          p_is_available: !addon.is_active,
        });
        if (error) toast(error.message || "No se pudo cambiar la disponibilidad.");
        else { await loadCatalog(); toast(addon.is_active ? "Agregado marcado fuera de stock." : "Agregado disponible."); }
      };
    });
    document
      .querySelector("[data-new-category]")
      ?.addEventListener("click", () => openCategoryEditor());
    document
      .querySelectorAll("[data-edit-category]")
      .forEach(
        (b) =>
          (b.onclick = () =>
            openCategoryEditor(byId(data.categories, b.dataset.editCategory))),
      );
    document.querySelectorAll("[data-delete-category]").forEach(
      (b) =>
        (b.onclick = async () => {
          const c = byId(data.categories, b.dataset.deleteCategory);
          if (
            !c ||
            !(await confirmInApp(
              "Eliminar categoría",
              `¿Eliminar ${c.name}?`,
              "Eliminar categoría",
            ))
          )
            return;
          const { error } = await supabase
            .from("categories")
            .delete()
            .eq("id", c.id);
          if (error)
            toast(error.message || "No se pudo eliminar la categoría.");
          else {
            await loadCatalog();
            toast("Categoría eliminada.");
          }
        }),
    );
    document
      .querySelector("[data-new-tag]")
      ?.addEventListener("click", () => openTagEditor());
    document
      .querySelectorAll("[data-edit-tag]")
      .forEach(
        (b) =>
          (b.onclick = () => openTagEditor(byId(data.tags, b.dataset.editTag))),
      );
    document.querySelectorAll("[data-delete-tag]").forEach(
      (b) =>
        (b.onclick = async () => {
          const tag = byId(data.tags, b.dataset.deleteTag);
          if (
            !tag ||
            !(await confirmInApp(
              "Eliminar etiqueta",
              `¿Eliminar ${tag.name}?`,
              "Eliminar etiqueta",
            ))
          )
            return;
          const { error } = await supabase
            .from("tags")
            .delete()
            .eq("id", tag.id);
          if (error) toast(error.message || "No se pudo eliminar la etiqueta.");
          else {
            await loadCatalog();
            toast("Etiqueta eliminada.");
          }
        }),
    );
    document
      .querySelector("[data-new-addon-global]")
      ?.addEventListener("click", () => openAddonManager());
    document.querySelectorAll("[data-edit-addon]").forEach(
      (b) =>
        (b.onclick = () => {
          const addon = byId(data.addons, b.dataset.editAddon);
          if (addon) openAddonManager(addon);
        }),
    );
    document.querySelectorAll("[data-delete-addon]").forEach(
      (b) =>
        (b.onclick = () => {
          const addon = byId(data.addons, b.dataset.deleteAddon);
          if (addon) deleteAddon(addon);
        }),
    );
  }

  // Libera los recursos y detiene las tareas periódicas del módulo.
  function cleanup() {
    stopPolling();
  }

  async function payDeliveryOrder(id, taskId, onPaid) {
    const { data: order, error } = await supabase.from("open_orders")
      .select("id,location_id,items,note,revision,status").eq("id", id).eq("restaurant_id", state.restaurantId).maybeSingle();
    if (error || !order || order.status !== "open") { toast("El pedido ya no está abierto. Actualiza la vista de Delivery."); return; }
    if (!taskId) { toast("No se encontró la tarea de Delivery asociada. Actualiza la vista."); return; }
    await payDialog({ deliveryOrder: order, deliveryTaskId: taskId, onDeliveryPaid: onPaid });
  }

  return {
    renderOrders,
    payDeliveryOrder,
    renderCatalog,
    bind,
    enter,
    load: loadCatalog,
    reloadCatalog: loadCatalog,
    cleanup,
    hasActiveOrder: () => Boolean(data.activeDraft || data.activeOpen),
    refreshOpenOrders: () => refreshOpenOrders(false),
    refreshRunningShiftLocations: () => refreshRunningShiftLocations(true),
    currentLocationId,
    getLocations: () => data.locations,
    printTicket,
  };
}
