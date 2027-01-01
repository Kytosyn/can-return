import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { resolve } from "path";

export default defineConfig({
  // Unit tests (Vitest) cover the app logic and the reports API. The e2e suite
  // (`e2e/*.spec.ts`) runs in Playwright via `npm run test:e2e`, so it is kept
  // out of Vitest's default *.spec.ts match.
  test: {
    include: ["src/**/*.test.ts", "api/**/*.test.ts"],
  },
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["icons/*.png"],
      manifest: false, // we provide our own manifest.json
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,json,wasm}"],
        // The TF.js + MobileNet chunk (1.95 MB) is NOT precached: it is only
        // fetched when the camera starts or the identify tab opens, and is then
        // kept by the CacheFirst runtime route below. That drops the install
        // precache from ~3.9 MiB to ~1.9 MiB while keeping the app shell, the
        // barcode detector wasm (939 kB), the return-point snapshot (304 kB)
        // and the starter registry (19 kB) available offline from the first
        // visit — the parts an offline scan or the Nearby list needs.
        // `src/lib/precache.test.ts` asserts the classifier stays out.
        globIgnores: ["assets/classifier-*.js"],
        // No runtime route for bts.bcrs.sg: the app is snapshot-only and makes
        // no live return-point requests (docs/ROADMAP.md decision 2).
        runtimeCaching: [
          {
            // Classifier chunk, once a camera has actually been used. Same
            // cache-first lifetime as the model files it drives.
            urlPattern: /\/assets\/classifier-[A-Za-z0-9_-]+\.js$/,
            handler: "CacheFirst",
            options: {
              cacheName: "classifier-chunk",
              expiration: { maxEntries: 4, maxAgeSeconds: 30 * 86400 },
            },
          },
          {
            // MobileNet v2 model files fetched by the classifier when the
            // camera starts (packaging-classifier.ts, on demand). Google's
            // public bucket sends CORS
            // `*`, so cross-origin CacheFirst works and the ~14 MB download
            // happens once per browser; later visits run offline.
            urlPattern: /^https:\/\/storage\.googleapis\.com\/tfjs-models\/.*\.(json|bin)$/i,
            handler: "CacheFirst",
            options: {
              cacheName: "mobilenet-model",
              expiration: { maxEntries: 30, maxAgeSeconds: 30 * 86400 },
            },
          },
        ],
      },
    }),
  ],
  build: {
    target: "es2020",
    rollupOptions: {
      output: {
        // Chunk by module id rather than by package name. A named manual chunk
        // also swallows Rollup's CommonJS interop helper, which makes the entry
        // chunk import that chunk (and Vite then modulepreloads it on first
        // paint) — that is how the 1.95 MB TF.js chunk used to end up on the
        // critical path. Only the classifier and the scanner polyfill get a
        // name; Leaflet stays inside the lazy NearbyPage chunk.
        manualChunks(id) {
          // Rollup's CommonJS interop helper (used by the TF.js and Leaflet
          // CommonJS builds). It must live in its own tiny chunk: when it is
          // folded into the classifier chunk, the entry chunk ends up importing
          // that chunk and Vite modulepreloads 1.95 MB on first paint.
          if (id.includes("commonjsHelpers")) return "cjs";
          if (!id.includes("node_modules")) return undefined;
          // @tensorflow/tfjs + @tensorflow-models/mobilenet (~1.96 MB): only
          // reached through the dynamic classifier import (camera start or the
          // identify tab). Excluded from the service-worker precache.
          if (id.includes("@tensorflow")) return "classifier";
          // barcode-detector + zxing-wasm polyfill (43 kB): the scanner polyfill.
          if (id.includes("barcode-detector") || id.includes("zxing-wasm")) return "scanner";
          return undefined;
        },
      },
    },
  },
});
