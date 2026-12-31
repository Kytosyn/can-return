import { useState } from "react";
import { useTranslation } from "react-i18next";
import { checkMarkVerdict, parseVolumeMl } from "../../lib/eligibility/mark-verdict";
import type { Material } from "../../lib/eligibility/types";
import type { PackagingMaterial } from "../../lib/classifier/types";
import { BCRS_MAX_ML, BCRS_MIN_ML } from "../../lib/eligibility/matcher";
import { useAppStore } from "../../store";

const MATERIALS: Material[] = [
  "pet",
  "pp",
  "hdpe",
  "ldpe",
  "other_plastic",
  "aluminium",
  "steel",
  "glass",
  "carton",
  "pouch",
  "other",
];

/** Classifier hint → Material (the classifier only emits a subset of the materials). */
function hintToMaterial(hint: PackagingMaterial | null | undefined): Material | null {
  if (!hint) return null;
  return hint;
}

const verdictStyles = {
  eligible: { bg: "bg-green-950", border: "border-green-800", icon: "✅", color: "text-green-400", title: "eligibility.eligible" },
  not_eligible: { bg: "bg-red-950", border: "border-red-800", icon: "❌", color: "text-red-400", title: "eligibility.notEligible" },
  uncertain: { bg: "bg-amber-950", border: "border-amber-800", icon: "⚠️", color: "text-amber-400", title: "eligibility.uncertain" },
} as const;

interface Props {
  onFindNearby: () => void;
  onScanBarcode: () => void;
}

/**
 * Deposit-mark → eligibility verdict card.
 *
 * The verdict is computed by the pure `checkMarkVerdict()` from:
 *   - the user's explicit confirmation that the container carries the 10¢
 *     "SG Return" Deposit Mark,
 *   - the material and volume the user set (material prefilled from the
 *     on-device image guess where one exists, and labelled as a guess),
 *   - the local BCRS rules (plastic/metal, 150 ml – 3 L).
 * It is NOT a product-registry lookup, and the detector's own "detected" flag
 * stays a suggestion — only the user's tick can mark a container eligible.
 */
export function MarkVerdictCard({ onFindNearby, onScanBarcode }: Props) {
  const { t } = useTranslation();
  const lastDepositMark = useAppStore((s) => s.lastDepositMark);
  const lastClassification = useAppStore((s) => s.lastClassification);
  const markConfirmed = useAppStore((s) => s.markConfirmed);
  const confirmMark = useAppStore((s) => s.confirmMark);
  const clearMarkConfirmation = useAppStore((s) => s.clearMarkConfirmation);

  const [material, setMaterial] = useState<Material | null>(() =>
    hintToMaterial(lastClassification?.materialHint),
  );
  const [materialIsGuess, setMaterialIsGuess] = useState<boolean>(
    () => hintToMaterial(lastClassification?.materialHint) !== null,
  );
  const [volumeRaw, setVolumeRaw] = useState("");

  const volumeMl = parseVolumeMl(volumeRaw);
  const verdict = checkMarkVerdict({ markConfirmed, material, volumeMl });
  const style = verdictStyles[verdict.verdict];
  const code = verdict.code ?? "mark_not_confirmed";

  const candidatePct = lastDepositMark ? Math.round(lastDepositMark.confidence * 100) : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="text-center">
        <h2 className="text-lg font-bold text-white">{t("markVerdict.heading")}</h2>
        <p className="text-sm text-gray-400 mt-1">{t("markVerdict.intro")}</p>
      </div>

      {/* Detector candidate — a suggestion only, never the verdict */}
      <div className="bg-gray-900 border border-gray-800 rounded-xl p-3 text-xs">
        {lastDepositMark === null ? (
          <p className="text-gray-400">{t("markVerdict.candidateNone")}</p>
        ) : lastDepositMark.detected ? (
          <p className="text-green-300">
            {t("markVerdict.candidateFound", { pct: candidatePct })}
          </p>
        ) : (
          <p className="text-gray-400">{t("markVerdict.candidateNotFound")}</p>
        )}
        <p className="text-amber-300/90 mt-1 leading-tight">
          {t("markVerdict.detectorCaveat")}
        </p>
      </div>

      {/* Explicit user confirmation of the mark */}
      <label className="flex items-start gap-3 bg-gray-900 border border-gray-800 rounded-xl p-4 cursor-pointer">
        <input
          type="checkbox"
          checked={markConfirmed}
          onChange={(e) => (e.target.checked ? confirmMark() : clearMarkConfirmation())}
          className="mt-0.5 h-4 w-4 accent-green-500"
        />
        <span>
          <span className="block text-sm font-medium text-gray-100">{t("markVerdict.confirmLabel")}</span>
          <span className="block text-xs text-gray-400 mt-0.5">{t("markVerdict.confirmHint")}</span>
        </span>
      </label>

      {/* Material — user-editable, prefilled from the image guess when one exists */}
      <div className="bg-gray-900 border border-gray-800 rounded-xl p-4 space-y-3">
        <div>
          <label htmlFor="mark-material" className="block text-sm font-medium text-gray-300 mb-1">
            {t("markVerdict.materialLabel")}
          </label>
          <select
            id="mark-material"
            value={material ?? ""}
            onChange={(e) => {
              setMaterial((e.target.value || null) as Material | null);
              setMaterialIsGuess(false);
            }}
            className="w-full px-3 py-2.5 bg-gray-800 border border-gray-700 text-gray-100 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-brand-500"
          >
            <option value="">{t("markVerdict.materialUnknown")}</option>
            {MATERIALS.map((m) => (
              <option key={m} value={m}>
                {t(`markVerdict.material.${m}`)}
              </option>
            ))}
          </select>
          {materialIsGuess && material && (
            <p className="text-xs text-amber-300 mt-1.5">
              {t("markVerdict.materialGuess")}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="mark-volume" className="block text-sm font-medium text-gray-300 mb-1">
            {t("markVerdict.volumeLabel")}
          </label>
          <input
            id="mark-volume"
            type="text"
            inputMode="decimal"
            value={volumeRaw}
            onChange={(e) => setVolumeRaw(e.target.value)}
            placeholder={t("markVerdict.volumePlaceholder")}
            className="w-full px-3 py-2.5 bg-gray-800 border border-gray-700 text-gray-100 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-brand-500 placeholder:text-gray-500"
          />
          <p className="text-xs text-gray-500 mt-1.5">
            {t("markVerdict.volumeHint", { min: BCRS_MIN_ML, max: BCRS_MAX_ML })}
          </p>
        </div>
      </div>

      {/* Verdict */}
      <div className={`${style.bg} ${style.border} border rounded-2xl p-5 text-center`}>
        <span className="text-4xl block mb-2">{style.icon}</span>
        <h2 className={`text-lg font-bold ${style.color}`}>{t(style.title)}</h2>
        <p className="text-sm text-gray-300 mt-2">
          {t(`markVerdict.reason.${code}`, {
            defaultValue: verdict.reason,
            material: material ? t(`markVerdict.material.${material}`) : "",
            volume: volumeMl ?? "",
          })}
        </p>
        {verdict.code === "user_confirmed_mark" && (
          <p className="text-xs text-gray-500 mt-3">{t("markVerdict.provenance")}</p>
        )}
      </div>

      {/* Honest provenance: user confirmation + local rules, not a registry */}
      <div className="bg-blue-950 border border-blue-800 rounded-2xl p-4 text-xs text-blue-300 space-y-1.5">
        <p className="font-semibold">{t("markVerdict.notFromRegistry")}</p>
        <p>{t("markVerdict.provenance")}</p>
      </div>

      {verdict.verdict === "eligible" && (
        <div className="bg-blue-950 border border-blue-800 rounded-2xl p-4">
          <h3 className="font-semibold text-blue-300 mb-2">{t("eligibility.howToRedeem")}</h3>
          <ul className="text-sm text-blue-300 space-y-1.5">
            <li><strong>{t("eligibility.paylah")}</strong> {t("eligibility.paylahSteps")}</li>
            <li><strong>{t("eligibility.ezlink")}</strong> {t("eligibility.ezlinkSteps")}</li>
            <li className="text-xs text-blue-400 mt-2">{t("eligibility.noPayment")}</li>
          </ul>
        </div>
      )}

      <div className="flex gap-3">
        <button
          onClick={onScanBarcode}
          className="flex-1 py-3 rounded-xl border border-gray-700 text-gray-300 font-medium active:bg-gray-800"
        >
          {t("markVerdict.scanBarcode")}
        </button>
        {verdict.verdict !== "not_eligible" && (
          <button
            onClick={onFindNearby}
            className="flex-1 py-3 rounded-xl bg-brand-600 text-white font-medium active:bg-brand-700"
          >
            {t("eligibility.findReturnPoints")}
          </button>
        )}
      </div>
    </div>
  );
}
