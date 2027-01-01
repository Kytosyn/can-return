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
        manualChunks: {
          scanner: ["barcode-detector"],
          map: ["leaflet"],
          tf: ["@tensorflow/tfjs", "@tensorflow-models/mobilenet"],
        },
      },
    },
  },
});
