import { describe, expect, it } from "vitest";
import i18next from "i18next";
import en from "../../i18n/locales/en.json";
import zh from "../../i18n/locales/zh.json";
import ms from "../../i18n/locales/ms.json";
import ta from "../../i18n/locales/ta.json";
import { checkEligibility } from "./matcher";
import {
  ELIGIBILITY_CODES,
  UNKNOWN_REASON_KEY,
  eligibilityReasonMessage,
  materialKey,
  reasonKey,
  reasonParams,
  volumeRange,
} from "./copy";
import type { Translate } from "./copy";
import type { DepositMarkEntry, EligibilityDatabase, EligibilityResult, Material } from "./types";

const LOCALES = ["en", "zh", "ms", "ta"] as const;
type Locale = (typeof LOCALES)[number];

const RESOURCES: Record<Locale, { translation: Record<string, unknown> }> = {
  en: { translation: en },
  zh: { translation: zh },
  ms: { translation: ms },
  ta: { translation: ta },
};

/** A sync i18next instance per locale, mirroring src/i18n/index.ts options. */
function translator(locale: Locale): Translate {
  const inst = i18next.createInstance();
  inst.init({
    lng: locale,
    fallbackLng: "en",
    resources: RESOURCES,
    interpolation: { escapeValue: false },
    initImmediate: false,
  });
  return (key, options) => String(inst.t(key, options as Record<string, unknown>));
}

function flatValues(obj: Record<string, unknown>, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      Object.assign(out, flatValues(value as Record<string, unknown>, path));
    } else {
      out[path] = String(value);
    }
  }
  return out;
}

const VALUES: Record<Locale, Record<string, string>> = Object.fromEntries(
  LOCALES.map((locale) => [locale, flatValues(RESOURCES[locale].translation as Record<string, unknown>)]),
) as Record<Locale, Record<string, string>>;

const NOW = new Date("2027-01-01T00:00:00+08:00");
const TRANSITION = new Date("2026-08-15T00:00:00+08:00");

function ean13(base12: string): string {
  const sum = base12
    .split("")
    .map(Number)
    .reduce((acc, d, i) => acc + d * (i % 2 === 0 ? 1 : 3), 0);
  return base12 + String((10 - (sum % 10)) % 10);
}

function db(entries: DepositMarkEntry[]): EligibilityDatabase {
  return { version: 2, lastSynced: null, source: "test", entries };
}

const ENTRIES: Record<string, DepositMarkEntry> = {
  eligible: { barcode: ean13("957501000010"), material: "pet", volumeMl: 500, hasDepositMark: true, productName: "Test Water 500" },
  noName: { barcode: ean13("957501000011"), material: "pet", volumeMl: 500, hasDepositMark: true },
  glass: { barcode: ean13("957501000012"), material: "glass", volumeMl: 500, hasDepositMark: true, productName: "Glass Juice" },
  big: { barcode: ean13("957501000013"), material: "pet", volumeMl: 3500, hasDepositMark: true, productName: "Big Water" },
  noMark: { barcode: ean13("957501000014"), material: "pp", volumeMl: 500, hasDepositMark: false, productName: "No Mark Bottle" },
};

/** One real checkEligibility result per EligibilityCode. */
const RESULTS: Record<string, EligibilityResult> = {
  eligible: checkEligibility(ENTRIES.eligible.barcode, db([ENTRIES.eligible]), NOW),
  excluded_material: checkEligibility(ENTRIES.glass.barcode, db([ENTRIES.glass]), NOW),
  excluded_size: checkEligibility(ENTRIES.big.barcode, db([ENTRIES.big]), NOW),
  registered_no_mark: checkEligibility(ENTRIES.noMark.barcode, db([ENTRIES.noMark]), NOW),
  registered_no_mark_transition: checkEligibility(ENTRIES.noMark.barcode, db([ENTRIES.noMark]), TRANSITION),
  not_in_registry: checkEligibility(ean13("957501999999"), db([ENTRIES.eligible]), NOW),
  no_registry: checkEligibility(ENTRIES.eligible.barcode, db([]), NOW),
  invalid_barcode: checkEligibility("12345", db([ENTRIES.eligible]), NOW),
};

describe("eligibility reason codes → i18n keys", () => {
  it("maps all 8 EligibilityCodes to eligibility.codes.<code>", () => {
    expect([...ELIGIBILITY_CODES].sort()).toEqual(Object.keys(RESULTS).sort());
    for (const code of ELIGIBILITY_CODES) {
      expect(reasonKey(code)).toBe(`eligibility.codes.${code}`);
    }
  });

  it("returns null for unknown or missing codes so the caller falls back to reason", () => {
    expect(reasonKey("future_code")).toBeNull();
    expect(reasonKey("")).toBeNull();
    expect(reasonKey(undefined)).toBeNull();
  });

  it.each([...ELIGIBILITY_CODES, "unknown"])("has a non-empty %s key in all four locales", (code) => {
    for (const locale of LOCALES) {
      const value = VALUES[locale][`eligibility.codes.${code}`];
      expect(value, `${locale} eligibility.codes.${code}`).toBeTypeOf("string");
      expect(value.trim(), `${locale} eligibility.codes.${code}`).not.toBe("");
    }
  });

  it("has a translated label for every Material in all four locales", () => {
    const materials: Material[] = ["pet", "pp", "hdpe", "ldpe", "other_plastic", "aluminium", "steel", "glass", "carton", "pouch", "other"];
    for (const material of materials) {
      for (const locale of LOCALES) {
        const value = VALUES[locale][materialKey(material)];
        expect(value, `${locale} ${materialKey(material)}`).toBeTypeOf("string");
        expect(value.trim(), `${locale} ${materialKey(material)}`).not.toBe("");
      }
    }
  });

  it("every code produces a real result with that code and a non-localised reason", () => {
    for (const code of ELIGIBILITY_CODES) {
      const result = RESULTS[code];
      expect(result.code, code).toBe(code);
      expect(result.reason, code).toMatch(/[A-Za-z]/);
      expect(result.registryCount, code).toBe(code === "no_registry" ? 0 : 1);
    }
  });
});

describe("eligibilityReasonMessage", () => {
  it.each(LOCALES)("%s renders every code with no unresolved {{placeholders}}", (locale) => {
    const t = translator(locale);
    for (const code of ELIGIBILITY_CODES) {
      const message = eligibilityReasonMessage(RESULTS[code], t);
      expect(message, `${locale}/${code}`).toBeTypeOf("string");
      expect(message.trim(), `${locale}/${code}`).not.toBe("");
      expect(message, `${locale}/${code}`).not.toContain("{{");
      expect(message, `${locale}/${code}`).not.toBe(`eligibility.codes.${code}`);
      if (locale !== "en") {
        // The English copy mirrors reason, so only the other locales must differ from it.
        expect(message, `${locale}/${code}`).not.toBe(RESULTS[code].reason);
      }
    }
  });

  it("renders the English copy with the dynamic values filled in", () => {
    const t = translator("en");
    expect(eligibilityReasonMessage(RESULTS.eligible, t)).toBe(
      "Test Water 500 is in the BCRS registry and carries a 10¢ deposit. Return it to any Return Right reverse vending machine.",
    );
    expect(eligibilityReasonMessage(RESULTS.excluded_material, t)).toBe(
      "Container material (glass) is not covered by BCRS. BCRS covers plastic (PET, PP, HDPE and other plastics) and metal (aluminium, steel) containers; glass, cartons and pouches are excluded.",
    );
    expect(eligibilityReasonMessage(RESULTS.excluded_size, t)).toBe(
      "Container size (3500 ml) is outside the 150 ml–3 L BCRS range.",
    );
    expect(eligibilityReasonMessage(RESULTS.registered_no_mark, t)).toContain("No Mark Bottle is registered");
    expect(eligibilityReasonMessage(RESULTS.registered_no_mark_transition, t)).toContain("No Mark Bottle is registered");
    expect(eligibilityReasonMessage(RESULTS.not_in_registry, t)).toContain("(1 products)");
    expect(eligibilityReasonMessage(RESULTS.no_registry, t)).toContain("No product registry is installed");
    expect(eligibilityReasonMessage(RESULTS.invalid_barcode, t)).toBe(
      "That doesn't look like a valid product barcode. Check the number printed under the barcode and try again.",
    );
  });

  it.each(LOCALES.filter((l) => l !== "en"))("switching language to %s changes the verdict text for every code", (locale) => {
    const t = translator(locale);
    for (const code of ELIGIBILITY_CODES) {
      const localized = eligibilityReasonMessage(RESULTS[code], t);
      const english = eligibilityReasonMessage(RESULTS[code], translator("en"));
      expect(localized, `${locale}/${code}`).not.toBe(english);
      expect(localized, `${locale}/${code}`).not.toMatch(/\b(?:is in the BCRS registry|is not covered by BCRS|is outside the)\b/);
    }
  });

  it("interpolates the translated material label and registry count", () => {
    const zh = translator("zh");
    const excluded = eligibilityReasonMessage(RESULTS.excluded_material, zh);
    expect(excluded).toContain("玻璃");
    expect(excluded).not.toContain("glass");
    expect(eligibilityReasonMessage(RESULTS.not_in_registry, zh)).toContain("1 个产品");
    expect(eligibilityReasonMessage(RESULTS.excluded_size, zh)).toContain("150 ml–3 L");
  });

  it("uses localised generic labels when the registry row has no product name", () => {
    const result = checkEligibility(ENTRIES.noName.barcode, db([ENTRIES.noName]), NOW);
    expect(result.code).toBe("eligible");
    expect(eligibilityReasonMessage(result, translator("en"))).toMatch(/^This container is in the BCRS registry/);
    expect(eligibilityReasonMessage(result, translator("zh"))).toMatch(/^此容器已在 BCRS 登记库/);

    const noMark: EligibilityResult = { ...RESULTS.registered_no_mark, entry: { ...ENTRIES.noMark, productName: undefined } };
    expect(eligibilityReasonMessage(noMark, translator("en"))).toMatch(/^This product is registered/);
    expect(eligibilityReasonMessage(noMark, translator("zh"))).toMatch(/^此产品已登记/);
  });

  it("falls back to the English reason when the code is unknown", () => {
    const result: EligibilityResult = {
      verdict: "uncertain",
      code: undefined,
      reason: "Legacy English reason from the matcher.",
    };
    for (const locale of LOCALES) {
      expect(eligibilityReasonMessage(result, translator(locale))).toBe("Legacy English reason from the matcher.");
    }
    const future = { ...result, code: "future_code" as EligibilityResult["code"] };
    expect(eligibilityReasonMessage(future, translator("zh"))).toBe("Legacy English reason from the matcher.");
  });

  it("uses the eligibility.codes.unknown key when a result has no reason text", () => {
    const empty: EligibilityResult = { verdict: "uncertain", reason: "  " };
    for (const locale of LOCALES) {
      expect(eligibilityReasonMessage(empty, translator(locale))).toBe(VALUES[locale][UNKNOWN_REASON_KEY]);
    }
    expect(VALUES.zh[UNKNOWN_REASON_KEY]).not.toBe(VALUES.en[UNKNOWN_REASON_KEY]);
  });

  it("every code's locale string only uses parameters that the result supplies", () => {
    for (const code of ELIGIBILITY_CODES) {
      const result = RESULTS[code];
      const params = { ...reasonParams(result), material: "x", productName: "x" };
      for (const locale of LOCALES) {
        const template = VALUES[locale][`eligibility.codes.${code}`];
        for (const match of template.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)) {
          expect(params, `${locale}/${code} missing param ${match[1]}`).toHaveProperty(match[1]);
        }
      }
    }
  });

  it("formats the BCRS size range from the matcher constants", () => {
    expect(volumeRange()).toEqual({ min: "150 ml", max: "3 L" });
  });
});
