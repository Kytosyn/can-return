import { useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";

/**
 * In-app 404 for paths that are not app routes.
 *
 * Two layers cover unknown URLs:
 *  - On Vercel, `vercel.json` only rewrites the routes listed in
 *    `src/router.tsx` to `/index.html`, so an unknown URL never reaches the app
 *    and is answered by `public/404.html` with HTTP 404.
 *  - Inside the app (client-side navigation, the service worker's navigation
 *    fallback, `vite preview`) the router's catch-all renders this page, which
 *    marks the document `noindex` while it is mounted so a soft 404 is never
 *    indexed as a real page.
 */
export function NotFoundPage() {
  const { t } = useTranslation();
  const { pathname } = useLocation();

  useEffect(() => {
    const previousTitle = document.title;
    document.title = t("notFound.title") + " — " + t("app.name");
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex";
    meta.dataset.notFound = "true";
    document.head.appendChild(meta);
    return () => {
      meta.remove();
      document.title = previousTitle;
    };
  }, [t, pathname]);

  return (
    <section className="px-4 pt-16 text-center" data-testid="not-found">
      <p className="text-5xl font-bold text-brand-400">404</p>
      <h1 className="mt-3 text-xl font-semibold">{t("notFound.title")}</h1>
      <p className="mt-2 text-sm text-gray-400">{t("notFound.body")}</p>
      <Link
        to="/"
        className="mt-6 inline-block rounded-xl bg-brand-500 px-5 py-3 text-sm font-semibold text-gray-950"
      >
        {t("notFound.home")}
      </Link>
    </section>
  );
}
