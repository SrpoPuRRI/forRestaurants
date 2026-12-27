import { GEOAPIFY_BROWSER_KEY } from "./geoapify-config.js?v=live-v9";
const referencePrefix = "bnw-location-v1:";
const lima = { lat: -12.0464, lng: -77.0428 };
let leafletPromise;
export function readDeliveryAddressReference(value) {
  const raw = String(value || "");
  if (!raw.startsWith(referencePrefix)) return { reference: raw, location: null };
  try {
    const data = JSON.parse(raw.slice(referencePrefix.length));
    const lat = Number(data.location?.lat), lng = Number(data.location?.lng);
    const location = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
      ? { lat, lng, placeId: String(data.location?.placeId || "") } : null;
    return { reference: String(data.reference || ""), location };
  } catch { return { reference: raw, location: null }; }
}

export function writeDeliveryAddressReference(reference, location) {
  return location ? referencePrefix + JSON.stringify({ reference, location }) : reference;
}


function loadLeaflet() {
  if (globalThis.L) return Promise.resolve(globalThis.L);
  if (leafletPromise) return leafletPromise;
  leafletPromise = new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet"; css.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
    document.head.append(css);
    const script = document.createElement("script");
    script.src = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js";
    script.onload = () => resolve(globalThis.L);
    script.onerror = () => { script.remove(); css.remove(); leafletPromise = null; reject(new Error("Mapa no disponible")); };
    document.head.append(script);
  });
  return leafletPromise;
}

export function mountDeliveryAddressEditor(root, initial = {}) {
  const key = globalThis.BNW_GEOAPIFY_API_KEY || GEOAPIFY_BROWSER_KEY;
  const address = root.querySelector("[data-address-text]");
  const reference = root.querySelector("[data-address-reference]");
  const search = root.querySelector("[data-address-search]");
  const results = root.querySelector("[data-address-results]");
  const mapBox = root.querySelector("[data-address-map]");
  const notice = root.querySelector("[data-address-notice]");
  let location = initial.location || null, map, timer, request = 0, disposed = false, manual = !key;
  address.value = initial.address || ""; reference.value = initial.reference || "";
  search.placeholder = "Calle, número o lugar";
  const changed = () => root.dispatchEvent(new Event("input", { bubbles: true }));
  const clear = () => { results.replaceChildren(); results.hidden = true; };
  const tell = (text) => { notice.textContent = text; };
  const fallback = () => {
    if (disposed) return;
    manual = true; location = null; search.disabled = true; mapBox.hidden = true;
    tell("Geoapify no está disponible. Puedes registrar la dirección manualmente."); changed();
  };
  const api = async (path, params) => {
    const url = new URL("https://api.geoapify.com/v1/geocode/" + path);
    Object.entries({ ...params, apiKey: key, lang: "es" }).forEach(([k,v]) => url.searchParams.set(k,v));
    const response = await fetch(url);
    if (!response.ok) throw new Error("Geoapify no respondió");
    return response.json();
  };
  const choose = (feature, point) => {
    const text = feature.properties?.formatted;
    const coords = point || feature.geometry?.coordinates;
    if (!text || !coords) return;
    location = { lat: coords[1], lng: coords[0], placeId: feature.properties?.place_id || "" };
    address.value = text; search.value = text; clear();
    tell("Ubicación seleccionada. Pulsa el mapa para ajustar el punto."); changed();
  };
  const reverse = async (lat, lng) => {
    const current = ++request;
    location = null; changed(); tell("Consultando dirección…");
    try {
      const data = await api("reverse", { lat, lon: lng });
      if (disposed || current !== request) return;
      if (!data.features?.length) { tell("No hay dirección para ese punto. Prueba otro."); return; }
      choose(data.features[0], [lng,lat]);
    } catch { if (!disposed && current === request) tell("No se pudo consultar la dirección. Inténtalo de nuevo."); }
  };
  search.disabled = true;
  if (!key) fallback();
  else {
    tell("Cargando mapa…");
    loadLeaflet().then((L) => {
      if (disposed) return;
      const center = location || lima;
      map = L.map(mapBox).setView([center.lat,center.lng], location ? 17 : 12);
      L.tileLayer("https://maps.geoapify.com/v1/tile/osm-bright/{z}/{x}/{y}.png?apiKey=" + encodeURIComponent(key), {
        maxZoom: 20,
        attribution: 'Powered by <a href="https://www.geoapify.com/">Geoapify</a> | © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
      }).addTo(map);
      map.on("click", (event) => {
        const container = map.getContainer();
        container.classList.remove("is-selecting");
        void container.offsetWidth;
        container.classList.add("is-selecting");
        map.setView(event.latlng, map.getZoom());
        void reverse(event.latlng.lat,event.latlng.lng);
      });
      map.on("dragend", () => { const p = map.getCenter(); void reverse(p.lat,p.lng); });
      search.disabled = false; search.value = initial.address || "";
      tell(location ? "Ubicación seleccionada." : "Busca una dirección o pulsa un punto en el mapa.");
      setTimeout(() => map?.invalidateSize(), 50);
    }).catch(fallback);
  }
  address.addEventListener("input", () => { location = null; });
  search.addEventListener("input", () => {
    clearTimeout(timer); clear(); const current = ++request;
    location = null; changed();
    const input = search.value.trim();
    if (input.length < 3 || manual) return;
    timer = setTimeout(async () => {
      try {
        const data = await api("autocomplete", { text: input, bias: "countrycode:pe", limit: 6 });
        if (disposed || current !== request) return;
        clear();
        for (const feature of data.features || []) {
          const button = document.createElement("button");
          button.type = "button"; button.textContent = feature.properties.formatted;
          button.onclick = () => {
            ++request;
            const [lng,lat] = feature.geometry.coordinates;
            map.setView([lat,lng],17); choose(feature);
          };
          results.append(button);
        }
        results.hidden = !results.childElementCount;
        if (results.hidden) tell("No se encontraron direcciones. Prueba otra búsqueda.");
      } catch { if (!disposed && current === request) tell("No se pudo buscar la dirección. Inténtalo de nuevo."); }
    }, 350);
  });
  return {
    isValid: () => Boolean(address.value.trim() && reference.value.trim() && (manual || location)),
    value: () => ({ address: address.value.trim(), reference: reference.value.trim(), location }),
    setValue: (value = {}) => {
      address.value = value.address || "";
      reference.value = value.reference || "";
      location = value.location || null;
      search.value = value.address || "";
      if (map && location) map.setView([location.lat, location.lng], 17);
      changed();
    },
    destroy: () => { disposed = true; ++request; clearTimeout(timer); map?.remove(); }
  };
}
