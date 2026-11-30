import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { hash } from "./lib";

const http = httpRouter();

async function authorized(request: Request) {
  const secret = process.env.TONG_PROJECT_WORKER_TOKEN;
  const header = request.headers.get("Authorization") ?? "";
  if (!secret || secret.length < 40 || header.length > 256) return false;
  const actual = await hash(header);
  const expected = await hash("Bearer " + secret);
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return difference === 0;
}

const json = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

http.route({
  path: "/workshop/claim", method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!(await authorized(request))) return json({ error: "Unauthorized" }, 401);
    const job = await ctx.runMutation(internal.projectStore.claim, { lease: crypto.randomUUID() });
    return json({ job });
  }),
});

http.route({
  path: "/workshop/report", method: "POST",
  handler: httpAction(async (ctx, request) => {
    if (!(await authorized(request))) return json({ error: "Unauthorized" }, 401);
    try {
      const body = await request.text();
      if (body.length > 8192) return json({ error: "Request too large" }, 413);
      const accepted = await ctx.runMutation(internal.projectStore.report, JSON.parse(body));
      return json({ accepted }, accepted ? 200 : 409);
    } catch {
      return json({ error: "Invalid report" }, 400);
    }
  }),
});

export default http;
