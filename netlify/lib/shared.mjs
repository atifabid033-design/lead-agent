// Shared settings, categories and helpers.
export const CATS = {
  "clothing store": '["shop"="clothes"]',
  "dental clinic": '["amenity"="dentist"]',
  "clinic": '["amenity"~"^(clinic|doctors)$"]',
  "restaurant": '["amenity"="restaurant"]',
  "beauty salon": '["shop"~"^(beauty|hairdresser)$"]',
  "school or academy": '["amenity"~"^(school|college|prep_school)$"]',
  "jewellery shop": '["shop"="jewelry"]',
  "gym": '["leisure"="fitness_centre"]',
  "travel agency": '["shop"="travel_agency"]',
  "real estate agent": '["office"="estate_agent"]',
  "furniture shop": '["shop"="furniture"]',
  "bakery": '["shop"="bakery"]',
  "pharmacy": '["amenity"="pharmacy"]',
  "car showroom": '["shop"="car"]',
};

export const SERVICES = {
  web: { label: "Web development", with: 5, without: 5 },
  graphic: { label: "Graphic design and branding", with: 10, without: 10 },
  social: { label: "Social media management", with: 5, without: 5 },
  custom: { label: "Other service (describe it)", with: 5, without: 5 },
};

export const DEFAULTS = {
  service: "web", customService: "", country: "Pakistan", city: "Karachi",
  intervalHours: 3, countWith: 5, countWithout: 5, language: "Roman Urdu",
  agency: "RAC", sender: "Ghazif", categories: Object.keys(CATS), enabled: true,
};

const str = (v, n) => String(v ?? "").replace(/[<>]/g, "").trim().slice(0, n);
const num = (v, lo, hi, d) => { v = Math.round(Number(v)); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };

export function clean(i = {}) {
  const cats = (Array.isArray(i.categories) ? i.categories : []).filter((c) => CATS[c]);
  return {
    service: SERVICES[i.service] ? i.service : DEFAULTS.service,
    customService: str(i.customService, 120),
    country: str(i.country, 60) || DEFAULTS.country,
    city: str(i.city, 60) || DEFAULTS.city,
    intervalHours: num(i.intervalHours, 1, 24, 3),
    countWith: num(i.countWith, 0, 20, 5),
    countWithout: num(i.countWithout, 0, 20, 5),
    language: i.language === "English" ? "English" : "Roman Urdu",
    agency: str(i.agency, 60), sender: str(i.sender, 40),
    categories: cats.length ? cats : Object.keys(CATS),
    enabled: i.enabled !== false,
  };
}

export async function loadSettings(store) {
  const s = await store.get("settings", { type: "json" });
  return { ...DEFAULTS, ...(s || {}) };
}

// Password is optional. If APP_PASSWORD is set, every call must send it.
export function authed(req) {
  const pw = process.env.APP_PASSWORD;
  return !pw || req.headers.get("x-app-password") === pw;
}
