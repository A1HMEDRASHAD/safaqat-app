#!/usr/bin/env node
/* SAAD i18n verification (languages step 1+). Fails (exit 1) if:
   - any key missing/empty in a completed locale vs locales/ar.json
   - any Arabic character inside a foreign dictionary value
     (allowlist: the language name «العربية» in the language picker)
   - runtime www/js/locales-en.js out of sync with the JSON sources
   - any static UI fragment in www (.html/.js/.css) that the completed dictionaries
     cannot fully translate (zero-leak sweep simulation).
   Live cloud/user content and internal Arabic data (search keywords,
   voice-command triggers, assistant NLP) are not UI text; they only
   need dictionary coverage here, never runtime rewriting.
   Usage: node scripts/verify-i18n.js [--write-runtime] */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WWW = path.join(ROOT, "www");
const ARABIC = /[\u0600-\u06FF]/;
const ALLOW_ARABIC_VALUES = new Set(["العربية"]);
const COMPLETED = ["en", "tr"]; // add es/fr/zh-CN as their steps are approved

let failures = 0;
const fail = (msg) => { failures++; console.error("FAIL:", msg); };

function readJson(p) { return JSON.parse(fs.readFileSync(p, "utf8")); }

const ar = readJson(path.join(WWW, "locales/ar.json"));
const arKeys = [...Object.keys(ar.named || {}), ...Object.keys(ar.phrases || {})];
const phraseMaps = {}; // locale -> {arabic -> translation}
for (const locale of COMPLETED) {
  const data = readJson(path.join(WWW, `locales/${locale}.json`));
  const keys = [...Object.keys(data.named || {}), ...Object.keys(data.phrases || {})];
  const missing = arKeys.filter((k) => !keys.includes(k));
  const extra = keys.filter((k) => !arKeys.includes(k));
  if (missing.length) fail(`${locale}: ${missing.length} missing keys e.g. ${missing.slice(0, 5).join(", ")}`);
  if (extra.length) fail(`${locale}: ${extra.length} extra keys e.g. ${extra.slice(0, 5).join(", ")}`);
  for (const [section, table] of Object.entries(data)) {
    if (section === "_meta") continue;
    for (const [key, value] of Object.entries(table)) {
      if (!String(value).trim()) fail(`${locale}: empty value ${key}`);
      if (ARABIC.test(value) && !ALLOW_ARABIC_VALUES.has(value.trim())) {
        fail(`${locale}: Arabic leak in ${key}: ${value}`);
      }
    }
  }
  phraseMaps[locale] = {};
  for (const [key, arabic] of Object.entries(ar.phrases)) {
    if (data.phrases[key]) phraseMaps[locale][arabic] = data.phrases[key];
  }
  console.log(`${locale}: ${keys.length} keys checked`);
}

/* runtime sync */
const runtimePath = path.join(WWW, "js/locales-en.js");
if (process.argv.includes("--write-runtime")) {
  const named = { ar: ar.named };
  let body = "";
  for (const locale of COMPLETED) {
    const data = readJson(path.join(WWW, `locales/${locale}.json`));
    named[locale] = data.named;
    body += `window.SAAD_LOCALE_${locale.toUpperCase()}=${JSON.stringify(phraseMaps[locale])};\n`;
  }
  const runtime =
    "/* Generated from www/locales/*.json by scripts/verify-i18n.js --write-runtime. Do not edit by hand. */\n" +
    body +
    `window.SAAD_LOCALE_NAMED=${JSON.stringify(named)};\n`;
  fs.writeFileSync(runtimePath, runtime);
  console.log("runtime regenerated:", runtimePath);
} else {
  const runtime = fs.readFileSync(runtimePath, "utf8");
  for (const locale of COMPLETED) {
    const m = runtime.match(new RegExp(`window\\.SAAD_LOCALE_${locale.toUpperCase()}=(\\{.*?\\});\\nwindow\\.SAAD_LOCALE_`, "s"));
    if (!m) { fail(`locales-en.js: SAAD_LOCALE_${locale.toUpperCase()} not found`); continue; }
    const runtimeMap = JSON.parse(m[1]);
    const pm = phraseMaps[locale];
    const a = Object.keys(pm), b = Object.keys(runtimeMap);
    if (a.length !== b.length || a.some((k) => runtimeMap[k] !== pm[k])) {
      fail(`locales-en.js out of sync for ${locale} (${b.length} vs ${a.length} phrases)`);
    } else console.log(`runtime sync ${locale}: ${a.length} phrases`);
  }
}

/* zero-leak sweep simulation (same algorithm as www/js/i18n.js), per locale */
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PUNCT = { "،": ",", "؛": ";", "؟": "?", "٪": "%" };
function makeTranslator(phraseMap) {
  const keys = Object.keys(phraseMap).filter((k) => k.length >= 2).sort((x, y) => y.length - x.length);
  const phraseRe = new RegExp(
    "(^|[^\\u0621-\\u064A\\u066E-\\u06D3\\u064B-\\u0652])(" + keys.map(esc).join("|") +
    ")(?![\\u0621-\\u064A\\u066E-\\u06D3\\u064B-\\u0652])", "g");
  return function translateString(src) {
    src = src.replace(/\s+/g, " ");
    const trim = src.trim();
    if (phraseMap[trim]) return phraseMap[trim];
    return src
      .replace(phraseRe, (m, pre, key) => pre + (phraseMap[key] || key))
      .replace(/[،؛؟٪]/g, (c) => PUNCT[c] || c)
      .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
  };
}

/* Real string tokenizer: nested template literals and long templates are
   fully covered (the old regex sweep was blind to both, which let section
   titles like «كتّاب الدار» and rating labels leak in English mode). */
function jsStrings(s) {
  const out = [];
  let i = 0;
  const n = s.length;
  while (i < n) {
    const c = s[i];
    if (c === "/" && s[i + 1] === "/") { const j = s.indexOf("\n", i); i = j < 0 ? n : j + 1; continue; }
    if (c === "/" && s[i + 1] === "*") { const j = s.indexOf("*/", i + 2); i = j < 0 ? n : j + 2; continue; }
    if (c === '"' || c === "'") {
      i++; let buf = "";
      while (i < n) {
        if (s[i] === "\\") { buf += s.slice(i, i + 2); i += 2; continue; }
        if (s[i] === c) { i++; break; }
        if (s[i] === "\n") break;
        buf += s[i]; i++;
      }
      out.push(buf); continue;
    }
    if (c === "`") {
      i++; let buf = "";
      while (i < n) {
        if (s[i] === "\\") { buf += s.slice(i, i + 2); i += 2; continue; }
        if (s[i] === "`") { i++; break; }
        if (s[i] === "$" && s[i + 1] === "{") {
          out.push(buf); buf = "";
          let depth = 1; i += 2; const start = i;
          while (i < n && depth) {
            if (s[i] === "{") depth++;
            else if (s[i] === "}") { depth--; if (!depth) break; }
            i++;
          }
          out.push(...jsStrings(s.slice(start, i))); i++; continue;
        }
        buf += s[i]; i++;
      }
      out.push(buf); continue;
    }
    i++;
  }
  return out;
}

function collectFragments() {
  const frags = new Set();
  const RUN = /[\u0600-\u06FF][\u0600-\u06FF\u064B-\u0652\s،؛؟٪.…\-–—«»()/:\d٠-٩]*/g;
  const addRuns = (v) => {
    for (const seg of String(v).split(/<[^>]*>/)) {
      const clean = seg.replace(/\\n/g, " ").replace(/\\"/g, '"');
      for (const m of clean.matchAll(RUN)) {
        const r = m[0].replace(/\s+/g, " ").replace(/^[\s\-–—/:.]+|[\s\-–—/:.]+$/g, "");
        if (r && r.length <= 400 && !r.includes("\\u")) frags.add(r);
      }
    }
  };
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "locales") walk(p); continue; }
      if (!/\.(js|html|css)$/.test(e.name)) continue;
      if (["i18n.js", "locales-en.js"].includes(e.name)) continue;
      const s = fs.readFileSync(p, "utf8");
      if (e.name.endsWith(".js")) { jsStrings(s).forEach(addRuns); continue; }
      if (e.name.endsWith(".html")) {
        for (const m of s.matchAll(/>([^<]+)</g)) addRuns(m[1]);
        for (const m of s.matchAll(/(?:placeholder|title|aria-label|alt|content)="([^"]+)"/g)) addRuns(m[1]);
        for (const m of s.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/g)) jsStrings(m[1]).forEach(addRuns);
        continue;
      }
      const css = s.replace(/\/\*[\s\S]*?\*\//g, " ");
      for (const m of css.matchAll(/content\s*:\s*"([^"]+)"/g)) addRuns(m[1]);
    }
  };
  walk(WWW);
  return frags;
}

const frags = collectFragments();
for (const locale of COMPLETED) {
  const translateString = makeTranslator(phraseMaps[locale]);
  const leaks = [];
  for (const f of frags) {
    const out = translateString(f);
    if (ARABIC.test(out)) leaks.push([f, out]);
  }
  console.log(`sweep ${locale}: ${frags.size} Arabic UI fragments, ${leaks.length} leaking`);
  if (process.env.VERIFY_I18N_DUMP) fs.writeFileSync(process.env.VERIFY_I18N_DUMP + "." + locale, JSON.stringify(leaks.map(([f])=>f)));
  for (const [f, out] of leaks.slice(0, 30)) console.error(`LEAK ${locale}:`, JSON.stringify(f), "->", JSON.stringify(out));
  if (leaks.length) fail(`${leaks.length} fragments leak Arabic in ${locale} mode`);
}

if (failures) { console.error(`verify-i18n: ${failures} failure(s)`); process.exit(1); }
console.log("verify-i18n: OK — zero missing keys, zero Arabic leak");
