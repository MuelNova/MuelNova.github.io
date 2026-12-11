const CLI_UA = /^(curl|Wget|HTTPie|fetch|aria2|PowerShell|Microsoft BITS)/i;

function wantsText({ headers }) {
  const accept = headers.get("accept") || "";
  return CLI_UA.test(headers.get("user-agent") || "")
    || (accept.includes("text/plain") && !accept.includes("text/html"));
}

async function serveCV(env, request, pathname) {
  const url = new URL(request.url);
  url.pathname = pathname;
  const asset = await env.ASSETS.fetch(new Request(url, request));
  // A missing CV can otherwise receive the SPA's successful HTML fallback.
  if (asset.ok && asset.headers.get("content-type")?.includes("text/html")) {
    await asset.body?.cancel();
    return new Response(null, { status: 404 });
  }
  if (!asset.ok && asset.status !== 304) return asset;

  const response = new Response(asset.body, asset);
  const type = pathname === "/cv.md" ? "text/markdown" : "text/plain";
  response.headers.set("Content-Type", type + "; charset=utf-8");
  response.headers.set("Cache-Control", "public, max-age=300");
  return response;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (path === "/") {
      const asset = wantsText(request)
        ? await serveCV(env, request, "/cv.txt")
        : await env.ASSETS.fetch(request);
      const response = new Response(asset.body, asset);
      if (response.headers.get("Vary") !== "*") {
        response.headers.append("Vary", "Accept, User-Agent");
      }
      return response;
    }
    if (path === "/pdf") return Response.redirect(new URL("/cv.pdf", url), 302);
    if (path === "/cv" || path === "/cv.txt") return serveCV(env, request, "/cv.txt");
    if (path === "/cv.md") return serveCV(env, request, "/cv.md");
    return env.ASSETS.fetch(request);
  },
};
