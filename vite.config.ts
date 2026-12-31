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
        // The replaceable product registry must NOT be precached: a precache
        // route answers before the network, so a bumped /bcrs-products.json
        // would never reach an installed PWA. The seed ships inside the JS
        // bundle (getSeedDatabase()), so offline first-run does not need the
        // file; it is served through the NetworkFirst route below instead.
        globIgnores: ["bcrs-products.json"],
        runtimeCaching: [
          {
            urlPattern: /\/bcrs-products\.json$/,
            handler: "NetworkFirst",
            options: {
              cacheName: "bcrs-registry",
              networkTimeoutSeconds: 3,
              expiration: { maxEntries: 1, maxAgeSeconds: 86400 },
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
