import { handleCloudApi, type CloudApiEnv } from "./api";
import { assertCloudAccess, assertCloudOrigin, type AccessEnv } from "./auth";
import { errorResponse } from "@voice-clone/shared/errors";

export interface CloudEnv extends CloudApiEnv, AccessEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const securityHeaders = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
};

export default {
  async fetch(request: Request, env: CloudEnv): Promise<Response> {
    let response: Response;
    try {
      assertCloudOrigin(request, env);
      await assertCloudAccess(request, env);
      response = new URL(request.url).pathname.startsWith("/api/")
        ? await handleCloudApi(request, env)
        : await env.ASSETS.fetch(request);
    } catch (error) {
      response = errorResponse(error);
    }
    const secured = new Response(response.body, response);
    for (const [name, value] of Object.entries(securityHeaders)) secured.headers.set(name, value);
    // All assets contain a private workbench, so browsers must not reuse them after logout.
    if (!new URL(request.url).pathname.startsWith("/assets/")) secured.headers.set("Cache-Control", "no-store");
    return secured;
  },
};
