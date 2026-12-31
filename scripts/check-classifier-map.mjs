#!/usr/bin/env node
// check:classifier-map — guard the ImageNet label -> packaging category map.
//
// Fails when:
//   (a) any PackagingCategory (the union in src/lib/classifier/types.ts) has
//       no source ImageNet class, or CATEGORY_META disagrees with the union;
//   (b) an ImageNet class maps to a category whose material contradicts the
//       class's material, i.e. two classes with contradictory materials cannot
//       map to the same category, and the category's CATEGORY_META material
//       must match the class it accepts.
// Also fails on duplicate ImageNet class entries, an unknown category name, or
// a class whose material cannot be verified (add it to EXPECTED_CLASS_MATERIAL
// or make the material word appear in its ImageNet name).
//
// The TypeScript sources are parsed as text: no model, no DOM, no build step.
//
//   npm run check:classifier-map
//   node scripts/check-classifier-map.mjs

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const classifierPath = join(root, "src", "lib", "classifier", "packaging-classifier.ts");
const typesPath = join(root, "src", "lib", "classifier", "types.ts");

/**
 * Independent source of truth: the BCRS material each ImageNet-1k class name
 * stands for in this build. Not derived from the classifier map, so a class
 * mapped to a category of the wrong material is caught.
 */
const EXPECTED_CLASS_MATERIAL = {
  "beer bottle": "glass",
  "wine bottle": "glass",
  "pop bottle, soda bottle": "pet",
  "water bottle": "pet",
  "milk can": "steel",
  carton: "other",
};

/** Expected material encoded in each PackagingCategory name. */
const CATEGORY_NAME_MATERIAL = {
  "can/aluminium": "aluminium",
  "can/steel": "steel",
  "bottle/plastic": "pet",
  "bottle/glass": "glass",
  "packet/tetrapak": "other",
};

function inferMaterial(className) {
  const name = className.toLowerCase();
  if (/\bglass\b/.test(name)) return "glass";
  if (/\bplastic\b|\bpet\b/.test(name)) return "pet";
  if (/\baluminium\b|\baluminum\b/.test(name)) return "aluminium";
  if (/\bsteel\b|\btin\b|\biron\b/.test(name)) return "steel";
  if (/\bcarton\b|\bcardboard\b|\bpaper\b/.test(name)) return "other";
  return null;
}

function stripComments(text) {
  let out = "";
  let inStr = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const next = text[i + 1];
    if (inStr) {
      out += c;
      if (c === "\\") {
        out += next ?? "";
        i++;
      } else if (c === inStr) {
        inStr = null;
      }
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      inStr = c;
      out += c;
      continue;
    }
    if (c === "/" && next === "/") {
      const nl = text.indexOf("\n", i);
      if (nl === -1) break;
      i = nl - 1;
      continue;
    }
    if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 1;
      continue;
    }
    out += c;
  }
  return out;
}

function extractBlock(source, openIndex, label) {
  let depth = 0;
  let inStr = null;
  for (let i = openIndex; i < source.length; i++) {
    const c = source[i];
    const next = source[i + 1];
    if (inStr) {
      if (c === "\\") {
        i++;
        continue;
      }
      if (c === inStr) inStr = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      inStr = c;
      continue;
    }
    if (c === "/" && next === "/") {
      const nl = source.indexOf("\n", i);
      if (nl === -1) break;
      i = nl;
      continue;
    }
    if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      if (end === -1) break;
      i = end + 1;
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return source.slice(openIndex + 1, i);
    }
  }
  throw new Error(`unbalanced braces in ${label}`);
}

/** Find `const <name> ... = { ... }` and return the object literal body. */
function extractAssignedObject(source, name) {
  const decl = source.indexOf(`const ${name}`);
  if (decl < 0) throw new Error(`could not find declaration of ${name}`);
  let angle = 0;
  let inStr = null;
  for (let i = decl + `const ${name}`.length; i < source.length; i++) {
    const c = source[i];
    const next = source[i + 1];
    if (inStr) {
      if (c === "\\") {
        i++;
        continue;
      }
      if (c === inStr) inStr = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      inStr = c;
      continue;
    }
    if (c === "/" && next === "/") {
      const nl = source.indexOf("\n", i);
      if (nl === -1) break;
      i = nl;
      continue;
    }
    if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      if (end === -1) break;
      i = end + 1;
      continue;
    }
    if (c === "<") angle++;
    else if (c === ">" && next !== "=") angle = Math.max(0, angle - 1);
    else if (c === "=" && next !== ">" && next !== "=" && angle === 0) {
      const brace = source.indexOf("{", i);
      if (brace < 0) break;
      return extractBlock(source, brace, name);
    } else if (c === ";" && angle === 0) {
      break;
    }
  }
  throw new Error(`could not find the object literal assigned to ${name}`);
}

function unescapeString(value) {
  return value.replace(/\\(.)/g, "$1");
}

function parseMeta(block) {
  const entries = [];
  const re =
    /(?:"([^"]+)"|'([^']+)'|([A-Za-z_][\w]*))\s*:\s*\{\s*material\s*:\s*"([^"]+)"\s*,\s*label\s*:\s*"([^"]*)"/g;
  for (const m of block.matchAll(re)) {
    entries.push({
      category: unescapeString(m[1] ?? m[2] ?? m[3]),
      material: m[4],
      label: m[5],
    });
  }
  return entries;
}

function parseClassMap(block) {
  const entries = [];
  const re =
    /(?:"((?:[^"\\]|\\.)+)"|'((?:[^'\\]|\\.)+)'|([A-Za-z_][\w]*))\s*:\s*"((?:[^"\\]|\\.)+)"/g;
  for (const m of block.matchAll(re)) {
    entries.push({
      className: unescapeString(m[1] ?? m[2] ?? m[3]),
      category: unescapeString(m[4]),
    });
  }
  return entries;
}

function main() {
  const classifierSrc = readFileSync(classifierPath, "utf8");
  const typesSrc = readFileSync(typesPath, "utf8");

  const unionMatch = typesSrc.match(/export type PackagingCategory\s*=([\s\S]*?);/);
  if (!unionMatch) {
    console.error("FAIL: could not find `export type PackagingCategory` in src/lib/classifier/types.ts");
    process.exit(1);
  }
  const categories = [...unionMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);

  const metaEntries = parseMeta(
    stripComments(extractAssignedObject(classifierSrc, "CATEGORY_META")),
  );
  const classEntries = parseClassMap(
    stripComments(extractAssignedObject(classifierSrc, "IMAGENET_CLASS_TO_CATEGORY")),
  );

  const issues = [];
  const meta = new Map();
  for (const entry of metaEntries) {
    if (meta.has(entry.category)) {
      issues.push(`CATEGORY_META lists "${entry.category}" more than once`);
    }
    meta.set(entry.category, entry);
  }

  if (categories.length === 0) issues.push("PackagingCategory union has no members");

  // (a) Every PackagingCategory must exist in CATEGORY_META and have a source
  // ImageNet class; CATEGORY_META must not invent categories.
  const classesByCategory = new Map(categories.map((c) => [c, []]));
  for (const category of categories) {
    if (!meta.has(category)) {
      issues.push(`PackagingCategory "${category}" is missing from CATEGORY_META`);
    }
    if (!classesByCategory.has(category)) classesByCategory.set(category, []);
  }
  for (const category of meta.keys()) {
    if (!categories.includes(category)) {
      issues.push(`CATEGORY_META key "${category}" is not a member of PackagingCategory`);
    }
    const expected = CATEGORY_NAME_MATERIAL[category];
    if (!expected) {
      issues.push(
        `no expected material known for category "${category}" — add it to CATEGORY_NAME_MATERIAL in scripts/check-classifier-map.mjs`,
      );
    } else if (meta.get(category).material !== expected) {
      issues.push(
        `CATEGORY_META "${category}" material is "${meta.get(category).material}", category name implies "${expected}"`,
      );
    }
  }

  // (b) Every ImageNet class must agree with its category's material, so two
  // classes with contradictory materials can never share a category.
  const seenClass = new Map();
  for (const entry of classEntries) {
    if (seenClass.has(entry.className)) {
      issues.push(
        `duplicate ImageNet class "${entry.className}" maps to both "${seenClass.get(entry.className)}" and "${entry.category}"`,
      );
      continue;
    }
    seenClass.set(entry.className, entry.category);

    const target = meta.get(entry.category);
    if (!target) {
      issues.push(`ImageNet class "${entry.className}" maps to unknown category "${entry.category}"`);
      continue;
    }
    const expectedMaterial =
      EXPECTED_CLASS_MATERIAL[entry.className] ?? inferMaterial(entry.className);
    if (!expectedMaterial) {
      issues.push(
        `cannot verify the material of ImageNet class "${entry.className}" — add it to EXPECTED_CLASS_MATERIAL in scripts/check-classifier-map.mjs`,
      );
      continue;
    }
    if (target.material !== expectedMaterial) {
      issues.push(
        `contradictory material: ImageNet class "${entry.className}" implies "${expectedMaterial}" but category "${entry.category}" maps to "${target.material}"`,
      );
    }
    if (classesByCategory.has(entry.category)) classesByCategory.get(entry.category).push(entry.className);
  }

  for (const category of categories) {
    if ((classesByCategory.get(category) ?? []).length === 0) {
      issues.push(
        `PackagingCategory "${category}" has no source ImageNet class in IMAGENET_CLASS_TO_CATEGORY`,
      );
    }
  }

  console.log(
    `check:classifier-map — ${categories.length} PackagingCategory, ${classEntries.length} ImageNet class mappings`,
  );
  for (const category of categories) {
    const classes = classesByCategory.get(category) ?? [];
    const material = meta.get(category)?.material ?? "?";
    console.log(
      `  ${classes.length > 0 ? "ok  " : "MISS"} ${category} [${material}] <- ${classes.map((c) => JSON.stringify(c)).join(", ") || "(none)"}`,
    );
  }

  if (issues.length > 0) {
    for (const issue of issues) console.error(`FAIL: ${issue}`);
    console.error(`check:classifier-map FAILED (${issues.length} issue${issues.length === 1 ? "" : "s"})`);
    process.exit(1);
  }

  console.log(
    "PASS: every PackagingCategory has a source ImageNet class and no class contradicts its category's material.",
  );
}

try {
  main();
} catch (err) {
  console.error(`check:classifier-map crashed: ${err?.message || err}`);
  process.exit(1);
}
