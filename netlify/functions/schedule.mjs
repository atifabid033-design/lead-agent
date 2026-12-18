// Wakes up every hour and starts a run only when your chosen interval has passed.
import { getStore } from "@netlify/blobs";
import { loadSettings } from "../lib/shared.mjs";

export default async () => {
  const store = getStore("leads");
  const S = await loadSettings(store);
  if (!S.enabled) return;
  const st = (await store.get("status", { type: "json" })) || {};
  if (st.running && Date.now() - new Date(st.startedAt).getTime() < 30 * 60 * 1000) return;
  const last = st.lastRunAt ? new Date(st.lastRunAt).getTime() : 0;
  if (Date.now() - last < S.intervalHours * 3600e3 - 5 * 60e3) return;
  await fetch(process.env.URL + "/.netlify/functions/find-leads-background", {
    method: "POST", headers: { "x-app-password": process.env.APP_PASSWORD || "" },
  });
};

export const config = { schedule: "@hourly" };
