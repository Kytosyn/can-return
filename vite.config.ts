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
        // No runtime route for bts.bcrs.sg: the app is snapshot-only and makes
        // no live return-point requests (docs/ROADMAP.md decision 2).
        runtimeCaching: [
          {
            // MobileNet v2 model files fetched by the classifier on scan-screen
            // mount (packaging-classifier.ts). Google's public bucket sends CORS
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
        manualChunks: {
          scanner: ["barcode-detector"],
          map: ["leaflet"],
          tf: ["@tensorflow/tfjs", "@tensorflow-models/mobilenet"],
        },
      },
    },
  },
});
