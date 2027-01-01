import { createBrowserRouter } from "react-router-dom";
import { Layout } from "./components/ui/Layout";
import { ScanPage } from "./pages/ScanPage";
import { NearbyPage } from "./pages/NearbyPage";
import { SettingsPage } from "./pages/SettingsPage";
import { NotFoundPage } from "./pages/NotFoundPage";

/**
 * Client routes. Every path listed here must also appear as a rewrite source in
 * `vercel.json` (only these paths are rewritten to `/index.html`; anything else
 * is a real 404 served by `public/404.html`). `src/router.test.ts` fails if the
 * two lists drift apart.
 */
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
