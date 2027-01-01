import { lazy } from "react";
import { createBrowserRouter } from "react-router-dom";
import { Layout } from "./components/ui/Layout";
import { NotFoundPage } from "./pages/NotFoundPage";

/**
 * Client routes. Every path listed here must also appear as a rewrite source in
 * `vercel.json` (only these paths are rewritten to `/index.html`; anything else
 * is a real 404 served by `public/404.html`). `src/router.test.ts` fails if the
 * two lists drift apart.
 *
 * The three leaf pages are code-split. Rollup therefore stops emitting
 * `modulepreload` hints for the TF.js classifier chunk (1.95 MB) and the
 * Leaflet map chunk (150 kB) in `index.html`: the first paint ships the shell
 * (entry chunk + CSS) and each page chunk loads when its route is opened.
 * `NotFoundPage` stays in the entry chunk so an unknown path never needs a
 * second request just to say 404. `Layout` renders the Suspense boundary.
 */
const ScanPage = lazy(() => import("./pages/ScanPage").then((m) => ({ default: m.ScanPage })));
const NearbyPage = lazy(() => import("./pages/NearbyPage").then((m) => ({ default: m.NearbyPage })));
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);

export const router = createBrowserRouter([
  {
    path: "/",
    element: <Layout />,
    children: [
      { index: true, element: <ScanPage /> },
      { path: "nearby", element: <NearbyPage /> },
      { path: "settings", element: <SettingsPage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);
