import type { Env } from "./env";
import { handleApi } from "./api";
import { withConfig } from "./config";

export { PokerTable } from "./table";

const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(self), geolocation=()",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob: data:; connect-src 'self' wss: ws: https://rahorgroup.com; font-src 'self'; frame-ancestors 'none'; base-uri 'self'",
};

function withHeaders(res: Response): Response {
  if (res.status === 101) return res;
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  if (new URL("https://x").protocol === "https:") out.headers.set("Strict-Transport-Security", "max-age=31536000");
  return out;
}

export default {
  async fetch(req: Request, rawEnv: Env): Promise<Response> {
    const env = await withConfig(rawEnv);
    if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
      return new Response("SESSION_SECRET não configurado", { status: 500 });
    }
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) return withHeaders(await handleApi(req, env));
    return withHeaders(await env.ASSETS.fetch(req));
  },
} satisfies ExportedHandler<Env>;
