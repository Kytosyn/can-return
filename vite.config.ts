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
        // No runtime route for bts.bcrs.sg: the app is snapshot-only and makes
        // no live return-point requests (docs/ROADMAP.md decision 2).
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
