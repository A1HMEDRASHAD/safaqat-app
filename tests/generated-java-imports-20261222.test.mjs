import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

/* Build 1.5.1 run 41 broke on missing imports in generated Java
   (JSONArray in SaadReminderScheduler, FileInputStream in
   SaadNativePlugin). Scan every Java template in the generator:
   each Capitalized symbol used must be imported, declared in the
   same package, java.lang, or an inherited nested type. */
const cfg = fs.readFileSync(
  new URL("../scripts/configure-android.mjs", import.meta.url), "utf8");

const JAVA_LANG = new Set(("Object String StringBuilder StringBuffer Math System " +
  "Integer Long Double Float Boolean Byte Short Character Number CharSequence " +
  "Exception RuntimeException Error Throwable Class Enum Iterable Comparable " +
  "Runnable Thread Void Override Deprecated SuppressWarnings FunctionalInterface " +
  "ArithmeticException NullPointerException IllegalArgumentException " +
  "IllegalStateException IndexOutOfBoundsException UnsupportedOperationException " +
  "ClassCastException NumberFormatException InterruptedException " +
  "ClassNotFoundException SecurityException").split(" "));
// Nested types inherited through extends: Worker.Result,
// ForwardingPlayer/Player.Commands, MediaLibraryService.MediaLibrarySession.
const INHERITED_NESTED = new Set(["Result", "Commands", "MediaLibrarySession"]);
// Words inside string literals/regexes, not symbols: "User-Agent",
// "Range" header, [^A-Za-z0-9_-], \p{Cntrl}.
const IN_STRINGS = new Set(["User", "Agent", "Android", "Range", "Za", "Cntrl"]);

function strip(src) {
  return src
    .replace(/\/\/[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/\$\{[^}]*\}/g, "");
}

test("every generated Java template imports the symbols it uses", () => {
  const chunks = cfg.split("package com.safaqatkitabiya").slice(1);
  assert.ok(chunks.length >= 20, "expected the generated Java templates");
  const parsed = chunks.map((chunk) => {
    const body = chunk.split("\n`;")[0];
    const pkg = "com.safaqatkitabiya" + body.split(";")[0];
    const declared = new Set(
      [...body.matchAll(/\b(?:class|interface|enum|record)\s+([A-Z]\w*)/g)]
        .map((m) => m[1]));
    return { pkg, body, declared };
  });
  const pkgClasses = new Map();
  for (const { pkg, declared } of parsed) {
    if (!pkgClasses.has(pkg)) pkgClasses.set(pkg, new Set());
    for (const name of declared) pkgClasses.get(pkg).add(name);
  }
  const problems = [];
  for (const { pkg, body, declared } of parsed) {
    const imports = new Set(
      [...body.matchAll(/^\s*import\s+(?:static\s+)?([\w.]+)(?:\.\*)?;/gm)]
        .map((m) => m[1].split(".").pop()));
    const clean = strip(body).replace(/^\s*import\s+[^;]+;/gm, "");
    const used = new Set(
      [...clean.matchAll(/(?<![\w.])([A-Z][A-Za-z0-9_]*)\b/g)]
        .map((m) => m[1])
        .filter((n) => n.length > 1 && !(n === n.toUpperCase())));
    for (const name of used) {
      if (imports.has(name) || declared.has(name) ||
          pkgClasses.get(pkg).has(name) || JAVA_LANG.has(name) ||
          INHERITED_NESTED.has(name) || IN_STRINGS.has(name)) continue;
      const cls = body.match(/\bclass\s+(\w+)/)?.[1] || pkg;
      problems.push(`${cls}: ${name} used without import`);
    }
  }
  assert.deepEqual(problems, []);
  // The two imports run 41 proved missing, pinned explicitly.
  assert.match(cfg, /import org\.json\.JSONArray;\nimport org\.json\.JSONObject;\n\nimport java\.util\.Calendar;/);
  assert.match(cfg, /import java\.io\.File;\nimport java\.io\.FileInputStream;\nimport java\.io\.FileOutputStream;/);
});
