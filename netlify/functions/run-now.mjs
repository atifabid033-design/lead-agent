import { authed } from "../lib/shared.mjs";

export default async (req) => {
  if (!authed(req)) return new Response("unauthorized", { status: 401 });
  await fetch(new URL("/.netlify/functions/find-leads-background", req.url), {
    method: "POST", headers: { "x-app-password": process.env.APP_PASSWORD || "" },
  });
  return Response.json({ started: true });
};
