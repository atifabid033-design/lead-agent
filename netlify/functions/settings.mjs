import { getStore } from "@netlify/blobs";
import { authed, clean, loadSettings } from "../lib/shared.mjs";

export default async (req) => {
  if (!authed(req)) return new Response("unauthorized", { status: 401 });
  const store = getStore("leads");
  if (req.method === "POST") {
    const s = clean(await req.json());
    await store.setJSON("settings", s);
    return Response.json(s);
  }
  return Response.json(await loadSettings(store));
};
