import { getStore } from "@netlify/blobs";
import { authed } from "../lib/shared.mjs";
import { run } from "../lib/engine.mjs";

export default async (req) => {
  if (!authed(req)) return new Response("unauthorized", { status: 401 });
  const store = getStore("leads");
  await store.setJSON("status", { running: true, startedAt: new Date().toISOString() });
  try {
    await run(store);
    await store.setJSON("status", { running: false, finishedAt: new Date().toISOString(), lastRunAt: new Date().toISOString(), error: null });
  } catch (e) {
    await store.setJSON("status", { running: false, finishedAt: new Date().toISOString(), lastRunAt: new Date().toISOString(), error: String(e.message || e) });
  }
};
