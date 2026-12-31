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
      includeAssets: ["icons/*.png"],
      manifest: false, // we provide our own manifest.json
      workbox: {
        globPatterns: ["**/*.{js,css,html,svg,png,json,wasm}"],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/bts\.bcrs\.sg\/.*/i,
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "return-points-api",
              expiration: { maxEntries: 50, maxAgeSeconds: 86400 },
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
        // Function form on purpose: it lets the shared CJS interop helper
        // (see below) be pinned to its own tiny chunk. With the object form
        // Rollup parked that helper inside the tf chunk (tf.js has CJS deps:
        // seedrandom / long), which made the entry chunk statically import
        // tf-*.js and therefore modulepreload ~1.9 MB on first paint.
        manualChunks(id) {
          if (id.includes("/node_modules/@tensorflow/") || id.includes("/node_modules/@tensorflow-models/")) {
            return "tf";
          }
          if (id.includes("/node_modules/leaflet/")) return "map";
          if (id.includes("/node_modules/barcode-detector/") || id.includes("/node_modules/zxing-wasm/")) {
            return "scanner";
          }
          // Rollup's shared CJS interop helper is imported by both the entry
          // chunk (react is CJS) and the tf chunk (seedrandom/long are CJS).
          // Left unassigned, Rollup parked it inside the tf chunk and the
          // entry chunk ended up statically importing tf-*.js. Keep it in its
          // own tiny chunk so tf-*.js stays dynamic-only.
          if (id === "\0commonjsHelpers.js" || id.endsWith("/commonjsHelpers.js")) {
            return "cjs-helpers";
          }
          return undefined;
        },
      },
    },
  },
});
