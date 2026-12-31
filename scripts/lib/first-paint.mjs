// Shared first-paint contract for Can Return?.
//
// The first paint must be the app shell + the barcode scanner only. The tf.js
// classifier bundle (~1.9 MB, plus the ~14 MB MobileNet weights it fetches at
// runtime) and the Leaflet map chunk are on-demand code: they are reachable
// only through dynamic import() and must never be modulepreloaded or script-
// tagged from index.html.
//
// Used by scripts/check-first-paint.mjs (built dist/index.html) and by
// scripts/check-live.mjs (the deployed https://can-return.vercel.app).

/** Chunk file names that must never appear in the first paint. */
export const FORBIDDEN_CHUNK_RE = /(?:^|\/)(?:map|tf)-[^/]+\.(?:m?js)$/;

/** Strip a query string / hash before matching against the chunk pattern. */
export function pathOf(href) {
  return String(href).split("#")[0].split("?")[0];
}

/**
 * Every reference index.html makes the browser load for the first paint:
 * `<link rel="modulepreload" href>` and `<script src>`.
 * Returns [{ kind, href, tag }].
 */
export function collectFirstPaintRefs(html) {
  const refs = [];

  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/\brel\s*=\s*["']?modulepreload\b/i.test(tag)) continue;
    const href = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (href) refs.push({ kind: "modulepreload", href: href[1], tag });
  }

  for (const m of html.matchAll(/<script\b[^>]*>/gi)) {
    const tag = m[0];
    const src = tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    if (src) refs.push({ kind: "script", href: src[1], tag });
  }

  return refs;
}

/** Subset of collectFirstPaintRefs() that violates the contract. */
export function forbiddenFirstPaintRefs(html) {
  return collectFirstPaintRefs(html).filter((r) => FORBIDDEN_CHUNK_RE.test(pathOf(r.href)));
}
