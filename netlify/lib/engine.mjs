// Finds leads using free map data (OpenStreetMap), audits websites itself, writes messages from templates.
import { CATS, SERVICES, loadSettings } from "./shared.mjs";

const ENDPOINTS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shuffle = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((x) => x[1]);
const website = (t) => t.website || t["contact:website"] || t.url || null;
const phone = (t) => t.phone || t["contact:phone"] || t["contact:mobile"] || t.mobile || null;
const email = (t) => t.email || t["contact:email"] || null;
const insta = (t) => t.instagram || t["contact:instagram"] || null;
const fb = (t) => t.facebook || t["contact:facebook"] || null;
const address = (t) => t["addr:full"] || [t["addr:housenumber"], t["addr:street"], t["addr:suburb"] || t["addr:city"]].filter(Boolean).join(", ") || null;
const normUrl = (u) => (/^https?:\/\//i.test(u) ? u : "https://" + u);
const igUrl = (v) => (!v ? null : /^https?:/i.test(v) ? v : "https://instagram.com/" + String(v).replace(/^@/, ""));
const fbUrl = (v) => (!v ? null : /^https?:/i.test(v) ? v : "https://facebook.com/" + String(v).replace(/^@/, ""));

async function pmap(items, fn, n = 6) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

async function getGeo(store, S) {
  const key = (S.city + "|" + S.country).toLowerCase();
  const c = await store.get("geo", { type: "json" });
  if (c && c.key === key) return c;
  const r = await fetch("https://nominatim.openstreetmap.org/search?format=json&limit=1&q=" + encodeURIComponent(S.city + ", " + S.country),
    { headers: { "user-agent": "LeadAgent/2.0 (personal lead finder)" }, signal: AbortSignal.timeout(15000) });
  const j = await r.json();
  if (!j[0]) throw new Error(`"${S.city}, ${S.country}" map par nahi mila. Spelling check karein.`);
  let [s, n, w, e] = j[0].boundingbox.map(Number);
  const cy = (s + n) / 2, cx = (w + e) / 2;
  if (n - s > 1) { s = cy - 0.35; n = cy + 0.35; }
  if (e - w > 1) { w = cx - 0.35; e = cx + 0.35; }
  const geo = { key, bbox: [s, w, n, e].map((x) => x.toFixed(4)).join(",") };
  await store.setJSON("geo", geo);
  return geo;
}

async function overpass(filter, bbox) {
  const q = `[out:json][timeout:50];nwr${filter}["name"](${bbox});out center tags 400;`;
  for (const url of ENDPOINTS) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": "LeadAgent/2.0" },
        body: "data=" + encodeURIComponent(q), signal: AbortSignal.timeout(60000),
      });
      if (r.ok) return (await r.json()).elements || [];
    } catch {}
  }
  throw new Error("Map data server (Overpass) abhi busy hai. Thori dair baad dobara try karein.");
}

async function audit(url) {
  const out = { url, reachable: false };
  const t0 = Date.now();
  try {
    const r = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(12000), headers: { "user-agent": "Mozilla/5.0 (compatible; SiteAudit/1.0)" } });
    out.status = r.status; out.reachable = r.ok; out.loadMs = Date.now() - t0; out.https = r.url.startsWith("https://");
    const html = (await r.text()).slice(0, 400000);
    out.hasViewportTag = /<meta[^>]+name=["']viewport/i.test(html);
    out.title = ((html.match(/<title[^>]*>([^<]*)/i) || [])[1] || "").trim() || null;
    out.hasMetaDescription = /<meta[^>]+name=["']description/i.test(html);
    out.h1Count = (html.match(/<h1[\s>]/gi) || []).length;
    const imgs = html.match(/<img\b[^>]*>/gi) || [];
    out.imagesWithoutAlt = imgs.filter((i) => !/\balt=["'][^"']+/i.test(i)).length;
    out.hasForm = /<form\b/i.test(html);
    out.hasTelOrWhatsappLink = /href=["'](tel:|https?:\/\/(wa\.me|api\.whatsapp\.com))/i.test(html);
    out.oldTechSigns = /\.swf|<embed|<marquee|<frameset/i.test(html);
    const yrs = [...html.matchAll(/(?:©|&copy;|copyright)[^0-9]{0,30}((?:19|20)\d\d)/gi)].map((m) => +m[1]);
    out.copyrightYear = yrs.length ? Math.max(...yrs) : null;
    out.emailsOnPage = [...new Set(html.match(/[\w.+-]+@[\w-]+\.[a-z]{2,}/gi) || [])].filter((x) => !/\.(png|jpg|webp|svg|gif)$/i.test(x)).slice(0, 2);
    out.phonesOnPage = [...new Set((html.match(/href=["']tel:([^"']+)/gi) || []).map((x) => x.replace(/.*tel:/i, "")))].slice(0, 2);
    out.social = [...new Set((html.match(/https?:\/\/(?:www\.)?(?:instagram|facebook|tiktok|linkedin|youtube|twitter|x)\.com\/[^\s"'<>)]+/gi) || []).map((u) => u.replace(/[.,;]+$/, "")))]
      .filter((u) => !/sharer|share\?|intent|plugins|dialog|login|\/tr\?/i.test(u)).slice(0, 6);
  } catch (e) { out.error = String(e.message || e); }
  return out;
}

async function findSocial(name, city) {
  const out = {};
  try {
    const r = await fetch("https://html.duckduckgo.com/html/?q=" + encodeURIComponent(name + " " + city), { headers: { "user-agent": "Mozilla/5.0 (compatible; LeadAgent/2.0)" }, signal: AbortSignal.timeout(8000) });
    const html = await r.text();
    const urls = [...html.matchAll(/uddg=([^&"']+)/g)].map((m) => { try { return decodeURIComponent(m[1]); } catch { return ""; } });
    for (const u of urls) {
      const ig = u.match(/^https?:\/\/(?:www\.)?instagram\.com\/([A-Za-z0-9._]+)\/?$/i);
      if (ig && !out.instagram && !["p", "explore", "reel", "reels"].includes(ig[1])) out.instagram = "https://instagram.com/" + ig[1];
      const f = u.match(/^https?:\/\/(?:www\.|m\.)?facebook\.com\/([A-Za-z0-9._-]+)\/?$/i);
      if (f && !out.facebook && !["pages", "public", "groups", "people", "watch", "login"].includes(f[1])) out.facebook = "https://facebook.com/" + f[1];
    }
  } catch {}
  return out;
}

// ---------- website problems (plain words) ----------
export function findProblems(a, ur) {
  const L = (en, u) => (ur ? u : en);
  const p = [];
  const add = (pts, en, enWhy, u, uWhy) => p.push({ pts, issue: L(en, u), whyItHurts: L(enWhy, uWhy) });
  if (!a.reachable) add(10, "Website does not open properly" + (a.error ? "" : " (status " + a.status + ")"), "Customers who search for the business hit a dead end and go to a competitor.", "Website theek se khulti nahi" + (a.error ? "" : " (status " + a.status + ")"), "Jo customer dhoondta hai wo wapas chala jata hai aur muqable wale ke paas chala jata hai.");
  else {
    if (!a.https) add(3, "Site is not secure (no HTTPS)", "Browsers show a Not secure warning, so visitors lose trust.", "Site secure nahi hai (HTTPS nahi)", "Browser Not secure ka warning dikhata hai, is se customer ka bharosa toot jata hai.");
    if (a.loadMs > 2500) add(a.loadMs > 4000 ? 3 : 2, "Slow to load (" + (a.loadMs / 1000).toFixed(1) + " seconds)", "Most visitors leave if a page takes more than 3 seconds.", "Bohat dair se load hoti hai (" + (a.loadMs / 1000).toFixed(1) + " second)", "Zyada tar log 3 second se zyada intezar nahi karte, wapas chale jate hain.");
    if (!a.hasViewportTag) add(3, "Not set up for mobile phones", "Most customers browse on phones, and the site looks tiny or broken there.", "Mobile phone ke liye set nahi hai", "Zyada tar customers phone par dekhte hain aur site wahan chhoti ya toot-phoot nazar aati hai.");
    if (a.copyrightYear && a.copyrightYear <= new Date().getFullYear() - 3) add(2, "Looks outdated (copyright " + a.copyrightYear + ")", "An old-looking site makes the business look inactive.", "Purani lagti hai (copyright " + a.copyrightYear + ")", "Purani site se lagta hai ke business band ya sust hai.");
    if (a.oldTechSigns) add(3, "Uses very old web technology", "These parts do not work on modern phones and browsers.", "Bohat purani technology istemal hui hai", "Ye hisse naye phones aur browsers par kaam nahi karte.");
    if (!a.hasForm && !a.hasTelOrWhatsappLink) add(2, "No easy way to contact the business", "No contact form or call/WhatsApp button, so interested visitors cannot reach out.", "Rabta karne ka asaan tareeqa nahi", "Na contact form hai na call ya WhatsApp button, dilchaspi rakhne wale rabta nahi kar pate.");
    if (!a.title || !a.hasMetaDescription || a.h1Count === 0) add(1, "Basic Google (SEO) tags are missing", "Without proper title, description and headings the site ranks lower in search.", "Google (SEO) ke basic tags kam hain", "Title, description aur heading theek na hon to Google par site neeche aati hai.");
    if (a.imagesWithoutAlt >= 3) add(1, a.imagesWithoutAlt + " images have no alt text", "Hurts search ranking and accessibility.", a.imagesWithoutAlt + " tasveeron par alt text nahi", "Is se Google ranking kharab hoti hai.");
  }
  p.sort((x, y) => y.pts - x.pts);
  return { score: p.reduce((s, x) => s + x.pts, 0), list: p.slice(0, 6).map(({ issue, whyItHurts }) => ({ issue, whyItHurts })) };
}

// ---------- pitch + message templates ----------
const W = {
  "clothing store": ["showcase your collection online and take orders directly on WhatsApp", "apni collection online dikha kar WhatsApp par seedha orders le sakte hain"],
  "dental clinic": ["show your treatments and let patients book appointments online", "apne treatments dikha kar patients ko online appointment book karne ki suhulat de sakte hain"],
  "clinic": ["show your doctors and services and let patients book online", "apne doctors aur services dikha kar patients ko online appointment ki suhulat de sakte hain"],
  "restaurant": ["show your menu, location and online ordering in one place", "apna menu, location aur online ordering ek jagah dikha sakte hain"],
  "beauty salon": ["showcase your services and bridal packages with online booking and get clients straight from Google", "apni services aur bridal packages online booking ke saath dikha kar Google se direct clients le sakte hain"],
  "school or academy": ["offer an online admission form and show your courses to get students straight from Google", "online admission form aur courses dikha kar Google se direct students le sakte hain"],
  "jewellery shop": ["show your collection online and bring customers to your showroom", "apni collection online dikha kar customers ko showroom tak la sakte hain"],
  "gym": ["show memberships and trainers and let people join online", "memberships aur trainers dikha kar logon ko online join karne ki suhulat de sakte hain"],
  "travel agency": ["list your packages and take inquiries and bookings online", "apne packages dikha kar online inquiries aur bookings le sakte hain"],
  "real estate agent": ["list your properties and get inquiries from serious buyers", "apni listings dikha kar serious buyers se inquiries le sakte hain"],
  "furniture shop": ["show your products and prices online and take orders", "apne products aur prices online dikha kar orders le sakte hain"],
  "bakery": ["show your cake designs and take online orders", "apne cakes ke designs dikha kar online orders le sakte hain"],
  "pharmacy": ["offer online ordering and home delivery", "online ordering aur home delivery ki suhulat de sakte hain"],
  "car showroom": ["list your cars online and get buyer inquiries", "apni gariyon ki listing online dikha kar buyers ki inquiries le sakte hain"],
};
const Wgen = ["get found on Google and win more customers with a professional website", "professional website se Google par nazar aa kar zyada customers le sakte hain"];
const G = {
  "clothing store": ["a professional logo, tags and Instagram posts can make your brand memorable", "professional logo, tags aur Instagram posts se aap ki brand yaadgaar ban sakti hai"],
  "restaurant": ["a menu design, logo and social media posts can attract more diners", "menu design, logo aur social media posts se zyada customers aa sakte hain"],
  "beauty salon": ["a polished logo, price list and bridal-package posters can bring in new clients", "behtareen logo, price list aur bridal package posters se naye clients aa sakte hain"],
  "school or academy": ["a strong logo, admission posters and social graphics can bring in more students", "mazboot logo, admission posters aur social media graphics se zyada students aa sakte hain"],
  "dental clinic": ["a clean logo, visiting cards and social posts build trust with new patients", "saaf logo, visiting card aur social media posts se naye patients ka bharosa barhta hai"],
};
G.clinic = G["dental clinic"];
const Ggen = ["a professional logo and social media designs can make your brand stand out", "professional logo aur social media designs se aap ki brand nikhar sakti hai"];
const SMM = ["regular posts, reels and quick replies can turn your page into a steady source of customers", "regular posts, reels aur customers ko jaldi jawab dene se aap ka page musalsal customers la sakta hai"];

function offer(S, cat, ur) {
  const i = ur ? 1 : 0;
  if (S.service === "web") return (W[cat] || Wgen)[i];
  if (S.service === "graphic") return (G[cat] || Ggen)[i];
  if (S.service === "social") return SMM[i];
  const c = S.customService || "my services";
  return ur ? `main aap ki madad kar sakta hoon: ${c}` : `I can help with: ${c}`;
}

function messageNo(S, name, cat, area, ur) {
  const sign = S.sender || S.agency ? (ur ? ` Main ${S.sender || ""}${S.agency ? ", " + S.agency + " se" : ""}.` : ` This is ${S.sender || ""}${S.agency ? " from " + S.agency : ""}.`) : "";
  return ur
    ? `Assalam-o-Alaikum, ${name} Team! ${area} mein aapka ${cat} hai, magar Google par aap ki apni website linked nahi hai. ${cap(offer(S, cat, true))}.${sign} Agar aap free hain to kya hum is baare mein baat kar sakte hain?`
    : `Assalam-o-Alaikum, ${name} team! I found your ${cat} in ${area}, but I couldn't find a website of your own linked on Google. ${cap(offer(S, cat, false))}.${sign} If you're free, could we talk about it?`;
}
function messageWith(S, name, cat, area, problems, ur) {
  const two = problems.slice(0, 2).map((x) => lc(x.issue)).join(ur ? " aur " : " and ");
  const sign = S.sender || S.agency ? (ur ? ` Main ${S.sender || ""}${S.agency ? ", " + S.agency + " se" : ""}.` : ` This is ${S.sender || ""}${S.agency ? " from " + S.agency : ""}.`) : "";
  return ur
    ? `Assalam-o-Alaikum, ${name} Team! ${area} mein aap ki website dekhi, lekin kuch cheezein customers ko door kar sakti hain: ${two}. ${cap(offer(S, cat, true))}.${sign} Agar aap free hain to kya hum is baare mein baat kar sakte hain?`
    : `Assalam-o-Alaikum, ${name} team! I looked at your ${cat} website in ${area} and noticed a few things that may be costing you customers: ${two}. ${cap(offer(S, cat, false))}.${sign} If you're free, could we talk about it?`;
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const lc = (s) => s.charAt(0).toLowerCase() + s.slice(1);

function pitchNo(S, name, cat, ur) {
  const o = offer(S, cat, ur);
  return ur
    ? `Google par dhoondne wale customers ko ${name} ki apni website nahi milti. Isi baat se shuru karein: ${o}. Pehle ek chhota sample dene ki offer karein.`
    : `Customers searching on Google cannot find a website for ${name}. Open with that, then: ${o}. Offer a quick sample first.`;
}
function pitchWith(S, name, cat, problems, ur) {
  const o = offer(S, cat, ur), top = lc(problems[0].issue);
  return ur
    ? `Sab se bade masle (${top}) se baat shuru karein aur dikhayein ke ye customers kaise kam karta hai. Phir: ${o}. Offer: masail theek karna ya kam qeemat mein nayi tez website.`
    : `Open with the biggest issue (${top}) and show how it loses customers. Then: ${o}. Offer to fix the problems or build a new fast site at a low price.`;
}

// ---------- main run ----------
export async function run(store) {
  const S = await loadSettings(store);
  const ur = S.language !== "English";
  if (!S.countWith && !S.countWithout) throw new Error("Dono qism ki leads ki ginti 0 hai. Settings mein kam az kam ek ko 1 ya zyada karein.");
  const seen = (await store.get("seen", { type: "json" })) || [];
  const taken = new Set(seen.map((x) => x.toLowerCase()));
  const geo = await getGeo(store, S);
  const perCat = Math.max(3, Math.ceil(Math.max(S.countWith, S.countWithout) / 3));
  const withLeads = [], noLeads = [], used = [];
  let lastErr = null;

  for (const cat of shuffle(S.categories).slice(0, 10)) {
    if (withLeads.length >= S.countWith && noLeads.length >= S.countWithout) break;
    let els;
    try { els = await overpass(CATS[cat], geo.bbox); } catch (e) { lastErr = e; continue; }
    used.push(cat);
    await sleep(process.env.NO_DELAY ? 0 : 1200);
    const fresh = els.filter((e) => e.tags?.name && !taken.has(e.tags.name.toLowerCase()));
    const area = (t) => t["addr:suburb"] || t["addr:city"] || S.city;

    const needNo = S.countWithout - noLeads.length;
    if (needNo > 0) {
      const sc = (e) => (phone(e.tags) ? 2 : 0) + (insta(e.tags) || fb(e.tags) ? 1 : 0) + Math.random() * 0.5;
      const pool = fresh.filter((e) => !website(e.tags)).sort((a, b) => sc(b) - sc(a)).slice(0, Math.min(perCat, needNo));
      for (const e of pool) {
        const t = e.tags; taken.add(t.name.toLowerCase());
        noLeads.push({
          name: t.name, category: cat, area: area(t), address: address(t), phone: phone(t), email: email(t), website: null,
          instagram: igUrl(insta(t)), facebook: fbUrl(fb(t)), social: [],
          mapsLink: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(t.name + " " + S.city),
          pitchAngle: pitchNo(S, t.name, cat, ur), message: messageNo(S, t.name, cat, area(t), ur),
        });
      }
    }

    const needWith = S.countWith - withLeads.length;
    if (needWith > 0) {
      const cands = shuffle(fresh.filter((e) => website(e.tags))).slice(0, Math.min(perCat * 3, 12));
      const audits = await pmap(cands, (e) => audit(normUrl(website(e.tags))), 6);
      const scored = cands.map((e, i) => ({ e, a: audits[i], pr: findProblems(audits[i], ur) })).filter((x) => x.pr.list.length).sort((x, y) => y.pr.score - x.pr.score).slice(0, Math.min(perCat, needWith));
      for (const { e, a, pr } of scored) {
        const t = e.tags; taken.add(t.name.toLowerCase());
        const igA = (a.social || []).find((u) => /instagram\.com/i.test(u)), fbA = (a.social || []).find((u) => /facebook\.com/i.test(u));
        withLeads.push({
          name: t.name, category: cat, area: area(t), address: address(t), phone: phone(t) || a.phonesOnPage?.[0] || null,
          email: email(t) || a.emailsOnPage?.[0] || null, website: a.url,
          instagram: igUrl(insta(t)) || igA || null, facebook: fbUrl(fb(t)) || fbA || null,
          social: (a.social || []).filter((u) => u !== igA && u !== fbA),
          mapsLink: "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(t.name + " " + S.city),
          audit: { reachable: a.reachable, https: a.https, loadMs: a.loadMs, hasViewportTag: a.hasViewportTag, copyrightYear: a.copyrightYear, error: a.error },
          problems: pr.list, pitchAngle: pitchWith(S, t.name, cat, pr.list, ur), message: messageWith(S, t.name, cat, area(t), pr.list, ur),
        });
      }
    }
  }

  if (!withLeads.length && !noLeads.length) throw lastErr || new Error("Is dafa koi nayi lead nahi mili. Categories badal kar ya city check kar ke dobara try karein.");

  // best-effort social lookup for leads that have no social link yet
  let looked = 0;
  for (const l of noLeads) {
    if (l.instagram || l.facebook || looked >= 10) continue;
    looked++;
    const s = await findSocial(l.name, S.city);
    if (s.instagram || s.facebook) { l.instagram = s.instagram || null; l.facebook = s.facebook || null; l.socialNote = ur ? "social links web search se mile hain, message se pehle check kar lein" : "social links found by web search, verify before messaging"; }
    await sleep(process.env.NO_DELAY ? 0 : 700);
  }

  const result = {
    generatedAt: new Date().toISOString(), categories: used,
    context: { service: S.service === "custom" ? S.customService || SERVICES.custom.label : SERVICES[S.service].label, city: S.city, country: S.country, language: S.language },
    withSite: withLeads, noSite: noLeads,
  };
  const history = (await store.get("history", { type: "json" })) || [];
  history.unshift(result);
  await store.setJSON("history", history.slice(0, 20));
  await store.setJSON("latest", result);
  await store.setJSON("seen", [...seen, ...withLeads.map((x) => x.name), ...noLeads.map((x) => x.name)].slice(-600));
  return result;
}
