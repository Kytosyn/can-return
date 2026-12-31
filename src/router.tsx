import { lazy, Suspense, type ReactNode } from "react";
import { createBrowserRouter } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Layout } from "./components/ui/Layout";
import { ScanPage } from "./pages/ScanPage";

// Route-level code splitting: a barcode check needs neither the Leaflet map
// (NearbyPage -> ReturnPointMap) nor the settings screen, so those routes are
// lazy chunks that stay out of the initial modulepreload set.
// Guarded by scripts/check-first-paint.mjs.
const NearbyPage = lazy(() =>
  import("./pages/NearbyPage").then((m) => ({ default: m.NearbyPage })),
);
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);

function RouteFallback() {
  const { t } = useTranslation();
  return (
    <div className="px-4 pt-6 text-center text-sm text-gray-400" role="status" aria-live="polite">
      {t("app.loading", { defaultValue: "Loading…" })}
    </div>
  );
}

// ScanPage stays eager: it is the first paint and the only route a barcode
// check needs.
const withSuspense = (node: ReactNode) => (
  <Suspense fallback={<RouteFallback />}>{node}</Suspense>
);

export const router = createBrowserRouter([
  {
    path: "/",
    element: <Layout />,
    children: [
      { index: true, element: <ScanPage /> },
      { path: "nearby", element: withSuspense(<NearbyPage />) },
      { path: "settings", element: withSuspense(<SettingsPage />) },
    ],
  },
]);
