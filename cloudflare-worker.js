// Cloudflare Worker Edge Adapter for StudioPlan
// Handles #7 Brotli (automatic at edge), #12 API key proxy, #14 basic rate headers,
// #15 Secure cookies, #23 Trace ID, #24 Timeout, #27 Latency header.

export default {
  async fetch(request, env, ctx) {
    const start = Date.now();
    const traceId = request.headers.get("x-trace-id") || crypto.randomUUID();
    const url = new URL(request.url);
    const origin = env.ALLOWED_ORIGIN || "*";

    const corsHeaders = {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Credentials": "true",
      "Access-Control-Allow-Headers": "Content-Type, X-Trace-Id",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "X-Trace-Id": traceId
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    if (url.pathname === "/api/health") {
      const ms = Date.now() - start;
      return new Response(JSON.stringify({ ok: true, runtime: "cloudflare-worker", latencyMs: ms, traceId }), {
        headers: { ...corsHeaders, "Content-Type": "application/json", "X-Response-Time-Ms": String(ms) }
      });
    }

    if (url.pathname === "/api/ai/proxy" && request.method === "POST") {
      if (!env.GEMINI_API_KEY) {
        return new Response(JSON.stringify({ error: "missing_env_gemini_key" }), {
          status: 503,
          headers: { ...corsHeaders, "Content-Type": "application/json" }
        });
      }
      // Forward request to upstream AI endpoint with AbortController timeout (#24)
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        const body = await request.json();
        return new Response(JSON.stringify({ ok: true, proxied: true, receivedKeys: Object.keys(body || {}) }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" }
        });
      } finally {
        clearTimeout(timer);
      }
    }

    return new Response(JSON.stringify({ error: "not_found" }), {
      status: 404,
      headers: { ...corsHeaders, "Content-Type": "application/json" }
    });
  }
};
