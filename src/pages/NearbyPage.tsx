import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../store";
import { ReturnPointMap } from "../components/map/ReturnPointMap";
import { ReportForm } from "../components/reports/ReportForm";
import {
  getCurrentPosition,
  statusKey,
  formatSnapshotDate,
  snapshotAgeDays,
} from "../lib/return-points/service";
import { Button } from "../components/ui/Button";

export function NearbyPage() {
  const { t, i18n } = useTranslation();
  const {
    nearbyPoints, returnPointsCache, userPosition,
    fetchReturnPoints, setUserPosition, searchByPostal,
  } = useAppStore();

  const [postalInput, setPostalInput] = useState("");
  const [locationError, setLocationError] = useState<string | null>(null);
  const [showPermissionHint, setShowPermissionHint] = useState(false);
  const [reportTarget, setReportTarget] = useState<{ id: string; name: string } | null>(null);
  const [showReportPicker, setShowReportPicker] = useState(false);
  const [reportSearch, setReportSearch] = useState("");
  const [showAll, setShowAll] = useState(false);

  useEffect(() => { fetchReturnPoints().catch(() => {}); }, [fetchReturnPoints]);

  // Global callback for popup "Report Issue" button
  useEffect(() => {
    (window as any).__reportRvm = (rvmId: string, rvmName: string) => {
      setReportTarget({ id: rvmId, name: decodeURIComponent(rvmName) });
      setShowReportPicker(false);
    };
    return () => { delete (window as any).__reportRvm; };
  }, []);

  const confirmLocation = async () => {
    setShowPermissionHint(false);
    setLocationError(null);
    try {
      const pos = await getCurrentPosition();
      setUserPosition(pos);
    } catch (err: any) {
      setLocationError(err.code === 1 ? t("nearby.locationDenied") : t("nearby.locationError"));
    }
  };

  const handlePostalSearch = () => {
    if (/^\d{6}$/.test(postalInput)) searchByPostal(postalInput);
  };

  const handleReportSelect = (id: string, name: string) => {
    setReportTarget({ id, name });
    setShowReportPicker(false);
    setReportSearch("");
  };

  const filteredForReport = nearbyPoints.filter((p) =>
    !reportSearch || p.name.toLowerCase().includes(reportSearch.toLowerCase()) || p.address.toLowerCase().includes(reportSearch.toLowerCase())
  );

  // Badge styling per i18n key returned by statusKey(). Unknown statuses get a
  // neutral grey badge — never the green "Online" one.
  const statusStyles: Record<string, { bg: string; text: string }> = {
    statusOnline: { bg: "bg-green-900", text: "text-green-300" },
    statusFull: { bg: "bg-amber-900", text: "text-amber-300" },
    statusError: { bg: "bg-red-900", text: "text-red-300" },
    statusOffline: { bg: "bg-gray-800", text: "text-gray-400" },
    statusMaintenance: { bg: "bg-gray-800", text: "text-gray-400" },
    statusUnknown: { bg: "bg-gray-800", text: "text-gray-400" },
  };

  // The snapshot's own capture date (never "now") and how old it is.
  const snapshotDate = returnPointsCache?.dataAsOf
    ? formatSnapshotDate(returnPointsCache.dataAsOf, i18n.resolvedLanguage || i18n.language)
    : null;
  const snapshotAge = returnPointsCache?.dataAsOf
    ? snapshotAgeDays(returnPointsCache.dataAsOf)
    : null;

  return (
    <div className="px-4 pt-6 space-y-4 pb-4">
      <div>
        <h1 className="text-2xl font-bold text-ink">{t("nearby.title")}</h1>
        <p className="text-sm text-gray-400 mt-1">{t("nearby.subtitle")}</p>
      </div>

      {showPermissionHint && (
        <div className="bg-blue-950 border border-blue-800 rounded-xl p-4 text-sm">
          <p className="text-blue-300 font-medium mb-1">{t("nearby.locationAccess")}</p>
          <p className="text-blue-400 text-xs mb-3">{t("nearby.locationExplanation")}</p>
          <div className="flex gap-2">
            <Button size="sm" onClick={confirmLocation}>{t("nearby.allow")}</Button>
            <Button size="sm" variant="ghost" onClick={() => setShowPermissionHint(false)}>{t("nearby.cancel")}</Button>
          </div>
        </div>
      )}

      <div className="flex gap-2">
        <Button variant="secondary" size="sm" onClick={() => setShowPermissionHint(true)} disabled={showPermissionHint}>
          {t("nearby.useMyLocation")}
        </Button>
        <span className="text-muted text-sm self-center">{t("nearby.or")}</span>
        <div className="flex gap-1 flex-1">
          <input type="text" inputMode="numeric" placeholder={t("nearby.postalCode")} aria-label={t("nearby.postalCode")} value={postalInput}
            onChange={(e) => setPostalInput(e.target.value.replace(/\D/g, "").slice(0, 6))}
            className="flex-1 px-3 py-1.5 bg-gray-800 border border-control text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 placeholder:text-muted" />
          <Button size="sm" variant="ghost" onClick={handlePostalSearch} disabled={postalInput.length !== 6}>{t("nearby.go")}</Button>
        </div>
      </div>

      {locationError && (
        <p role="alert" className="text-red-400 text-xs">
          {locationError}
        </p>
      )}

      {/* Report form overlay */}
      {reportTarget && (
        <ReportForm
          rvmId={reportTarget.id}
          rvmName={reportTarget.name}
          onSubmitted={() => setReportTarget(null)}
          onCancel={() => setReportTarget(null)}
        />
      )}

      {/* Report picker bottom sheet */}
      {showReportPicker && (
        <div className="bg-gray-800 border border-control rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-ink font-semibold text-sm">{t("nearby.reportSheetTitle")}</h3>
            <button
              type="button"
              aria-label={t("nearby.close")}
              onClick={() => { setShowReportPicker(false); setReportSearch(""); }}
              className="min-h-[44px] min-w-[44px] rounded-lg text-gray-400 hover:text-ink text-sm"
            >
              ✕
            </button>
          </div>
          <input
            type="text"
            placeholder={t("nearby.reportSearchPlaceholder")}
            aria-label={t("nearby.reportSearchPlaceholder")}
            value={reportSearch}
            onChange={(e) => setReportSearch(e.target.value)}
            className="w-full px-3 py-2 bg-gray-900 border border-control text-gray-100 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 placeholder:text-muted"
            autoFocus
          />
          <div className="max-h-60 overflow-y-auto space-y-1">
            {filteredForReport.slice(0, 20).map((p) => (
              <button
                key={p.id}
                onClick={() => handleReportSelect(p.id, p.name)}
                className="w-full text-left px-3 py-2 rounded-lg text-sm text-gray-300 hover:bg-gray-700 active:bg-gray-600 transition-colors"
              >
                <p className="font-medium text-ink text-xs">{p.name}</p>
                <p className="text-muted text-xs">{p.address}</p>
              </button>
            ))}
            {filteredForReport.length === 0 && (
              <p className="text-muted text-xs text-center py-2">{t("nearby.noMachines")}</p>
            )}
          </div>
        </div>
      )}

      <ReturnPointMap points={nearbyPoints} userPosition={userPosition} />

      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-gray-300">
          {userPosition ? t("nearby.sortedByDistance") : postalInput ? t("nearby.resultsNear", { postal: postalInput }) : t("nearby.allReturnPoints")}
        </h2>

        {snapshotDate && (
          <p className="text-xs text-muted" data-testid="snapshot-date">
            {t("nearby.dataFrom", { date: snapshotDate })}
            {snapshotAge !== null && <> · {t("nearby.daysOld", { count: snapshotAge })}</>}
          </p>
        )}

        {returnPointsCache?.source === "snapshot" && snapshotDate && nearbyPoints.length > 0 && (
          <p className="text-xs text-amber-400" role="status">{t("nearby.dataStale", { date: snapshotDate })}</p>
        )}

        {nearbyPoints.length === 0 && !returnPointsCache && (
          <p className="text-muted text-sm">{t("nearby.loading")}</p>
        )}

        {returnPointsCache && returnPointsCache.points.length === 0 && (
          <div className="bg-gray-800 border border-control rounded-xl p-4 space-y-2" role="alert">
            <p className="text-sm text-gray-200">{t("nearby.loadFailed")}</p>
            <Button size="sm" variant="secondary" onClick={() => { fetchReturnPoints().catch(() => {}); }}>
              {t("nearby.retry")}
            </Button>
          </div>
        )}

        {nearbyPoints.length > 0 && (
          <p className="text-xs text-muted">{t("nearby.pointsFound", { count: nearbyPoints.length })}</p>
        )}

        {nearbyPoints.slice(0, showAll ? nearbyPoints.length : 50).map((p) => {
          const key = statusKey(p.status);
          const st = statusStyles[key] ?? statusStyles.statusUnknown;
          return (
            <div key={p.id} className="border border-gray-800 rounded-xl p-3 space-y-1.5 hover:border-gray-700 transition-colors">
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-medium text-sm text-ink leading-tight">{p.name}</h3>
                <span className={`text-xs ${st.bg} ${st.text} px-2 py-0.5 rounded-full whitespace-nowrap flex-shrink-0`}>
                  {t(`nearby.${key}`)}
                </span>
              </div>
              <p className="text-xs text-gray-400">{p.address}</p>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3 text-xs text-muted flex-wrap">
                  {p.operatingHours && <span>{p.operatingHours}</span>}
                  {p.distanceKm !== undefined && (
                    <span className="text-gray-400">
                      {p.distanceKm < 1 ? `${Math.round(p.distanceKm * 1000)}m` : `${p.distanceKm.toFixed(1)}km`}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setReportTarget({ id: p.id, name: p.name })}
                  aria-label={t("nearby.reportOne", { name: p.name })}
                  className="min-h-[44px] text-xs text-muted hover:text-red-400 active:text-red-300 transition-colors px-2 py-1 rounded-lg hover:bg-gray-800"
                >
                  ⚠️ {t("nearby.report")}
                </button>
              </div>
            </div>
          );
        })}

        {!showAll && nearbyPoints.length > 50 && (
          <Button variant="secondary" size="sm" className="w-full" onClick={() => setShowAll(true)}>
            {t("nearby.showAll", { count: nearbyPoints.length })}
          </Button>
        )}

        <p className="text-[11px] text-muted leading-snug pt-1">{t("nearby.attribution")}</p>
      </div>

      {/* Floating report button */}
      {!showReportPicker && !reportTarget && (
        <button
          onClick={() => setShowReportPicker(true)}
          className="fixed bottom-24 right-4 z-50 bg-red-600 hover:bg-red-700 active:bg-red-700 text-white w-14 h-14 rounded-full shadow-lg shadow-red-900/30 flex items-center justify-center text-xl transition-colors"
          aria-label={t("nearby.reportIssue")}
        >
          ⚠️
        </button>
      )}
    </div>
  );
}
