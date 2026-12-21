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
    paymentMethods: [],
    paymentMethodLocations: {},
    locations: [],
    orderLocationId: "",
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
  const isTenthSol = (value) => {
    const text = String(value ?? "").trim().replace(",", ".");
    if (!/^\d+(?:\.\d*)?$/.test(text)) return false;
    const decimals = text.split(".")[1] || "";
    return decimals.length <= 1 || /^0+$/.test(decimals.slice(1));
  };
  async function requireOpenCash() {
    if (typeof ensureCashOpen === "function") return ensureCashOpen();
    if (!state.cashSession?.is_open) throw new Error("Abre la caja antes de crear o pagar pedidos.");
    return state.cashSession;
  }
  function explainOrderOperationError(error) {
    const message = String(error?.message || error || "");
    if (message.includes("cash_session_closed")) return "Abre la caja antes de crear o pagar pedidos.";
    if (message.includes("cash_manual_method_unavailable_at_location")) return "Ese método de pago no está habilitado para esta sede. Actualiza la configuración e inténtalo otra vez.";
    if (message.includes("salon_tables_required")) return "Configura al menos una mesa en Salón antes de tomar pedidos.";
    if (message.includes("catalog_promotion_not_current")) return "La promoción venció o fue pausada. Actualiza el pedido y elige otra variante.";
    if (message.includes("catalog_promotions_disabled")) return "Las promociones están desactivadas en la configuración del restaurante.";
    if (message.includes("catalog_addons_disabled")) return "Los agregados están desactivados en la configuración del restaurante.";
    if (message.includes("catalog_addons_in_use_by_open_order")) return "No se pueden desactivar los agregados mientras un pedido abierto los esté usando. Paga o cancela ese pedido y vuelve a intentarlo.";
    if (message.includes("catalog_promotions_in_use_by_open_order")) return "No se pueden desactivar las promociones mientras un pedido abierto use una. Paga o cancela ese pedido y vuelve a intentarlo.";
    if (message.includes("catalog_addon_in_use_by_open_order")) return "No se puede eliminar este agregado porque un pedido abierto lo está usando. Paga o cancela ese pedido y vuelve a intentarlo.";
    if (message.includes("catalog_promotion_in_use_by_open_order")) return "No se puede pausar ni eliminar esta promoción porque un pedido abierto la está usando. Paga o cancela ese pedido y vuelve a intentarlo.";
    if (message.includes("open_order_addon_unavailable_for_product")) return "Uno de los agregados del pedido ya no está asignado a ese producto. Actualiza el pedido.";
    if (message.includes("catalog_promotion_is_base_for_another_promotion")) return "No se puede eliminar esta promoción porque otra promoción usa su variante como precio base.";
    if (message.includes("catalog_promotion_variant_unavailable")) return "La variante elegida ya no está disponible para crear una promoción.";
    if (message.includes("catalog_promotion_variant_has_no_locations")) return "La variante seleccionada no tiene sedes disponibles.";
    if (message.includes("catalog_promotion_dates_invalid")) return "La fecha de fin debe ser posterior al inicio.";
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
      .filter((v) => {
        const promo = data.promotions.find((x) => x.promotional_variant_id === v.id);
        if (!promo) return true;
        const now = Date.now();
        return catalogFeatureEnabled("catalog_promotions_enabled") && promo.enabled
          && (!promo.starts_at || Date.parse(promo.starts_at) <= now)
          && (!promo.ends_at || Date.parse(promo.ends_at) > now);
      })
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
  const activePromotionsForOrder = () => {
    if (!catalogFeatureEnabled("catalog_promotions_enabled")) return [];
    const now = Date.now();
    return data.promotions.filter((promo) => {
      const variant = byId(data.variants, promo.promotional_variant_id);
      const product = variant && byId(data.products, variant.product_id);
      return promo.enabled
        && (!promo.starts_at || Date.parse(promo.starts_at) <= now)
        && (!promo.ends_at || Date.parse(promo.ends_at) > now)
        && variant?.is_active && product?.is_active && product.product_kind === "standard"
        && data.variantLocations.some((row) => row.variant_id === variant.id
          && row.location_id === currentLocationId() && row.is_available);
    });
  };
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
  async function loadCatalog() {
    if (!supabase) return;
    data.loading = true;
    data.error = "";
    render();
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
      supabase
        .from("restaurant_payment_methods")
        .select("method_key,enabled,manual_enabled")
        .eq("restaurant_id", state.restaurantId),
    ]);
    const failed = results.find((x) => x.error);
    data.loading = false;
    if (failed) {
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
      data.paymentMethods,
    ] = results.map((x) => x.data || []);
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
    render();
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
  }

  // Detiene la actualización periódica de los pedidos abiertos.
  function stopPolling() {
    if (data.pollTimer) clearInterval(data.pollTimer);
    data.pollTimer = null;
  }

  // Prepara el flujo de pedidos o catálogo al entrar en una página.
  function enter(page = state.page) {
    if (page === "orders" || page === "catalog") {
      if (!data.loaded) loadCatalog();
      else refreshOpenOrders(false);
      startPolling();
    } else stopPolling();
  }

  // Obtiene el nombre visible de una línea del pedido.
  function lineName(item) {
    const product = byId(data.products, item.product_id);
    if (item.line_kind === "income" || item.product_kind === "income")
      return item.concept || product?.name || "Ingreso";
    if (item.line_kind === "expense" || item.product_kind === "expense")
      return item.concept || product?.name || "Egreso";
    const promotion = data.promotions.find((x) => x.promotional_variant_id === item.variant_id);
    if (promotion) return `${product?.name || item.product_name || "Producto"} · ${promotion.name}`;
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
    return (items || []).reduce((sum, x) => sum + Number(x.quantity || 1), 0);
  }
  // Calcula el total de una lista de artículos.
  function orderTotal(items) {
    return (items || []).reduce(
      (sum, item) =>
        sum +
        (item.product_kind === "expense" || item.line_kind === "expense"
          ? -1
          : 1) *
          lineAmount(item),
      0,
    );
  }
  // Genera una descripción resumida de los artículos solicitados.
  function orderedLabel(items) {
    return (items || [])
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
  function locationSelect(id, value, allOption = false) {
    return `<select class="select" id="${id}">${allOption ? '<option value="">Todas las sedes</option>' : ""}${data.locations.map((l) => `<option value="${esc(l.id)}" ${l.id === value ? "selected" : ""}>${esc(l.name)}</option>`).join("")}</select>`;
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
    const isSpecial =
      item.product_kind === "income" ||
      item.product_kind === "expense" ||
      item.line_kind === "income" ||
      item.line_kind === "expense";
    const sign =
      item.product_kind === "expense" || item.line_kind === "expense" ? -1 : 1;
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
      : `<div class="caption">${money(variant?.price || item.unit_price || 0)} c/u</div>${expanded ? `<div class="line-detail">${variant ? `<span>Variante: ${esc(variant.name)}</span>` : ""}${addons.map((a) => `<span>${esc(a.name)}${a.quantity > 1 ? ` × ${a.quantity}` : ""} · ${money(a.price * a.quantity)}</span>`).join("")}</div>` : ""}`;
    const expand = hasOptions
      ? `<button type="button" class="line-expand" data-expand-line="${index}" aria-expanded="${expanded}">${expanded ? "Ocultar detalle" : "Ver variante y agregados"}</button>`
      : "";
    const controls = isSpecial
      ? ""
      : `<div class="controls"><button type="button" data-line="dec" data-index="${index}" aria-label="Restar uno">−</button><span>${Number(item.quantity || 1)}</span><button type="button" data-line="inc" data-index="${index}" aria-label="Sumar uno">＋</button></div>`;
    const edit =
      isSpecial || hasOptions
        ? `<button type="button" class="line-icon" data-edit-line="${index}" aria-label="Editar ${esc(lineName(item))}" title="Editar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z"/></svg></button>`
        : "";
    const remove = `<button type="button" class="line-icon delete-line" data-line="remove" data-index="${index}" aria-label="Eliminar ${esc(lineName(item))}" title="Eliminar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m19 6-1 14H6L5 6"/><path d="M10 11v5M14 11v5"/></svg></button>`;
    return `<div class="line ${expanded ? "expanded" : ""}"><div class="line-main"><div class="line-info" ${hasOptions ? `data-toggle-line="${index}" tabindex="0" role="button" aria-expanded="${expanded}"` : ""}><div class="lname">${esc(lineName(item))}${isSpecial ? (sign < 0 ? " · egreso" : " · ingreso") : ""}</div>${details}${expand}${controls}</div><div class="line-values"><div class="ltotal">${money(isSpecial ? Math.abs(amount) : amount)}</div><span class="line-actions">${edit}${remove}</span></div></div></div>`;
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
      ? locationSelect("order-location", currentLocationId())
      : `<span class="select site-static">${esc(currentLocationName())}</span>`;
    const orderHeader = active
      ? `<div class="order-head"><div class="order-title">${isOpenOrder() ? `Pedido compartido · ${esc(data.activeOpen.operator_name || "Equipo")}` : "Pedido nuevo"}${state.orderTableLabel ? ` · ${esc(state.orderTableLabel)}` : ""}</div><div class="tools">${adminSite}${isOpenOrder() ? '<button type="button" class="icon note-icon order-action-icon" data-order-print-placeholder disabled title="La impresión desde el pedido está pendiente de definir" aria-label="Impresión del pedido pendiente"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 8V3h10v5"/><path d="M6 17H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M7 14h10v7H7z"/><path d="M18 11h.01"/></svg></button>' : ""}${activePromotionsForOrder().length ? '<button type="button" class="icon note-icon order-action-icon" id="order-promotions-button" title="Ver promociones activas" aria-label="Ver promociones activas"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m19 5-14 14"/><circle cx="7" cy="7" r="2.5"/><circle cx="17" cy="17" r="2.5"/></svg></button>' : ""}<button type="button" class="icon note-icon ${active.note ? "has-note" : ""}" id="order-note-button" title="Administrar notas" aria-label="Administrar notas"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.75h7l4 4v12.5H7a2 2 0 0 1-2-2v-12.5a2 2 0 0 1-2-2Z"/><path d="M14 4v4h4M8.5 12h7M8.5 15.5h7"/></svg>${active.note ? '<i aria-hidden="true"></i>' : ""}</button></div></div>`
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
  function addProductToOrder(product) {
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
    addConfiguredLine(product, variants[0], [], current);
  }

  // Agrega al pedido una línea con sus opciones configuradas.
  function addConfiguredLine(
    product,
    variant,
    selectedAddons,
    current = activeOrder(),
  ) {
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
    const same = current.items.find(
      (x) =>
        x.product_id === newLine.product_id &&
        x.variant_id === newLine.variant_id &&
        JSON.stringify(x.addons || []) === JSON.stringify(newLine.addons),
    );
    if (same) same.quantity = Number(same.quantity || 1) + 1;
    else current.items.push(newLine);
    data.selectedMenuProduct = "";
    render();
    persistIfOpen();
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
      d.querySelector("form").onsubmit = (event) => {
        event.preventDefault();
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
          addConfiguredLine(product, variant, selectedAddons);
        else {
          const unavailableAddon = catalogFeatureEnabled("catalog_addons_enabled")
            ? selectedAddons.find((x) => !x.is_active)
            : null;
          if (unavailableAddon) {
            showOutOfStockNotice("agregado", unavailableAddon.name);
            return;
          }
          const item = activeOrder().items[editingIndex];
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
          persistIfOpen();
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
  function notesDialog() {
    const order = activeOrder();
    if (!order) return;
    const d = document.createElement("dialog");
    d.className = "password-dialog notes-dialog";
    d.innerHTML = `<form method="dialog"><div class="notes-dialog-title"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.75h7l4 4v12.5H7a2 2 0 0 1-2-2v-12.5a2 2 0 0 1 2-2Z"/><path d="M14 4v4h4M8.5 12h7M8.5 15.5h7"/></svg><div><div class="panel-title">Notas del pedido</div><div class="meta">Visible para el equipo que comparte este pedido</div></div></div><label class="dialog-label" for="order-note-input">Nota<textarea id="order-note-input" name="note" maxlength="1000" placeholder="Escribe aquí las indicaciones…">${esc(order.note || "")}</textarea></label><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel-notes>Cancelar</button><button type="submit" class="btn primary" data-save-notes>Guardar nota</button></div></form>`;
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

  function activePromotionsDialog() {
    const promotions = activePromotionsForOrder();
    if (!promotions.length) return;
    const d = document.createElement("dialog");
    d.className = "password-dialog picker-dialog active-promotions-dialog";
    d.innerHTML = `<div class="panel-title">Promociones activas</div><p class="meta">${esc(currentLocationName())}</p><div class="picker-list">${promotions.map((promo) => {
      const variant = byId(data.variants, promo.promotional_variant_id);
      const base = byId(data.variants, promo.base_variant_id);
      const product = variant && byId(data.products, variant.product_id);
      return `<div class="picker-option promotion-summary"><strong>${esc(promo.name)}</strong><span>${esc(product?.name || "Producto")}${base ? ` · ${esc(base.name)}` : ""}</span><span class="promotion-summary-price">${money(base?.price || 0)} → ${money(variant?.price || 0)}</span></div>`;
    }).join("")}</div><p class="meta promotion-logic-note">Las condiciones por cantidad y los descuentos sobre el total siguen pendientes de definir. Por ahora, agrega la variante promocional desde las opciones del producto.</p><div class="dialog-actions"><button type="button" class="btn secondary" data-close-promotions>Cerrar</button></div>`;
    d.querySelector("[data-close-promotions]").onclick = () => d.close();
    document.body.appendChild(d);
    d.showModal();
    d.addEventListener("close", () => d.remove());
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
        persistIfOpen();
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
  async function payDialog() {
    const order = activeOrder();
    if (!order?.items?.length) { toast("Agrega al menos un producto o movimiento."); return; }
    try { await requireOpenCash(); }
    catch (error) { toast(explainOrderOperationError(error)); return; }
    try { await refreshPaymentMethods(); }
    catch (error) { toast(error.message || "No se pudieron cargar los métodos manuales."); return; }

    const locationId = order.location_id || currentLocationId();
    const methods = availableManualPaymentMethods(locationId).filter((item) => ["cash", "yape", "plin"].includes(item.key));
    const defaultMethod = methods.find((item) => item.key === "cash") || methods[0];
    if (!defaultMethod) { toast("Activa al menos un método manual para registrar el pago."); return; }
    let available = [];
    try {
      const { data: rows, error } = await supabase.rpc("list_unattached_cash_incomes", { p_location_id: locationId });
      if (error) throw error;
      available = Array.isArray(rows) ? rows : [];
    } catch (error) {
      toast(explainOrderOperationError(error) || "No se pudieron consultar los ingresos libres de Caja.");
      return;
    }

    const isSpecial = (item) => ["income", "expense"].includes(item.product_kind || item.line_kind);
    const specialItems = order.items.filter(isSpecial);
    const specialNet = specialItems.reduce((sum, item) => sum + lineAmount(item), 0);
    const productTotal = orderTotal(order.items) - specialNet;
    const transactionTime = (value) => new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", dateStyle: "short", timeStyle: "short" }).format(new Date(value));
    const selected = new Set();
    let allocations = productTotal > 0 ? [{ method: defaultMethod.key, amount: productTotal }] : [];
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
      const current = activeOrder();
      if (!current) { d.close(); return; }
      const currentSpecials = current.items.filter(isSpecial);
      const currentNetSpecials = currentSpecials.reduce((sum, item) => sum + lineAmount(item), 0);
      const currentProductTotal = orderTotal(current.items) - currentNetSpecials;
      const pickedTotal = selectedTotal();
      const remaining = currentProductTotal - pickedTotal;
      const positiveAllocations = allocations.filter((row) => Number(row.amount) > 0);
      const refsCount = selected.size + positiveAllocations.length + currentSpecials.length;
      const settled = Math.round((pickedTotal + manualTotal() - currentProductTotal) * 100) === 0;
      const valid = settled && remaining >= -0.001 && refsCount <= 10 && (currentProductTotal <= 0 || refsCount > 0);
      d.innerHTML = `<form method="dialog"><div class="cash-payment-head"><div><div class="panel-title">Registrar pago</div><p class="meta">Selecciona movimientos disponibles para esta sede y completa el saldo con métodos manuales.</p></div><button type="button" class="dialog-close" data-cancel-payment aria-label="Cerrar">×</button></div>
        <div class="cash-payment-summary"><span>Total del pedido</span><strong>${formatted(orderTotal(current.items))}</strong><span>Ingreso o egreso incluido en el pedido</span><strong>${formatted(currentNetSpecials)}</strong></div>
        ${available.length ? `<section class="cash-available-list"><div class="cash-payment-section-title"><strong>Ingresos disponibles</strong><span>${selected.size}/${maxRefs} seleccionados</span></div><div class="cash-payment-scroll">${available.map((tx) => `<label class="cash-available-row"><input type="checkbox" data-cash-income="${esc(tx.id)}" ${selected.has(tx.id) ? "checked" : ""} ${!selected.has(tx.id) && selected.size >= maxRefs ? "disabled" : ""}><span class="cash-available-main"><strong>${esc(tx.payment_method_label || tx.payment_method_key)} · ${formatted(tx.amount)}</strong><small>${esc(transactionTime(tx.occurred_at))}${tx.operator_name_snapshot ? ` · ${esc(tx.operator_name_snapshot)}` : ""}${tx.note ? ` · ${esc(tx.note)}` : ""}${tx.provider_transaction_id ? ` · ID Culqi: ${esc(tx.provider_transaction_id)}` : ""}</small></span><span class="meta">${esc(tx.payment_mode === "automatic" ? "Automático" : "Manual")}</span></label>`).join("")}</div></section>` : `<section class="cash-available-list"><div class="cash-payment-section-title"><strong>Ingresos disponibles</strong></div><p class="meta cash-no-incomes">No hay ingresos libres en este turno. Puedes registrar el pago con métodos manuales.</p></section>`}
        ${remaining > 0.004 ? `<section class="cash-balance-section"><div class="cash-payment-section-title"><strong>Completar saldo</strong><span>${formatted(remaining)}</span></div><div class="cash-manual-allocations">${allocations.map((row, index) => `<div class="cash-manual-allocation"><select data-allocation-method="${index}" aria-label="Método manual">${methods.map((method) => `<option value="${esc(method.key)}" ${row.method === method.key ? "selected" : ""}>${esc(method.label)}</option>`).join("")}</select><label><span class="sr-only">Importe</span><input type="number" min="0" step="0.01" inputmode="decimal" data-allocation-amount="${index}" value="${Number(row.amount) > 0 ? Number(row.amount).toFixed(2) : ""}" placeholder="0.00"></label>${allocations.length > 1 ? `<button type="button" class="btn secondary cash-remove-allocation" data-remove-allocation="${index}" aria-label="Quitar método">×</button>` : ""}</div>`).join("")}</div><button type="button" class="btn secondary cash-add-allocation" data-add-allocation ${refsCount >= 10 ? "disabled" : ""}>＋ Agregar método</button></section>` : ""}
        ${currentSpecials.length ? `<section class="cash-special-note"><strong>Transacciones del pedido</strong><span>Las líneas Ingreso/Egreso se guardarán como transacciones separadas y también cuentan en el límite de diez.</span></section>` : ""}
        <div class="cash-payment-foot"><span>Transacciones anexadas <strong>${refsCount}/10</strong></span><span>Por completar <strong>${formatted(remaining)}</strong></span></div><p class="password-error payment-error" data-payment-error role="alert">${remaining < -0.004 ? "Los ingresos seleccionados superan el importe que debe cubrirse." : !settled ? "Distribuye el saldo completo entre los métodos manuales." : refsCount > 10 ? "Un pedido puede anexar como máximo diez transacciones." : ""}</p>
        <div class="dialog-actions"><button type="button" class="btn secondary" data-cancel-payment>Cancelar</button><button type="submit" class="btn primary" data-confirm-payment ${valid ? "" : "disabled"}>Registrar pago</button></div></form>`;
      d.querySelectorAll("[data-cancel-payment]").forEach((button) => button.addEventListener("click", () => d.close()));
      d.querySelectorAll("[data-cash-income]").forEach((input) => input.addEventListener("change", () => {
        if (input.checked) selected.add(input.dataset.cashIncome); else selected.delete(input.dataset.cashIncome);
        if (allocations.length === 1) allocations[0].amount = Math.max(0, currentProductTotal - selectedTotal());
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
        const matches = Math.round((total - currentProductTotal) * 100) === 0;
        if (payButton) payButton.disabled = !matches || totalRefs > 10 || (currentProductTotal > 0 && totalRefs === 0);
        if (errorBox) errorBox.textContent = matches ? (totalRefs > 10 ? "Un pedido puede anexar como máximo diez transacciones." : "") : total > currentProductTotal ? "El pago supera el saldo del pedido." : "Distribuye el saldo completo entre los métodos manuales.";
        const due = d.querySelector(".cash-payment-foot span:last-child strong");
        if (due) due.textContent = formatted(currentProductTotal - selectedTotal());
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
          const orderNow = activeOrder();
          if (!orderNow?.items?.length) throw new Error("Agrega al menos un producto o movimiento.");
          const currentSpecialNet = orderNow.items.filter(isSpecial).reduce((sum, item) => sum + lineAmount(item), 0);
          const currentProductAmount = orderTotal(orderNow.items) - currentSpecialNet;
          const allocationsToSave = allocations.filter((row) => Number(row.amount) > 0).map((row) => ({ method_key: row.method, amount: Number(Number(row.amount).toFixed(2)) }));
          if (Math.round((selectedTotal() + allocationsToSave.reduce((sum, row) => sum + row.amount, 0) - currentProductAmount) * 100) !== 0) throw new Error("Distribuye exactamente el saldo del pedido.");
          const existingIds = [...selected];
          let result;
          let sourceOpenOrderId = isOpenOrder() ? data.activeOpen.id : null;
          if (!sourceOpenOrderId && state.orderTableId && workspaces?.has("salon")) {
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
          if (isOpenOrder()) {
            const currentOpen = data.activeOpen;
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
          const paidQueueOrder = { id: paidOrderId, kind: "paid", source_open_order_id: sourceOpenOrderId, location_id: orderNow.location_id || currentLocationId(), table_label: state.orderTableLabel, note: orderNow.note || "", items: toWorkspaceItems(orderNow.items) };
          let paidQueueWritten = false;
          if (paidOrderId && workspaces?.has("kitchen") && (state.restaurantSettings?.kitchen_entry_mode === "paid" || !sourceOpenOrderId)) paidQueueWritten = await workspaces.enqueueOrder("kitchen", paidQueueOrder);
          if (paidOrderId && !workspaces?.has("kitchen") && workspaces?.has("salon") && (state.restaurantSettings?.salon_entry_mode === "paid" || !sourceOpenOrderId)) paidQueueWritten = await workspaces.enqueueOrder("salon", paidQueueOrder);
          if (sourceOpenOrderId && workspaces?.has("salon") && (paidQueueWritten || await workspaces.hasOpenOrderQueue(sourceOpenOrderId) || !paidQueueOrder.items.length)) await workspaces.clearOpenOrderTable(sourceOpenOrderId);
          d.close(); data.activeDraft = null; data.activeOpen = null; state.orderTableId = null; state.orderTableLabel = "";
          await refreshOpenOrders(false); render();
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
    try {
      if (payload.order_id && ["paid_order_created", "payment_corrected", "manual_reprint"].includes(eventKey)) {
        const [{ data: order, error: orderError }, { data: items, error: itemsError }] = await Promise.all([
          supabase.from("orders").select("*").eq("id", payload.order_id).single(),
          supabase.from("order_items").select("*").eq("order_id", payload.order_id).order("created_at"),
        ]);
        if (orderError) throw orderError;
        if (itemsError) throw itemsError;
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
    return items.map((item) => ({
      product_id: item.product_id,
      variant_id: item.variant_id,
      quantity: Number(item.quantity || 1),
      addons: (item.addons || []).map((x) => ({
        addon_id: x.addon_id,
        quantity: Number(x.quantity || 1),
      })),
      manual_amount: item.manual_amount,
      payment_method: item.payment_method,
      concept: item.concept,
    }));
  }

  // Enriches kitchen/salon snapshots with names from the loaded catalog.
  function toWorkspaceItems(items = []) {
    return (items || []).flatMap((item) => {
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
    try { await requireOpenCash(); }
    catch (error) { toast(explainOrderOperationError(error)); return; }
    const { data: id, error } = await supabase.rpc("create_open_order", {
      p_location_id: data.activeDraft.location_id || currentLocationId(),
      p_note: data.activeDraft.note || null,
      p_items: toRpcItems(data.activeDraft.items),
    });
    if (error) {
      toast(explainOrderOperationError(error));
      return;
    }
    data.activeOpen = {
      id,
      location_id: data.activeDraft.location_id || currentLocationId(),
      note: data.activeDraft.note || "",
      items: toRpcItems(data.activeDraft.items),
      revision: 1,
      operator_name: state.user,
    };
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
    else if (workspaces?.has("salon") && !workspaces?.has("kitchen") && state.restaurantSettings?.salon_entry_mode === "open") await workspaces.enqueueOrder("salon", { id, kind: "open", location_id: data.activeOpen.location_id, table_label: state.orderTableLabel, note: data.activeOpen.note, items: toWorkspaceItems(data.activeOpen.items || []) });
    data.activeDraft = null;
    await refreshOpenOrders(false);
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
          break;
        }
        current.revision = Number(revision);
        if ((state.restaurantNeeds || []).includes("printing_systems"))
          await printTicket({ type: "open_order_updated", data: { order_id: current.id, revision: current.revision, location_id: current.location_id, table_label: state.orderTableLabel, note: current.note, items: toWorkspaceItems(current.items) } });
        if (workspaces?.has("kitchen") && state.restaurantSettings?.kitchen_entry_mode === "open") await workspaces.enqueueOrder("kitchen", { id: current.id, kind: "open", location_id: current.location_id, table_label: state.orderTableLabel, note: current.note, items: toWorkspaceItems(current.items) });
        else if (workspaces?.has("salon") && !workspaces?.has("kitchen") && state.restaurantSettings?.salon_entry_mode === "open") await workspaces.enqueueOrder("salon", { id: current.id, kind: "open", location_id: current.location_id, table_label: state.orderTableLabel, note: current.note, items: toWorkspaceItems(current.items) });
      } while (data.saveQueued);
    } finally {
      data.saveBusy = false;
    }
    render();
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
    try { await requireOpenCash(); }
    catch (error) { toast(explainOrderOperationError(error)); return; }
    const order = data.openOrders.find((x) => x.order_id === id);
    if (!order) return;
    data.activeOpen = {
      id: order.order_id,
      location_id: order.location_id,
      note: order.note || "",
      items: order.items || [],
      revision: order.revision,
      operator_name: order.operator_name,
    };
    await workspaces?.getOpenOrderTable(id);
    data.orderLocationId = order.location_id;
    data.openFilterLocationId = isAdmin()
      ? data.openFilterLocationId
      : order.location_id;
    render();
  }

  // Modifica la cantidad o elimina una línea del pedido.
  function alterLine(index, action) {
    const order = activeOrder();
    if (!order) return;
    const item = order.items[index];
    if (!item) return;
    if (action === "inc") item.quantity = Number(item.quantity || 1) + 1;
    if (action === "dec") {
      item.quantity = Number(item.quantity || 1) - 1;
      if (item.quantity < 1) order.items.splice(index, 1);
    }
    if (action === "remove") order.items.splice(index, 1);
    render();
    persistIfOpen();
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
      const now = Date.now();
      const promos = [...data.promotions].sort((a, b) => a.name.localeCompare(b.name, "es"));
      const promotionTabs = [["promotions", "Promociones"], ["codes", "Código de Promoción"], ["stacking", "Reglas de apilamiento"]];
      const promotionContent = data.promotionSubtab === "codes"
        ? `<section class="promotion-workspace-section"><p class="meta">Genera códigos para que los clientes accedan a promociones.</p>${isAdmin() ? '<button type="button" class="btn secondary" data-promotion-placeholder="code">Generar código de promoción</button>' : ""}</section>`
        : data.promotionSubtab === "stacking"
          ? `<section class="promotion-workspace-section"><p class="meta">Define cómo se combinan las promociones disponibles.</p>${isAdmin() ? '<button type="button" class="promotion-add-placeholder" data-promotion-placeholder="stacking">＋ Agregar regla de apilamiento</button>' : ""}</section>`
          : `<section class="promotion-workspace-section"><div class="catalog-list">${promos.map((promo) => { const base = byId(data.variants, promo.base_variant_id); const sale = byId(data.variants, promo.promotional_variant_id); const product = base && byId(data.products, base.product_id); const activeNow = promo.enabled && (!promo.starts_at || Date.parse(promo.starts_at) <= now) && (!promo.ends_at || Date.parse(promo.ends_at) > now); return `<div class="catalog-row"><div><strong>${esc(promo.name)}</strong><div class="meta">${esc(product?.name || "Producto")}${base ? ` · ${esc(base.name)}` : ""} · ${money(base?.price || 0)} → <strong>${money(sale?.price || 0)}</strong></div><div class="meta">${promo.starts_at ? `Desde ${esc(new Date(promo.starts_at).toLocaleString("es-PE"))}` : "Sin inicio programado"}${promo.ends_at ? ` · Hasta ${esc(new Date(promo.ends_at).toLocaleString("es-PE"))}` : " · Sin vencimiento"} · ${activeNow ? "Disponible" : promo.enabled ? "Fuera de vigencia" : "Pausada"}</div></div>${isAdmin() ? `<div class="catalog-actions"><button class="rowaction" data-toggle-promotion="${esc(promo.id)}" data-enabled="${promo.enabled}">${promo.enabled ? "Pausar" : "Activar"}</button><button class="rowaction danger-action" data-delete-promotion="${esc(promo.id)}">Eliminar</button></div>` : ""}</div>`; }).join("")}${isAdmin() ? '<button type="button" class="promotion-add-placeholder" data-promotion-placeholder="promotion">＋ Agregar promoción</button>' : ""}</div></section>`;
      body = `<div class="promotion-workspace"><div class="promotion-subtabs" role="tablist" aria-label="Secciones de promociones">${promotionTabs.map(([id, label]) => `<button type="button" class="catalog-tab ${data.promotionSubtab === id ? "active" : ""}" role="tab" aria-selected="${data.promotionSubtab === id}" data-promotion-subtab="${id}">${label}</button>`).join("")}</div>${promotionContent}</div>`;
    }
    return `<section class="page-head"><div><div class="eyebrow">Administración</div><h1>Administrar catálogo</h1></div></section><div class="catalog-tabs">${tabs.map(([id, label]) => `<button class="catalog-tab ${data.catalogTab === id ? "active" : ""}" data-catalog-tab="${id}">${label}</button>`).join("")}</div><section class="panel catalog-panel">${body}</section>`;
  }

  function openPromotionEditor() {
    if (!isAdmin() || !catalogFeatureEnabled("catalog_promotions_enabled")) return;
    const promoVariantIds = new Set(data.promotions.map((x) => x.promotional_variant_id));
    const bases = data.variants.filter((v) => v.is_active && !promoVariantIds.has(v.id)
      && byId(data.products, v.product_id)?.product_kind === "standard"
      && byId(data.products, v.product_id)?.is_active);
    const d = document.createElement("dialog");
    d.className = "password-dialog entity-dialog catalog-promotion-dialog";
    d.innerHTML = `<form method="dialog"><div class="panel-title">Crear promoción</div><p class="meta">Crea una variante con precio promocional. Puedes pausar la promoción; los pedidos pagados conservan su precio histórico.</p><label class="dialog-label">Nombre de la promoción<input name="name" maxlength="80" required placeholder="Ej. Desayuno especial"></label><label class="dialog-label">Producto y variante<select name="variant" required><option value="">Selecciona una variante</option>${bases.map((v) => `<option value="${esc(v.id)}">${esc(byId(data.products, v.product_id)?.name || "Producto")} · ${esc(v.name)} · ${money(v.price)}</option>`).join("")}</select></label><label class="dialog-label">Precio promocional (S/)<input name="price" type="number" min="0.10" step="0.10" required placeholder="0.00"></label><div class="promotion-dates"><label class="dialog-label">Inicio opcional<input name="starts_at" type="datetime-local"></label><label class="dialog-label">Fin opcional<input name="ends_at" type="datetime-local"></label></div><p class="meta">Se ofrece en las mismas sedes que la variante elegida. El precio debe ser menor al precio regular.</p><p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-cancel-promotion>Cancelar</button><button type="submit" class="btn primary">Crear promoción</button></div></form>`;
    d.querySelector("[data-cancel-promotion]").onclick = () => d.close();
    d.querySelector("form").onsubmit = async (event) => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      const name = String(values.get("name") || "").trim();
      const variant = byId(bases, values.get("variant"));
      const priceText = String(values.get("price") || "");
      const price = Number(priceText);
      const errorBox = d.querySelector(".password-error");
      if (!name || !variant || !Number.isFinite(price) || price <= 0 || price >= Number(variant.price) || !isTenthSol(priceText)) {
        errorBox.textContent = "Elige una variante y un precio menor al regular, con incrementos de 10 céntimos.";
        return;
      }
      const startsAt = String(values.get("starts_at") || "");
      const endsAt = String(values.get("ends_at") || "");
      if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) {
        errorBox.textContent = "La fecha de fin debe ser posterior al inicio.";
        return;
      }
      const submit = d.querySelector('button[type="submit"]');
      submit.disabled = true;
      const { error } = await supabase.rpc("create_catalog_promotion", {
        p_name: name,
        p_base_variant_id: variant.id,
        p_price: price,
        p_starts_at: startsAt ? new Date(startsAt).toISOString() : null,
        p_ends_at: endsAt ? new Date(endsAt).toISOString() : null,
      });
      if (error) {
        submit.disabled = false;
        errorBox.textContent = error.message?.includes("catalog_promotion_price_must_be_lower") ? "El precio promocional debe ser menor al precio regular." : error.message || "No se pudo crear la promoción.";
        return;
      }
      d.close();
      await loadCatalog();
      toast("Promoción creada.");
    };
    document.body.appendChild(d);
    d.showModal();
    d.addEventListener("close", () => d.remove());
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
      card.onclick = (event) => {
        if (event.target.closest("[data-menu-add],[data-menu-edit]")) return;
        const product = byId(data.products, card.dataset.productCard);
        if (!product) return;
        if (!product.is_active || (product.product_kind === "standard" && !variantsAtLocation(product).some((variant) => variant.is_active))) {
          addProductToOrder(product);
          return;
        }
        if (
          !activeOrder() &&
          window.matchMedia("(hover: none)").matches &&
          !data.selectedMenuProduct
        ) {
          data.selectedMenuProduct = product.id;
          render();
          return;
        }
        addProductToOrder(product);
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
        (b.onclick = (e) => {
          e.stopPropagation();
          const p = byId(data.products, b.dataset.menuAdd);
          if (p) addProductToOrder(p);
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
      try { await requireOpenCash(); }
      catch (error) { toast(explainOrderOperationError(error)); return; }
      data.activeDraft = { location_id: currentLocationId(), items: [], note: "", showNotes: false };
      data.activeOpen = null;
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
            alterLine(Number(b.dataset.index), b.dataset.line)),
      );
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
        data.orderLocationId = e.target.value;
        if (data.activeDraft) data.activeDraft.location_id = e.target.value;
        render();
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
    document.querySelectorAll("[data-promotion-placeholder]").forEach((button) => button.addEventListener("click", () => toast("Esta opción se configurará al definir las reglas de promociones.")));
    document.querySelectorAll("[data-promotion-subtab]").forEach((button) => button.addEventListener("click", () => {
      data.promotionSubtab = button.dataset.promotionSubtab;
      render();
    }));
    document.querySelectorAll("[data-delete-promotion]").forEach((button) => {
      button.onclick = async () => {
        const promotion = byId(data.promotions, button.dataset.deletePromotion);
        if (!promotion || !(await confirmInApp("Eliminar promoción", `¿Eliminar ${promotion.name}? Los pedidos pagados conservarán el nombre y precio registrados.`, "Eliminar promoción"))) return;
        button.disabled = true;
        const { error } = await supabase.rpc("delete_catalog_promotion", { p_promotion_id: promotion.id });
        if (error) {
          button.disabled = false;
          toast(explainOrderOperationError(error));
          return;
        }
        await loadCatalog();
        toast("Promoción eliminada.");
      };
    });
    document.querySelectorAll("[data-toggle-promotion]").forEach((button) => {
      button.onclick = async () => {
        const enabled = button.dataset.enabled === "true";
        button.disabled = true;
        const { error } = await supabase.rpc("set_catalog_promotion_enabled", {
          p_promotion_id: button.dataset.togglePromotion,
          p_enabled: !enabled,
        });
        if (error) {
          button.disabled = false;
          toast(explainOrderOperationError(error));
          return;
        }
        await loadCatalog();
        toast(enabled ? "Promoción pausada." : "Promoción activada.");
      };
    });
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

  return {
    renderOrders,
    renderCatalog,
    bind,
    enter,
    load: loadCatalog,
    reloadCatalog: loadCatalog,
    cleanup,
    hasActiveOrder: () => Boolean(data.activeDraft || data.activeOpen),
    refreshOpenOrders: () => refreshOpenOrders(false),
    currentLocationId,
    getLocations: () => data.locations,
    printTicket,
  };
}
