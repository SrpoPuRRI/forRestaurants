export default function createCrmWorkspace({ supabase, state, refresh, esc, toast }) {
  let customers = [], temporary = [], links = [], orders = [], campaigns = [], tab = "customers", query = "", segment = "all", loading = false, error = "", loadedFor = "";
  const labels = { all: "Todos", new: "Nuevos", frequent: "Frecuentes", at_risk: "En riesgo", birthday: "CumpleaÃ±os este mes" };
  const e = (v) => esc(String(v ?? ""));
  const date = (v) => v ? new Intl.DateTimeFormat("es-PE",{dateStyle:"short",timeZone:"America/Lima"}).format(new Date(v)) : "Sin visitas";
  const visits = (id) => links.filter((l) => l.customer_id === id).map((l) => orders.find((o) => o.id === l.order_id)).filter(Boolean).sort((a,b) => new Date(b.paid_at) - new Date(a.paid_at));
  const matches = (c, type) => {
    const v = visits(c.id), last = Math.max(0,...v.map((o) => new Date(o.paid_at).getTime()));
    if (type === "new") return v.length <= 1;
    if (type === "frequent") return v.length >= 3;
    if (type === "at_risk") return last > 0 && Date.now()-last >= 30*86400000;
    if (type === "birthday") return c.birthday && Number(c.birthday.slice(5,7)) === Number(new Intl.DateTimeFormat("en",{month:"numeric",timeZone:"America/Lima"}).format(new Date()));
    return true;
  };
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
    if (loadedFor !== state.restaurantId) { customers=[]; temporary=[]; links=[]; orders=[]; campaigns=[]; loadedFor=state.restaurantId; }
    loading=true; error=""; refresh();
    const rid=state.restaurantId;
    const sources = [
      ["Clientes", () => supabase.from("crm_customers").select("*").eq("restaurant_id",rid).order("full_name")],
      ["Clientes temporales", () => supabase.from("ephemeral_customers").select("id,full_name,phone,crm_customer_id").eq("restaurant_id",rid).order("id")],
      ["VÃ­nculos de pedidos", () => supabase.from("crm_order_links").select("customer_id,order_id").eq("restaurant_id",rid).order("order_id")],
      ["Pedidos pagados", () => supabase.from("orders").select("id,total,paid_at,status").eq("restaurant_id",rid).eq("status","correct").order("paid_at",{ascending:false}).order("id")],
      ["CampaÃ±as", () => supabase.from("crm_campaign_drafts").select("*").eq("restaurant_id",rid).order("created_at",{ascending:false})]
    ];
    try {
      const results = await Promise.all(sources.map(async ([name, query]) => {
        try {
          const result = await readAll(query);
          return {name, data: result.data || [], error: result.error};
        } catch (err) { return {name, data: [], error: err}; }
      }));
      if (state.restaurantId !== rid) return;
      const previous = [customers,temporary,links,orders,campaigns];
      [customers,temporary,links,orders,campaigns] = results.map((r,i) => r.error ? previous[i] : r.data);
      error = results.filter(r => r.error).map(r =>
        r.name + ": " + (r.error.message || "No se pudo cargar") + (r.error.code ? " (" + r.error.code + ")" : "")
      ).join(" Â· ");
    } finally {
      loading=false;
      refresh();
      if (state.restaurantId !== rid) void load();
    }
  }
  function render() {
    const rows=customers.filter((c) => matches(c,segment) && (c.full_name+" "+c.phone+" "+c.email).toLowerCase().includes(query.toLowerCase()));
    const tabs=[["customers","Clientes"],["temporary","Temporales"],["segments","Segmentos"],["campaigns","CampaÃ±as"]];
    const tabCounts={customers:customers.length,temporary:temporary.filter((c)=>!c.crm_customer_id).length,segments:Object.keys(labels).length,campaigns:campaigns.length};
    const activeCustomers=customers.filter((c)=>visits(c.id).length>0);
    const repeat=activeCustomers.filter((c)=>visits(c.id).length>1).length;
    const head='<section class="page-head crm-page-head"><div><div class="eyebrow">Relaciones con clientes</div><h1>CRM</h1></div><button class="btn primary" data-crm-action="new">ï¼‹ Cliente</button></section><div class="crm-kpis"><article class="panel"><span class="meta">Clientes</span><strong>'+customers.length+'</strong></article><article class="panel"><span class="meta">Visitas vinculadas</span><strong>'+links.length+'</strong></article><article class="panel"><span class="meta">Recurrentes entre clientes con visitas</span><strong>'+(activeCustomers.length?Math.round(100*repeat/activeCustomers.length):0)+'%</strong></article></div>';
    let body="";
    if (tab==="customers") body='<div class="crm-toolbar"><input class="search" data-crm-query placeholder="Buscar cliente" value="'+e(query)+'"><select data-crm-segment>'+Object.entries(labels).map(([k,v]) => '<option value="'+k+'" '+(segment===k?"selected":"")+'>'+v+'</option>').join("")+'</select></div>'+
      (rows.map((c) => { const v=visits(c.id); return '<article class="crm-campaign-card"><div><strong>'+e(c.full_name)+'</strong><p class="meta">'+e(c.phone || "Sin telÃ©fono")+' Â· '+v.length+' visitas Â· S/ '+v.reduce((n,o)=>n+Number(o.total),0).toFixed(2)+'</p></div><button class="rowaction" data-crm-edit="'+e(c.id)+'">Ver ficha</button></article>'; }).join("") || '<p class="meta">No hay clientes que coincidan.</p>');
    if (tab==="temporary") body=temporary.filter((c)=>!c.crm_customer_id).map((c)=>'<article class="crm-campaign-card"><strong>'+e(c.full_name)+'</strong><button class="rowaction" data-crm-convert="'+e(c.id)+'">Convertir en cliente</button></article>').join("") || '<p class="meta">No hay clientes temporales disponibles.</p>';
    if (tab==="segments") body=Object.entries(labels).map(([k,v])=>'<article class="crm-campaign-card"><strong>'+v+'</strong><span>'+customers.filter((c)=>matches(c,k)).length+' clientes</span><button class="rowaction" data-crm-filter="'+k+'">Ver</button></article>').join("");
    if (tab==="campaigns") body='<button class="btn secondary" data-crm-action="campaign">ï¼‹ Borrador de campaÃ±a</button>'+ (campaigns.map((c)=>'<article class="crm-campaign-card"><strong>'+e(c.name)+'</strong><span class="meta">'+e(labels[c.segment])+' Â· Borrador</span><button class="rowaction" data-crm-campaign="'+e(c.id)+'">Editar</button></article>').join("") || '<p class="meta">No hay borradores.</p>');
    return head+'<section class="panel crm-panel"><div class="crm-tabs" role="tablist" aria-label="Secciones de CRM">'+tabs.map(([k,v])=>'<button type="button" role="tab" aria-selected="'+(tab===k)+'" data-crm-tab="'+k+'" class="'+(tab===k?"active":"")+'"><span>'+v+'</span><span class="crm-tab-count">'+tabCounts[k]+'</span></button>').join("")+'</div>'+(loading?'<p>Cargandoâ€¦</p>':(error?'<p class="inline-error" role="alert">'+e(error)+'</p><button class="btn secondary" data-crm-retry>Reintentar</button>':'')+body)+'</section>';
  }
  function dialog(title, content, onSubmit) {
    const d=document.createElement("dialog"); d.className="password-dialog delivery-dialog";
    d.innerHTML='<form class="delivery-task-form"><div class="panel-title">'+e(title)+'</div>'+content+'<p class="password-error" role="alert"></p><div class="dialog-actions"><button type="button" class="btn secondary" data-close>Cerrar</button><button class="btn primary">Guardar</button></div></form>';
    document.body.append(d); d.showModal(); d.querySelector("[data-close]").onclick=()=>d.close();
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
    const available = orders.filter((o) => !links.some((l) => l.order_id === o.id));
    const content = field("full_name","Nombre")+field("phone","Teléfono")+field("email","Correo","email")+
      field("birthday","Cumpleaños","date")+field("address","Dirección")+field("tags","Etiquetas separadas por comas")+
      '<label class="dialog-label">Notas<textarea name="notes">'+e(c.notes)+'</textarea></label>'+
      '<label><input type="checkbox" name="consent" '+(c.marketing_consent?"checked":"")+'> Aceptó recibir comunicaciones comerciales</label>'+
      '<p class="meta">'+history.length+' visitas · S/ '+history.reduce((n,o)=>n+Number(o.total),0).toFixed(2)+'</p>'+
      (history.length ? '<p class="meta">Última visita: '+date(history[0].paid_at)+'</p>'+
        history.map((o)=>'<label class="dialog-label"><span><input type="checkbox" name="unlink" value="'+e(o.id)+'"> Desvincular · '+orderLabel(o)+'</span></label>').join("") : "")+
      '<label class="dialog-label">Vincular pedido pagado<select name="order"><option value="">Sin vincular</option>'+
      available.map((o)=>'<option value="'+e(o.id)+'">'+orderLabel(o)+'</option>').join("")+'</select></label>';
    dialog(id?"Ficha de cliente":"Nuevo cliente", content, async (f) => {
      const obj = Object.fromEntries(["full_name","phone","email","address","notes"].map((key)=>[key,String(f.get(key)||"").trim()]));
      Object.assign(obj,{birthday:f.get("birthday")||null,tags:String(f.get("tags")||"").split(",").map((x)=>x.trim()).filter(Boolean),
        marketing_consent:f.has("consent"),consent_at:f.has("consent")?(c.consent_at||new Date().toISOString()):null});
      let customerId = id;
      if (id) {
        const result = await supabase.from("crm_customers").update(obj).eq("id",id).eq("restaurant_id",state.restaurantId);
        if (result.error) throw result.error;
      } else {
        const result = await supabase.from("crm_customers").insert({...obj,restaurant_id:state.restaurantId}).select("id").single();
        if (result.error) throw result.error;
        customerId = result.data.id;
      }
      try {
        if (f.get("order")) {
          const result = await supabase.from("crm_order_links").insert({restaurant_id:state.restaurantId,customer_id:customerId,order_id:f.get("order")});
          if (result.error) throw result.error;
        }
        for (const orderId of f.getAll("unlink")) {
          const result = await supabase.from("crm_order_links").delete().eq("restaurant_id",state.restaurantId).eq("customer_id",customerId).eq("order_id",orderId);
          if (result.error) throw result.error;
        }
      } catch (err) {
        await load();
        throw new Error("La ficha se guardó, pero no se completó la actualización de visitas. Cierra y revisa la ficha. "+(err.message||""));
      }
      toast("Ficha guardada.");
    });
  }
  function editCampaign(id) {
    const c = campaigns.find((item) => item.id === id) || {};
    dialog(id ? "Editar borrador" : "Borrador de campaña",
      '<label class="dialog-label">Nombre<input name="name" required value="'+e(c.name)+'"></label>'+
      '<label class="dialog-label">Segmento<select name="segment">'+Object.entries(labels).map(([k,v])=>'<option value="'+k+'" '+(c.segment===k?"selected":"")+'>'+v+'</option>').join("")+'</select></label>'+
      '<label class="dialog-label">Mensaje<textarea name="message" required>'+e(c.message)+'</textarea></label>',
      async (f) => {
        const values = {name: String(f.get("name")).trim(), segment: f.get("segment"), message: String(f.get("message")).trim()};
        const result = id
          ? await supabase.from("crm_campaign_drafts").update(values).eq("id",id).eq("restaurant_id",state.restaurantId)
          : await supabase.from("crm_campaign_drafts").insert({...values,restaurant_id:state.restaurantId});
        if (result.error) throw result.error;
        toast("Borrador guardado.");
      });
  }
  function bind() {
    document.querySelector("[data-crm-retry]")?.addEventListener("click",()=>void load());
    document.querySelectorAll("[data-crm-tab]").forEach((b)=>b.onclick=()=>{tab=b.dataset.crmTab;refresh();});
    document.querySelector("[data-crm-query]")?.addEventListener("input",(ev)=>{query=ev.target.value; const pos=ev.target.selectionStart;refresh();const el=document.querySelector("[data-crm-query]");el?.focus();el?.setSelectionRange(pos,pos);});
    document.querySelector("[data-crm-segment]")?.addEventListener("change",(ev)=>{segment=ev.target.value;refresh();});
    document.querySelectorAll("[data-crm-edit]").forEach((b)=>b.onclick=()=>edit(b.dataset.crmEdit));
    document.querySelectorAll("[data-crm-filter]").forEach((b)=>b.onclick=()=>{segment=b.dataset.crmFilter;tab="customers";refresh();});
    document.querySelectorAll("[data-crm-convert]").forEach((b)=>b.onclick=async()=>{const r=await supabase.rpc("crm_convert_customer",{p_ephemeral_id:b.dataset.crmConvert});if(r.error) toast(r.error.message);else {tab="customers";await load();}});
    document.querySelector('[data-crm-action="new"]')?.addEventListener("click",()=>edit());
    document.querySelector('[data-crm-action="campaign"]')?.addEventListener("click",()=>editCampaign());
    document.querySelectorAll("[data-crm-campaign]").forEach((b)=>b.onclick=()=>editCampaign(b.dataset.crmCampaign));
  }
  return { load, render, bind };
}
