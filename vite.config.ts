import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { resolve } from "path";

export default defineConfig({
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
    },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      manifest: false, // we provide our own manifest.json
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,json,wasm}"],
        // Keep the install payload to the offline shell. Heavy optional chunks
        // (MobileNet/tf.js classifier, Leaflet map, legacy Mapbox GL, the
        // zxing wasm polyfill and the product-registry seed) are fetched on
        // demand and cached at runtime by the routes below.
        globIgnores: [
          "**/assets/tf-*.js",
          "**/assets/map-*.js",
          "**/assets/mapbox-gl-*.js",
          "**/zxing_reader.wasm",
          "**/bcrs-products.json",
        ],
        // A future large asset must fail the build instead of silently
        // inflating every PWA install (scripts/check-precache.mjs also checks
        // the overall 1.5 MiB precache budget).
        maximumFileSizeToCacheInBytes: 2 * 1024 * 1024,
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/bts\.bcrs\.sg\/.*/i,
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "return-points-api",
              expiration: { maxEntries: 50, maxAgeSeconds: 86400 },
            },
          },
          {
            // MobileNet classifier chunk — needed only when the user opens Identify.
            urlPattern: /\/assets\/tf-[^/]+\.js$/i,
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "classifier-tf",
              expiration: { maxEntries: 4, maxAgeSeconds: 2592000 },
            },
          },
          {
            // Leaflet map chunk — only needed on the Near/Map view.
            urlPattern: /\/assets\/map-[^/]+\.js$/i,
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "map-chunk",
              expiration: { maxEntries: 4, maxAgeSeconds: 2592000 },
            },
          },
          {
            // Legacy Mapbox GL chunk if it ever returns.
            urlPattern: /\/assets\/mapbox-gl-[^/]+\.js$/i,
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "mapbox-gl-chunk",
              expiration: { maxEntries: 4, maxAgeSeconds: 2592000 },
            },
          },
          {
            // zxing wasm barcode polyfill — only fetched when no native BarcodeDetector.
            urlPattern: /\/zxing_reader\.wasm$/i,
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "zxing-wasm",
              expiration: { maxEntries: 2, maxAgeSeconds: 2592000 },
            },
          },
          {
            // Bundled product-registry seed — loaded on demand by registry sync.
            urlPattern: /\/bcrs-products\.json$/i,
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "bcrs-registry-seed",
              expiration: { maxEntries: 2, maxAgeSeconds: 86400 },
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
        // Name the lazily-imported optional chunks explicitly without using
        // manualChunks: manual chunks would also host Rollup's shared CJS
        // helpers, which makes the entry chunk import them eagerly. These
        // chunks stay out of the precache (see workbox.globIgnores above) and
        // are cached at runtime after first use.
        chunkFileNames(chunkInfo) {
          const id = chunkInfo.facadeModuleId ?? "";
          const moduleIds = chunkInfo.moduleIds ?? [];
          const hasModule = (re: RegExp) => moduleIds.some((m) => re.test(m));
          if (
            hasModule(/\/node_modules\/@tensorflow(-models)?\//) ||
            id.includes("/src/lib/classifier/")
          ) {
            return "assets/tf-[hash].js";
          }
          if (hasModule(/\/node_modules\/leaflet\//) || id.includes("/src/components/map/")) {
            return "assets/map-[hash].js";
          }
          if (hasModule(/\/node_modules\/barcode-detector\//) || id.includes("/src/lib/barcode/")) {
            return "assets/scanner-[hash].js";
          }
          return "assets/[name]-[hash].js";
        },
      },
    },
  },
});
