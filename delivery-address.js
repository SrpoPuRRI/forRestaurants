import { GOOGLE_MAPS_BROWSER_KEY } from "./google-maps-config.js";

const referencePrefix = "bnw-location-v1:";
const lima = { lat: -12.0464, lng: -77.0428 };
let mapsPromise;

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

function loadMaps(key) {
  if (globalThis.google?.maps?.importLibrary) return Promise.resolve(globalThis.google.maps);
  if (mapsPromise) return mapsPromise;
  mapsPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const callback = "__bnwMapsReady";
    const timer = setTimeout(() => finish(new Error("Google Maps no respondió.")), 20000);
    function finish(error) {
      clearTimeout(timer);
      delete globalThis[callback];
      if (error) { script.remove(); mapsPromise = null; reject(error); }
      else resolve(globalThis.google.maps);
    }
    globalThis[callback] = () => finish();
    globalThis.gm_authFailure = () => window.dispatchEvent(new Event("bnw-maps-unavailable"));
    const params = new URLSearchParams({ key, callback, v: "weekly", language: "es", loading: "async" });
    script.src = "https://maps.googleapis.com/maps/api/js?" + params;
    script.async = true;
    script.onerror = () => finish(new Error("No se pudo cargar Google Maps."));
    document.head.append(script);
  });
  return mapsPromise;
}

export function mountDeliveryAddressEditor(root, initial = {}) {
  const key = globalThis.BNW_GOOGLE_MAPS_API_KEY || GOOGLE_MAPS_BROWSER_KEY;
  const address = root.querySelector("[data-address-text]");
  const reference = root.querySelector("[data-address-reference]");
  const search = root.querySelector("[data-address-search]");
  const results = root.querySelector("[data-address-results]");
  const mapBox = root.querySelector("[data-address-map]");
  const notice = root.querySelector("[data-address-notice]");
  let location = initial.location ? { ...initial.location } : null;
  let map, places, geocoder, token, timer, request = 0, selection = 0, disposed = false, manualFallback = !key;
  address.value = initial.address || "";
  reference.value = initial.reference || "";
  search.disabled = true;
  const changed = () => root.dispatchEvent(new Event("input", { bubbles: true }));
  const setNotice = (text) => { notice.textContent = text; };
  const unavailable = () => {
    if (disposed) return;
    manualFallback = true; location = null;
    search.disabled = true; mapBox.hidden = true;
    setNotice("No se pudo cargar Google Maps. Puedes registrar la dirección manualmente.");
    changed();
  };
  window.addEventListener("bnw-maps-unavailable", unavailable);
  const clearResults = () => { results.replaceChildren(); results.hidden = true; };
  const setLocation = (text, point, placeId = "") => {
    address.value = text;
    location = { lat: point.lat, lng: point.lng, placeId };
    search.value = text;
    clearResults();
    setNotice("Ubicación seleccionada. Puedes ajustar el punto en el mapa.");
    changed();
  };
  address.addEventListener("input", () => {
    location = null;
    if (key) setNotice("Dirección editada. Selecciona nuevamente una ubicación en Google Maps.");
  });
  if (!key) {
    search.disabled = true;
    mapBox.hidden = true;
    setNotice("Google Maps no está configurado. Puedes registrar la dirección manualmente.");
  } else {
    setNotice("Cargando Google Maps…");
    loadMaps(key).then(async (maps) => {
      const [mapsLib, placesLib, geoLib] = await Promise.all([
        maps.importLibrary("maps"), maps.importLibrary("places"), maps.importLibrary("geocoding")
      ]);
      if (disposed || manualFallback || !root.isConnected) return;
      places = placesLib;
      geocoder = new geoLib.Geocoder();
      token = new places.AutocompleteSessionToken();
      map = new mapsLib.Map(mapBox, { center: location || lima, zoom: location ? 17 : 12, mapTypeControl: false, streetViewControl: false });
      mapBox.hidden = false;
      search.disabled = false;
      search.value = initial.address || "";
      setNotice(location ? "Ubicación seleccionada." : "Busca una dirección o pulsa un punto en el mapa.");
      const reverse = async (point) => {
        const current = ++selection;
        setNotice("Consultando dirección…");
        try {
          const response = await geocoder.geocode({ location: point });
          if (disposed || current !== selection) return;
          const hit = response.results?.[0];
          if (!hit) throw new Error("Sin dirección");
          setLocation(hit.formatted_address, point, hit.place_id || "");
        } catch {
          if (current === selection) { location = null; setNotice("No se encontró una dirección para ese punto. Busca otra ubicación."); changed(); }
        }
      };
      map.addListener("click", (event) => {
        if (!event.latLng) return;
        const point = event.latLng.toJSON();
        map.setCenter(point); void reverse(point);
      });
      map.addListener("dragend", () => {
        const point = map.getCenter()?.toJSON();
        if (point) void reverse(point);
      });
    }).catch(unavailable);
  }
  search.addEventListener("input", () => {
    clearTimeout(timer); clearResults(); const current = ++request;
    ++selection; location = null; changed();
    const input = search.value.trim();
    if (!places || input.length < 3) return;
    timer = setTimeout(async () => {
      try {
        const response = await places.AutocompleteSuggestion.fetchAutocompleteSuggestions({ input, sessionToken: token, language: "es", region: "pe" });
        if (disposed || current !== request) return;
        results.replaceChildren();
        for (const suggestion of response.suggestions || []) {
          const prediction = suggestion.placePrediction;
          if (!prediction) continue;
          const button = document.createElement("button");
          button.type = "button"; button.textContent = prediction.text.toString();
          button.onclick = async () => {
            const chosen = ++selection; ++request; clearResults();
            try {
              const place = prediction.toPlace();
              await place.fetchFields({ fields: ["id", "formattedAddress", "location"] });
              if (disposed || chosen !== selection || !place.location || !place.formattedAddress) return;
              const point = place.location.toJSON();
              map.setCenter(point); map.setZoom(17);
              setLocation(place.formattedAddress, point, place.id || "");
              token = new places.AutocompleteSessionToken();
            } catch { setNotice("No se pudo recuperar esa dirección. Intenta otra búsqueda."); }
          };
          results.append(button);
        }
        results.hidden = !results.childElementCount;
      } catch { if (current === request) setNotice("No se pudo buscar en Google Maps. Inténtalo de nuevo."); }
    }, 300);
  });
  return {
    isValid: () => Boolean(address.value.trim() && reference.value.trim() && (manualFallback || location)),
    value: () => ({ address: address.value.trim(), reference: reference.value.trim(), location }),
    destroy: () => { disposed = true; ++request; ++selection; clearTimeout(timer); window.removeEventListener("bnw-maps-unavailable", unavailable); }
  };
}
