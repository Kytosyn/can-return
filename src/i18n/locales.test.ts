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

  it.each(Object.keys(LOCALES))("%s discloses the model and tile requests and drops the false location claim", (locale) => {
    const values = flatValues(LOCALES[locale]);
    for (const key of [
      "privacy.classifierModel",
      "privacy.classifierModelDesc",
      "privacy.mapTiles",
      "privacy.mapTilesDesc",
    ]) {
      expect(values[key], `${locale} ${key}`).toBeTruthy();
    }
    expect(values["privacy.classifierModelDesc"], `${locale} classifierModelDesc`).toContain(
      "storage.googleapis.com"
    );
    expect(values["privacy.mapTilesDesc"], `${locale} mapTilesDesc`).toContain(
      "basemaps.cartocdn.com"
    );
    for (const key of [
      "privacy.geolocationDesc",
      "privacy.returnPointLocationsDesc",
      "nearby.locationExplanation",
    ]) {
      const value = values[key];
      expect(value, `${locale} ${key}`).toBeTruthy();
      expect(value, `${locale} ${key}`).not.toMatch(/never (stored|transmitted|sent)/i);
      expect(value, `${locale} ${key}`).not.toMatch(/永远不会|tidak pernah|ஒருபோதும்/);
    }
    // Return-point data is a bundled snapshot: no live Return Right API request.
    expect(values["privacy.returnPointLocationsDesc"], `${locale} returnPointLocationsDesc`).not.toMatch(
      /Return Right API|API Return Right/
    );
    expect(values["nearby.attribution"], `${locale} nearby.attribution`).toContain("bts.bcrs.sg");
    expect(values["nearby.attribution"], `${locale} nearby.attribution`).toMatch(/CARTO/);
  });
});
