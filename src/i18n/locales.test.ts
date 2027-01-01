import { describe, expect, it } from "vitest";
import en from "./locales/en.json";
import zh from "./locales/zh.json";
import ms from "./locales/ms.json";
import ta from "./locales/ta.json";

const LOCALES: Record<string, Record<string, unknown>> = { en, zh, ms, ta };

function flatKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      keys.push(...flatKeys(value as Record<string, unknown>, path));
    } else {
      keys.push(path);
    }
  }
  return keys;
}

function flatValues(obj: Record<string, unknown>, prefix = ""): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      Object.assign(values, flatValues(value as Record<string, unknown>, path));
    } else {
      values[path] = String(value);
    }
  }
  return values;
}

describe("i18n locale parity", () => {
  const enKeys = flatKeys(en).sort();

  it.each(Object.keys(LOCALES))("%s has the same key set as en", (locale) => {
    expect(flatKeys(LOCALES[locale]).sort()).toEqual(enKeys);
  });

  it.each(Object.keys(LOCALES))("%s states plastic and metal scope in all scope copy", (locale) => {
    const values = flatValues(LOCALES[locale]);
    for (const key of [
      "classification.notEligibleNote",
      "settings.bcrsInfoText1",
      "eligibility.uncertainHint",
    ]) {
      expect(values[key], `${locale} ${key}`).toBeDefined();
      expect(values[key], `${locale} ${key}`).toContain("HDPE");
      expect(values[key], `${locale} ${key}`).toContain("PP");
      expect(values[key], `${locale} ${key}`).not.toMatch(/only pet/i);
    }
  });

  it.each(Object.keys(LOCALES))("%s has the live scanner lock strings", (locale) => {
    const values = flatValues(LOCALES[locale]);
    for (const key of ["live.scanNext", "live.nextContainer", "live.pointAtNext"]) {
      expect(values[key], `${locale} ${key}`).toBeTruthy();
    }
  });

  it.each(Object.keys(LOCALES))("%s has the recent scans (scan history) strings", (locale) => {
    const values = flatValues(LOCALES[locale]);
    for (const key of [
      "settings.recentScansTitle",
      "settings.recentScansDesc",
      "settings.recentScansLoading",
      "settings.recentScansEmpty",
      "settings.recentScansUnknownProduct",
      "settings.recentScansRemoveLabel",
      "settings.recentScansRemove",
      "settings.recentScansClear",
      "settings.recentScansConfirmClear",
      "settings.recentScansCleared",
    ]) {
      expect(values[key], `${locale} ${key}`).toBeTruthy();
    }
    // Verdict labels for the history list come from the eligibility copy.
    for (const key of ["eligibility.eligible", "eligibility.notEligible", "eligibility.uncertain"]) {
      expect(values[key], `${locale} ${key}`).toBeTruthy();
    }
  });
});
