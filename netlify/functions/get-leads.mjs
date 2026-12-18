import { getStore } from "@netlify/blobs";
import { authed, loadSettings, CATS, SERVICES } from "../lib/shared.mjs";

export default async (req) => {
  if (!authed(req)) return new Response("unauthorized", { status: 401 });
  const s = getStore("leads");
  const [latest, history, status, settings] = await Promise.all([
    s.get("latest", { type: "json" }), s.get("history", { type: "json" }), s.get("status", { type: "json" }), loadSettings(s),
  ]);
  return Response.json({
    latest, history: (history || []).slice(0, 10), status, settings,
    meta: { categories: Object.keys(CATS), services: SERVICES },
  });
};
