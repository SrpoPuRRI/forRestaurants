export default function createCrmWorkspace({ supabase, state, refresh, esc, toast }) {
  let customers = [], temporary = [], links = [], orders = [], campaigns = [], segments = [], memberships = [], addresses = [], locations = [], socialAccounts = [], conversations = [], messages = [], selectedConversationId = "", composeDraft = "", pendingSend = null, locationId = "", face = "management", managementTab = "customers", communicationTab = "inbox", tab = "customers", query = "", segment = "all", loading = false, socialLoading = false, sendingMessage = false, error = "", socialError = "", loadedFor = "";
  const e = (v) => esc(String(v ?? ""));
  const isAdmin = () => state.roleKey === "admin" || state.role === "Administrador";
  const currentLocationId = () => locationId || state.locationId || "";
  const date = (v) => v ? new Intl.DateTimeFormat("es-PE",{dateStyle:"short",timeZone:"America/Lima"}).format(new Date(v)) : "Sin visitas";
  const visits = (id) => links.filter((l) => l.customer_id === id).map((l) => orders.find((o) => o.id === l.order_id)).filter(Boolean).sort((a,b) => new Date(b.paid_at) - new Date(a.paid_at));
  const segmentName = (id) => segments.find((item) => item.id === id)?.name || "Sin segmento";
  async function readAll(query) {
    const rows = [];
    for (let offset = 0; ; offset += 1000) {
      const result = await query().range(offset, offset + 999);
      if (result.error) return { data: null, error: result.error };
      rows.push(...(result.data || []));
      if (!result.data || result.data.length < 1000) return { data: rows, error: null };
    }
  }
  async function load() {
    if (!supabase || !state.restaurantId || loading) return;
    if (loadedFor !== state.restaurantId) { customers=[]; temporary=[]; links=[]; orders=[]; campaigns=[]; segments=[]; memberships=[]; addresses=[]; locations=[]; socialAccounts=[]; conversations=[]; messages=[]; selectedConversationId=""; composeDraft=""; pendingSend=null; locationId=""; face="management"; managementTab="customers"; communicationTab="inbox"; tab="customers"; loadedFor=state.restaurantId; }
    loading=true; error=""; refresh();
    const rid=state.restaurantId;
    const crmAccess = await supabase.rpc("crm_assert_actor");
    if (crmAccess.error) {
      const message = String(crmAccess.error.message || "");
      if (message.includes("crm_not_enabled")) error = "CRM no está habilitado para este restaurante.";
      else if (message.includes("crm_shift_required")) error = "CRM está disponible cuando tienes un turno activo. Tu asignación actual no habilita el acceso operativo.";
      else if (message.includes("crm_permission_denied")) error = "La base de datos no reconoce el permiso CRM de esta cuenta. Pide al administrador que revise los roles asignados.";
      else error = "No se pudo validar el acceso a CRM. Reintenta la carga.";
      loading=false; refresh(); return;
    }
    const locationResult = await supabase.from("locations").select("id,name")
      .eq("restaurant_id",rid).eq("is_active",true).order("name");
    if (locationResult.error) {
      error = "Sedes: " + locationResult.error.message;
      loading=false; refresh(); return;
    }
    locations = isAdmin()
      ? locationResult.data || []
      : (locationResult.data || []).filter((item) => item.id === state.locationId);
    if (!isAdmin() && state.locationId && !locations.some((item) => item.id === state.locationId)) {
      error = "La sede asignada a tu cuenta no está disponible para CRM. Pide al administrador que revise la sede de la cuenta.";
      loading=false; refresh(); return;
    }
    if (!locations.some((item) => item.id === locationId))
      locationId = locations.find((item) => item.id === state.locationId)?.id || locations[0]?.id || "";
    const selectedLocationId = currentLocationId();
    if (!isAdmin() && !selectedLocationId) {
      error = "Tu cuenta no tiene una sede activa asignada. CRM no puede consultar sus clientes.";
      loading=false; refresh(); return;
    }
    const sources = [
      ["Clientes", () => supabase.from("crm_customers").select("*").eq("restaurant_id",rid).eq("location_id",selectedLocationId).order("full_name")],
      ["Clientes temporales", () => supabase.from("ephemeral_customers").select("id,location_id,full_name,phone,crm_customer_id").eq("restaurant_id",rid).eq("location_id",selectedLocationId).order("id")],
      ["Vínculos de pedidos", () => supabase.from("crm_order_links").select("customer_id,order_id").eq("restaurant_id",rid).order("order_id")],
      ["Pedidos pagados", () => supabase.from("orders").select("id,total,paid_at,status").eq("restaurant_id",rid).eq("status","correct").order("paid_at",{ascending:false}).order("id")],
      ["Campañas", () => supabase.from("crm_campaign_drafts").select("*").eq("restaurant_id",rid).order("created_at",{ascending:false})],
      ["Segmentos", () => supabase.from("crm_segments").select("*").eq("restaurant_id",rid).eq("location_id",selectedLocationId).order("name")],
      ["Miembros de segmentos", () => supabase.from("crm_customer_segments").select("segment_id,customer_id").eq("restaurant_id",rid)],
      ["Direcciones", () => supabase.from("customer_addresses").select("id,crm_customer_id,ephemeral_customer_id,address_name,formatted_address,reference,latitude,longitude,geoapify_place_id").eq("restaurant_id",rid).order("created_at")]
    ];
    try {
      const results = await Promise.all(sources.map(async ([name, query]) => {
        try {
          const result = await readAll(query);
          return {name, data: result.data || [], error: result.error};
        } catch (err) { return {name, data: [], error: err}; }
      }));
      if (state.restaurantId !== rid) return;
      const previous = [customers,temporary,links,orders,campaigns,segments,memberships,addresses];
      [customers,temporary,links,orders,campaigns,segments,memberships,addresses] = results.map((r,i) => r.error ? previous[i] : r.data);
      const visibleCustomerIds = new Set(customers.map((customer) => customer.id));
      links = links.filter((item) => visibleCustomerIds.has(item.customer_id));
      memberships = memberships.filter((item) => visibleCustomerIds.has(item.customer_id));
      addresses = addresses.filter((item) => item.crm_customer_id
        ? visibleCustomerIds.has(item.crm_customer_id)
        : temporary.some((customer) => customer.id === item.ephemeral_customer_id));
      campaigns = campaigns.filter((item) => segments.some((visibleSegment) => visibleSegment.id === item.segment_id));
      error = results.filter(r => r.error).map(r =>
        r.name + ": " + (r.error.message || "No se pudo cargar") + (r.error.code ? " (" + r.error.code + ")" : "")
      ).join(" · ");
    } finally {
      loading=false;
      refresh();
      if (state.restaurantId !== rid) void load();
    }
  }
  async function socialRequest(action, extra = {}) {
    const result = await supabase.functions.invoke("zernio-crm", {
      body: { action, restaurant_id: state.restaurantId, location_id: currentLocationId(), ...extra },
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
  const socialErrorText = (value) => ({
    crm_not_enabled: "CRM no está habilitado para este restaurante.",
    crm_role_required: "Tu cuenta no tiene acceso al CRM.",
    location_access_denied: "No tienes acceso a esta sede.",
    restaurant_admin_required: "Solo un administrador puede configurar los canales.",
    connection_not_found: "No se encontró esa conexión pendiente.",
    social_account_already_assigned: "Esta cuenta social ya pertenece a otro restaurante.",
    conversation_access_denied: "No tienes acceso a esta conversación o el canal no está listo.",
    messaging_restriction: "La plataforma aún no habilitó los mensajes para esta cuenta.",
    zernio_api_error: "Zernio rechazó la operación. Revisa la conexión y los permisos del canal.",
    messaging_access_unverified: "La plataforma todavía no confirmó acceso de mensajería para esta cuenta.",
    insufficient_permissions: "A Zernio le faltan permisos para este canal.",
    reconnect_required: "La cuenta social necesita volver a autorizarse.",
    platform_api_error: "La plataforma social rechazó la operación. Revisa sus permisos y restricciones.",
  }[String(value)] || String(value || "No se pudo completar la operación."));
  async function loadSocialChannels({ quiet = false } = {}) {
    if (!currentLocationId() || socialLoading) return;
    socialLoading = true; socialError = ""; if (!quiet) refresh();
    try {
      const result = await socialRequest("list_channels");
      socialAccounts = result.channels || [];
    } catch (err) {
      socialError = socialErrorText(err.message);
    } finally {
      socialLoading = false;
      if (!quiet) refresh();
    }
  }
  async function loadConversations({ quiet = false } = {}) {
    if (!currentLocationId() || socialLoading) return;
    socialLoading = true; socialError = ""; if (!quiet) refresh();
    try {
      const result = await socialRequest("list_conversations");
      conversations = result.conversations || [];
      socialAccounts = result.channels || [];
    } catch (err) {
      socialError = socialErrorText(err.message);
    } finally {
      socialLoading = false;
      if (!quiet) refresh();
    }
  }
  async function loadMessages(conversationId) {
    if (selectedConversationId !== conversationId) {
      composeDraft = "";
      pendingSend = null;
    }
    selectedConversationId = conversationId;
    messages = [];
    socialError = "";
    refresh();
    try {
      const result = await socialRequest("list_messages", { conversation_id: conversationId });
      if (selectedConversationId === conversationId) messages = result.messages || [];
      await loadConversations({ quiet: true });
    } catch (err) {
      socialError = socialErrorText(err.message);
    }
    refresh();
  }
  async function sendSocialMessage(form) {
    if (sendingMessage || !selectedConversationId) return;
    const text = String(new FormData(form).get("message") || "").trim();
    if (!text) return;
    if (!pendingSend || pendingSend.conversationId !== selectedConversationId || pendingSend.message !== text) {
      pendingSend = { conversationId: selectedConversationId, message: text, key: crypto.randomUUID() };
    }
    composeDraft = text;
    sendingMessage = true; refresh();
    try {
      await socialRequest("send_message", {
        conversation_id: selectedConversationId,
        message: text,
        idempotency_key: pendingSend.key,
      });
      composeDraft = "";
      pendingSend = null;
      await Promise.all([loadMessages(selectedConversationId), loadConversations({ quiet: true })]);
      toast("Respuesta enviada a Zernio.");
    } catch (err) {
      socialError = socialErrorText(err.message);
      refresh();
    } finally {
      sendingMessage = false;
      refresh();
    }
  }
  function renderSocialChannels() {
    const platforms = [
      ["facebook", "Facebook"],
      ["instagram", "Instagram"],
      ["tiktok", "TikTok"],
      ["whatsapp", "WhatsApp"],
    ];
    const rows = platforms.map(([key, label]) => {
      const accountsForPlatform = socialAccounts.filter((item) => item.platform === key);
      const accountMarkup = accountsForPlatform.map((item) =>
        '<article class="crm-social-account"><div><strong>'+e(item.display_name || item.username || label)+'</strong><p class="meta">'+e(item.username ? "@"+item.username : label)+' · '+e(item.permission_status === "ready" ? "Lectura de bandeja verificada" : item.permission_status === "reconnect_required" ? "Requiere reconexión" : item.permission_status === "restricted" ? "Permisos de mensajería pendientes" : item.permission_status === "verification_failed" ? "No se pudo verificar" : key === "tiktok" ? "Prueba de recepción pendiente" : "Pendiente de verificación")+'</p></div></article>'
      ).join("");
      return '<section class="crm-social-platform"><div class="crm-social-platform-head"><div><strong>'+label+'</strong><span class="meta">'+(accountsForPlatform.length ? accountsForPlatform.length+" cuenta(s)" : "Sin cuentas conectadas")+'</span></div></div>'+
        (key==="tiktok" ? '<p class="meta">Para habilitar la bandeja, usa una cuenta Business, permite mensajes directos y confirma que llegó un mensaje de prueba.</p>' : '')+
        (accountMarkup || '<p class="meta">No hay una cuenta disponible para esta sede. El administrador configura las conexiones en Configuración → CRM.</p>')+'</section>';
    }).join("");
    return '<div class="crm-social-toolbar"><div><strong>Canales conectados en esta sede</strong><p class="meta">El administrador configura y asigna las redes sociales desde Configuración → CRM.</p></div></div>'+
      '<div class="crm-social-platforms">'+rows+'</div>'+
      '<p class="crm-social-note">La verificación confirma acceso a la bandeja de lectura y revisa restricciones reportadas por Zernio; el primer envío también depende de los permisos y reglas vigentes de cada plataforma.</p>';
  }
  function renderSocialInbox() {
    const conversationRows = conversations.filter((item)=>item.id).map((item) => {
      const title = item.participantName || item.participantUsername || item.platformConversationId || "Conversación";
      const preview = item.lastMessage || "";
      return '<button type="button" class="crm-inbox-item '+(selectedConversationId===item.id?"active":"")+'" data-crm-conversation="'+e(item.id)+'"><strong>'+e(title)+'</strong><span class="meta">'+e(item.platform || "")+(Number(item.unreadCount)>0?" · "+Number(item.unreadCount)+" sin leer":"")+'</span><span>'+e(preview)+'</span></button>';
    }).join("");
    const current = conversations.find((item)=>item.id===selectedConversationId);
    const messageRows = messages.map((item) => '<article class="crm-inbox-message '+(item.direction==="outgoing"?"outgoing":"incoming")+'"><p>'+e(item.message || item.text || item.content || "")+'</p><span class="meta">'+e(item.senderName || (item.direction==="outgoing"?"Restaurante":"Cliente"))+(item.createdAt?" · "+date(item.createdAt):"")+'</span></article>').join("");
    return '<div class="crm-social-toolbar"><div><strong>Bandeja de mensajes</strong><p class="meta">Conversaciones de las cuentas asignadas a esta sede. Actualiza para consultar mensajes recientes.</p></div><button class="btn secondary" type="button" data-crm-inbox-refresh '+(socialLoading?"disabled":"")+'>Actualizar</button></div>'+
      (socialAccounts.some((item)=>item.messaging_ready) ? '' : '<p class="crm-social-pending">Esta sede todavía no tiene una cuenta con acceso verificado a la bandeja.</p>')+
      '<div class="crm-inbox"><aside class="crm-inbox-list">'+(conversationRows || '<p class="meta">No hay conversaciones disponibles. Conecta una cuenta y vuelve a actualizar.</p>')+'</aside>'+
      '<section class="crm-inbox-thread">'+(current ? '<header><strong>'+e(current.participantName || current.contactName || current.username || "Conversación")+'</strong><span class="meta">'+e(current.platform || "")+'</span></header>'+
        '<div class="crm-inbox-messages">'+(messageRows || '<p class="meta">No hay mensajes en esta conversación.</p>')+'</div>'+
        '<form class="crm-inbox-compose" data-crm-send><textarea name="message" rows="2" maxlength="4000" placeholder="Escribe una respuesta..." required '+(sendingMessage?"disabled":"")+'>'+e(composeDraft)+'</textarea><button class="btn primary" type="submit" '+(sendingMessage?"disabled":"")+'>'+(sendingMessage?"Enviando…":"Responder")+'</button></form>'
        : '<div class="crm-inbox-empty"><strong>Selecciona una conversación</strong><span class="meta">El historial aparecerá aquí.</span></div>')+'</section></div>';
  }
  function headerButton() {
    const faceAction = face === "management" ? "Comunicación con el Cliente" : "Administración de Clientes";
    const faceIcon = face === "management"
      ? '<path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H6l-3 2v-5.5A7.5 7.5 0 1 1 20 11.5Z"/><path d="M7 10h8M7 14h5"/>'
      : '<circle cx="9" cy="8" r="3"/><path d="M3.5 20v-1.5A4.5 4.5 0 0 1 8 14h2a4.5 4.5 0 0 1 4.5 4.5V20M16 5.2a3 3 0 0 1 0 5.6M17 14h.5a3.5 3.5 0 0 1 3.5 3.5V20"/>';
    return `<button class="circular-on-header crm-face-switch" type="button" data-crm-face-toggle aria-label="Cambiar a ${faceAction}" title="Cambiar a ${faceAction}"><svg viewBox="0 0 24 24" aria-hidden="true">${faceIcon}</svg></button>`;
  }
  function render() {
    const rows=customers.filter((c) => (segment === "all" || memberships.some((m) => m.customer_id === c.id && m.segment_id === segment)) &&
      (c.full_name+" "+c.phone).toLowerCase().includes(query.toLowerCase()));
    const tabs=face==="management"
      ? [["customers","Clientes"],["temporary","Temporales"],["segments","Segmentos"],["campaigns","Campañas"]]
      : [["inbox","Chats"]];
    if (face==="communication"&&isAdmin()) tabs.push(["channels","Canales"]);
    if (!tabs.some(([key])=>key===tab)) {
      tab=face==="management"
        ? (tabs.some(([key])=>key===managementTab)?managementTab:"customers")
        : (tabs.some(([key])=>key===communicationTab)?communicationTab:"inbox");
      if (face==="management") managementTab=tab;
      else communicationTab=tab;
    }
    const tabCounts={customers:customers.length,temporary:temporary.filter((c)=>!c.crm_customer_id).length,segments:segments.length,campaigns:campaigns.length,inbox:conversations.length,channels:socialAccounts.length};
    const activeCustomers=customers.filter((c)=>visits(c.id).length>0);
    const repeat=activeCustomers.filter((c)=>visits(c.id).length>1).length;
    const socialTab=face==="communication";
    const faceTitle=face==="management"?"Administración de Clientes":"Comunicación con el Cliente";
    const currentLocationName=locations.find((item)=>item.id===currentLocationId())?.name || "";
    const scopeCaption=!isAdmin()&&currentLocationName?'<p class="crm-scope-caption">Sede: '+e(currentLocationName)+'</p>':'';
    const faceHeader='<header class="crm-face-header"><div><h1>'+faceTitle+'</h1>'+scopeCaption+'</div></header>';
    const kpis='<div class="crm-kpis"><article class="panel"><span class="meta">Clientes en la sede</span><strong>'+customers.length+'</strong></article><article class="panel"><span class="meta">Visitas vinculadas</span><strong>'+links.length+'</strong></article><article class="panel"><span class="meta">Recurrentes entre clientes con visitas</span><strong>'+(activeCustomers.length?Math.round(100*repeat/activeCustomers.length):0)+'%</strong></article></div>';
    let body="";
    if (tab==="customers") body='<div class="crm-toolbar"><input class="search" data-crm-query placeholder="Buscar cliente" value="'+e(query)+'"><select data-crm-segment><option value="all" '+(segment==="all"?"selected":"")+'>Todos los clientes</option>'+segments.map((item) => '<option value="'+e(item.id)+'" '+(segment===item.id?"selected":"")+'>'+e(item.name)+'</option>').join("")+'</select></div>'+
      (rows.map((c) => { const v=visits(c.id); const campaignStatus=c.is_able_to_campaigns===true?"Puede recibir campañas":c.is_able_to_campaigns===false?"No acepta campañas":"Consentimiento pendiente"; return '<article class="crm-campaign-card"><div><strong>'+e(c.full_name)+'</strong><p class="meta">'+e(c.phone || "Sin teléfono")+' · '+e(campaignStatus)+' · '+v.length+' visitas · S/ '+v.reduce((n,o)=>n+Number(o.total),0).toFixed(2)+'</p></div><button class="rowaction" data-crm-edit="'+e(c.id)+'">Ver ficha</button></article>'; }).join("") || '<p class="meta">'+(customers.length || query ? 'No hay clientes que coincidan.' : 'No hay clientes guardados para esta sede.')+'</p>');
    if (tab==="temporary") body=temporary.filter((c)=>!c.crm_customer_id).map((c)=>{const address=addresses.find((item)=>item.ephemeral_customer_id===c.id);return '<article class="crm-campaign-card"><div><strong>'+e(c.full_name)+'</strong>'+(address?'<p class="meta">'+e(address.address_name)+' · '+e(address.formatted_address)+'</p>':'')+'</div><button class="rowaction" data-crm-convert="'+e(c.id)+'">Convertir en cliente</button></article>';}).join("") || '<p class="meta">No hay clientes temporales disponibles.</p>';
    if (tab==="segments") body=segments.map((item)=>'<article class="crm-campaign-card"><div><strong>'+e(item.name)+'</strong><p class="meta">'+e(item.description || "Sin descripción")+' · '+memberships.filter((m)=>m.segment_id===item.id).length+' clientes</p></div><button class="rowaction" data-crm-filter="'+e(item.id)+'">Ver clientes</button><button class="rowaction" data-crm-segment-edit="'+e(item.id)+'">Editar</button></article>').join("") || '<p class="meta">Todavía no hay segmentos para este restaurante.</p>';
    if (tab==="campaigns") body=campaigns.map((c)=>'<article class="crm-campaign-card"><strong>'+e(c.name)+'</strong><span class="meta">'+e(segmentName(c.segment_id))+' · Borrador</span><button class="rowaction" data-crm-campaign="'+e(c.id)+'">Editar</button></article>').join("") || '<p class="meta">No hay borradores.</p>';
    if (tab==="channels") body=renderSocialChannels();
    if (tab==="inbox") body=renderSocialInbox();
    const panelError=socialTab?socialError:error;
    const createAction={customers:["new","＋ Cliente"],segments:["segment","＋ Segmento"],campaigns:["campaign","＋ Borrador"]}[tab];
    const actions=(isAdmin()&&locations.length?'<label class="crm-location-picker">Sede<select data-crm-location aria-label="Sede">'+locations.map((item)=>'<option value="'+e(item.id)+'" '+(item.id===currentLocationId()?"selected":"")+'>'+e(item.name)+'</option>').join("")+'</select></label>':'')+
      (createAction&&!socialTab?'<button class="btn primary" data-crm-action="'+createAction[0]+'" '+(!currentLocationId()||(tab==="campaigns"&&!segments.length)?"disabled":"")+'>'+createAction[1]+'</button>':'');
    return faceHeader+(socialTab?"":kpis)+'<section class="panel crm-panel"><div class="crm-tabbar"><div class="crm-tabs" role="tablist" aria-label="Secciones de CRM">'+tabs.map(([k,v])=>'<button type="button" role="tab" aria-selected="'+(tab===k)+'" data-crm-tab="'+k+'" class="'+(tab===k?"active":"")+'"><span>'+v+'</span><span class="crm-tab-count">'+tabCounts[k]+'</span></button>').join("")+'</div><div class="crm-tab-actions">'+actions+'</div></div>'+(socialTab&&socialLoading?'<p class="crm-social-loading">Consultando canales…</p>':loading&&!socialTab?'<p>Cargando…</p>':(panelError?'<p class="inline-error" role="alert">'+e(panelError)+'</p>'+(!socialTab?'<button class="btn secondary" data-crm-retry>Reintentar</button>':''):'')+body)+'</section>';
  }
  function dialog(title, content, onSubmit) {
    const d=document.createElement("dialog"); d.className="password-dialog delivery-dialog";
    d.innerHTML='<form class="delivery-task-form"><div class="panel-title">'+e(title)+'</div>'+content+'<p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-close>Cerrar</button><button class="btn primary">Guardar</button></div></form>';
    document.body.append(d); d.showModal(); d.querySelector("[data-close]").onclick=()=>d.close();
    d.querySelectorAll('input[type="tel"][maxlength="9"]').forEach((input)=>input.addEventListener("input",()=>{
      input.value=input.value.replace(/[^0-9]/g,"").slice(0,9);
      if(input.value&&!input.value.startsWith("9"))input.value="";
    }));
    d.querySelector("form").onsubmit=async(ev)=>{ev.preventDefault(); const b=d.querySelector("[type=submit],button:not([type])"); b.disabled=true;
      try { await onSubmit(new FormData(ev.currentTarget)); d.close(); await load(); }
      catch(err){d.querySelector(".password-error").textContent=err.message || "No se pudo guardar."; b.disabled=false;} };
    d.addEventListener("close",()=>d.remove(),{once:true});
  }
  function edit(id) {
    const c = customers.find((item) => item.id === id) || {};
    const field = (key, label, type = "text") => '<label class="dialog-label">'+label+
      '<input name="'+key+'" type="'+type+'" value="'+e(c[key])+'" '+(key==="full_name"?"required":"")+'></label>';
    const history = visits(id);
    const orderLabel = (o) => date(o.paid_at)+' · S/ '+Number(o.total).toFixed(2);
    const content = field("full_name","Nombre")+'<label class="dialog-label">Teléfono<input name="phone" type="tel" inputmode="numeric" maxlength="9" pattern="9[0-9]{8}" title="Ingresa 9 dígitos y empieza con 9" placeholder="9XXXXXXXX" value="'+e(c.phone)+'"></label>'+
      (id ? '<p class="meta">Sede: '+e(locations.find((item)=>item.id===c.location_id)?.name || "Sede asignada")+'</p>' : '')+
      '<label class="dialog-label crm-customer-consent"><span><input type="checkbox" name="is_able_to_campaigns" '+(c.is_able_to_campaigns===true?"checked":"")+'>Aceptó participar de campañas publicitarias</span></label>'+
      (id && addresses.filter((address)=>address.crm_customer_id===id).length
        ? '<div class="dialog-label"><strong>Direcciones guardadas</strong>'+addresses.filter((address)=>address.crm_customer_id===id).map((address)=>
          '<p class="meta"><strong>'+e(address.address_name)+'</strong><br>'+e(address.formatted_address)+
          (address.reference?'<br>Referencia: '+e(address.reference):'')+
          (address.latitude!==null&&address.longitude!==null?'<br><a target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&amp;query='+encodeURIComponent(address.latitude+','+address.longitude)+'">Ver ubicación</a>':'')+'</p>'
        ).join("")+'</div>' : '')+
      (id ? '<p class="meta">'+history.length+' visitas · S/ '+history.reduce((n,o)=>n+Number(o.total),0).toFixed(2)+'</p>'+
        (history.length ? '<p class="meta">Última visita: '+date(history[0].paid_at)+'</p>'+
          history.map((o)=>'<p class="meta">Pedido asociado · '+orderLabel(o)+'</p>').join("") : '') : '');
    dialog(id?"Ficha de cliente":"Nuevo cliente", content, async (f) => {
      const phone = String(f.get("phone") || "").trim();
      if (phone && !/^9[0-9]{8}$/.test(phone)) throw new Error("El teléfono debe tener exactamente 9 dígitos y empezar con 9.");
      const obj = {
        full_name: String(f.get("full_name") || "").trim(),
        phone,
        location_id: id ? c.location_id : currentLocationId(),
        is_able_to_campaigns: f.get("is_able_to_campaigns") === "on",
      };
      const result = id
        ? await supabase.from("crm_customers").update(obj).eq("id",id).eq("restaurant_id",state.restaurantId)
        : await supabase.from("crm_customers").insert({...obj,restaurant_id:state.restaurantId});
      if (result.error) throw result.error;
      toast("Ficha guardada.");
    });
  }
  function editSegment(id) {
    const item = segments.find((segmentItem) => segmentItem.id === id) || {};
    const selected = new Set(memberships.filter((membership) => membership.segment_id === id).map((membership) => membership.customer_id));
    const customerOptions = customers.map((customer) =>
      '<label class="dialog-label"><span><input type="checkbox" name="customer" value="'+e(customer.id)+'" '+(selected.has(customer.id)?"checked":"")+'> '+e(customer.full_name)+' · '+e(customer.phone || "Sin teléfono")+'</span></label>'
    ).join("") || '<p class="meta">Crea primero una ficha de cliente para asignarla al segmento.</p>';
    dialog(id ? "Editar segmento" : "Crear segmento",
      '<label class="dialog-label">Nombre<input name="name" maxlength="80" required value="'+e(item.name)+'"></label>'+
      '<label class="dialog-label">Descripción<textarea name="description" maxlength="500">'+e(item.description)+'</textarea></label>'+
      '<fieldset><legend>Clientes del segmento</legend>'+customerOptions+'</fieldset>',
      async (f) => {
        const values = {name:String(f.get("name")||"").trim(),description:String(f.get("description")||"").trim(),location_id:currentLocationId(),updated_at:new Date().toISOString()};
        let segmentId = id;
        if (id) {
          const result = await supabase.from("crm_segments").update(values).eq("id",id).eq("restaurant_id",state.restaurantId);
          if (result.error) throw result.error;
        } else {
          const result = await supabase.from("crm_segments").insert({...values,restaurant_id:state.restaurantId}).select("id").single();
          if (result.error) throw result.error;
          segmentId = result.data.id;
        }
        const membershipResult = await supabase.rpc("crm_set_segment_members",{
          p_segment_id:segmentId,p_customer_ids:f.getAll("customer")
        });
        if (membershipResult.error) {
          await load();
          throw new Error("El segmento se guardó, pero no se pudo actualizar su lista de clientes. "+(membershipResult.error.message||""));
        }
        toast("Segmento guardado.");
      });
  }
  function editCampaign(id) {
    const c = campaigns.find((item) => item.id === id) || {};
    const selectedSegment = c.segment_id || segments[0]?.id || "";
    dialog(id ? "Editar borrador" : "Borrador de campa�a",
      '<label class="dialog-label">Nombre<input name="name" required value="'+e(c.name)+'"></label>'+
      '<label class="dialog-label">Segmento<select name="segment_id" required>'+segments.map((item)=>'<option value="'+e(item.id)+'" '+(selectedSegment===item.id?"selected":"")+'>'+e(item.name)+'</option>').join("")+'</select></label>'+
      '<label class="dialog-label">Mensaje<textarea name="message" required>'+e(c.message)+'</textarea></label>',
      async (f) => {
        const values = {name: String(f.get("name")).trim(), segment_id: f.get("segment_id"), location_id: currentLocationId(), segment:"all", message: String(f.get("message")).trim()};
        const result = id
          ? await supabase.from("crm_campaign_drafts").update(values).eq("id",id).eq("restaurant_id",state.restaurantId)
          : await supabase.from("crm_campaign_drafts").insert({...values,restaurant_id:state.restaurantId});
        if (result.error) throw result.error;
        toast("Borrador guardado.");
      });
  }
  function bind() {
    document.querySelector("[data-crm-retry]")?.addEventListener("click",()=>void load());
    document.querySelector("[data-crm-location]")?.addEventListener("change",(event)=>{
      locationId=event.target.value; segment="all"; conversations=[]; messages=[]; selectedConversationId=""; composeDraft=""; pendingSend=null; socialAccounts=[]; void load();
      if (tab==="channels") void loadSocialChannels();
      if (tab==="inbox") void loadConversations();
    });
    document.querySelectorAll("[data-crm-tab]").forEach((b)=>b.onclick=()=>{
      tab=b.dataset.crmTab;
      if (face==="management") managementTab=tab;
      else communicationTab=tab;
      refresh();
      if (tab==="channels") void loadSocialChannels();
      if (tab==="inbox") void loadConversations();
    });
    document.querySelector("[data-crm-face-toggle]")?.addEventListener("click",()=>{
      if (face==="management") {
        managementTab=tab;
        face="communication";
        tab=communicationTab;
      } else {
        communicationTab=tab;
        face="management";
        tab=managementTab;
      }
      refresh();
      if (tab==="channels") void loadSocialChannels();
      if (tab==="inbox") void loadConversations();
    });
    document.querySelector("[data-crm-query]")?.addEventListener("input",(ev)=>{query=ev.target.value; const pos=ev.target.selectionStart;refresh();const el=document.querySelector("[data-crm-query]");el?.focus();el?.setSelectionRange(pos,pos);});
    document.querySelector("[data-crm-segment]")?.addEventListener("change",(ev)=>{segment=ev.target.value;refresh();});
    document.querySelectorAll("[data-crm-edit]").forEach((b)=>b.onclick=()=>edit(b.dataset.crmEdit));
    document.querySelectorAll("[data-crm-filter]").forEach((b)=>b.onclick=()=>{segment=b.dataset.crmFilter;tab="customers";refresh();});
    document.querySelectorAll("[data-crm-convert]").forEach((b)=>b.onclick=async()=>{const r=await supabase.rpc("crm_convert_customer",{p_ephemeral_id:b.dataset.crmConvert});if(r.error) toast(r.error.message);else {tab="customers";await load();}});
    document.querySelector('[data-crm-action="new"]')?.addEventListener("click",()=>edit());
    document.querySelector('[data-crm-action="segment"]')?.addEventListener("click",()=>editSegment());
    document.querySelectorAll("[data-crm-segment-edit]").forEach((b)=>b.onclick=()=>editSegment(b.dataset.crmSegmentEdit));
    document.querySelector('[data-crm-action="campaign"]')?.addEventListener("click",()=>editCampaign());
    document.querySelectorAll("[data-crm-campaign]").forEach((b)=>b.onclick=()=>editCampaign(b.dataset.crmCampaign));
    document.querySelector("[data-crm-inbox-refresh]")?.addEventListener("click",()=>void loadConversations());
    document.querySelectorAll("[data-crm-conversation]").forEach((button)=>button.addEventListener("click",()=>void loadMessages(button.dataset.crmConversation)));
    document.querySelector("[data-crm-send] textarea")?.addEventListener("input",(event)=>{composeDraft=event.target.value;});
    document.querySelector("[data-crm-send]")?.addEventListener("submit",(event)=>{event.preventDefault();void sendSocialMessage(event.currentTarget);});
  }
  return { load, render, bind, headerButton };
}
