#!/usr/bin/env node
/* SAAD i18n verification (languages step 1+). Fails (exit 1) if:
   - any key missing/empty in a completed locale vs locales/ar.json
   - any Arabic character inside a foreign dictionary value
     (allowlist: the language name «العربية» in the language picker)
   - runtime www/js/locales-en.js out of sync with the JSON source
   - any static UI fragment in www (.html/.js/.css) that the English
     dictionary cannot fully translate (zero-leak sweep simulation).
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
const COMPLETED = ["en"]; // add tr/es/fr/zh-CN as their steps are approved

let failures = 0;
const fail = (msg) => { failures++; console.error("FAIL:", msg); };

function readJson(p) { return JSON.parse(fs.readFileSync(p, "utf8")); }

const ar = readJson(path.join(WWW, "locales/ar.json"));
const arKeys = [...Object.keys(ar.named || {}), ...Object.keys(ar.phrases || {})];
const phraseMap = {}; // arabic -> english, built from en.json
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
  if (locale === "en") {
    for (const [key, arabic] of Object.entries(ar.phrases)) {
      if (data.phrases[key]) phraseMap[arabic] = data.phrases[key];
    }
  }
  console.log(`${locale}: ${keys.length} keys checked`);
}

/* runtime sync */
const runtimePath = path.join(WWW, "js/locales-en.js");
if (process.argv.includes("--write-runtime")) {
  const en = readJson(path.join(WWW, "locales/en.json"));
  const runtime =
    "/* Generated from www/locales/ar.json + en.json by scripts/verify-i18n.js --write-runtime. Do not edit by hand. */\n" +
    `window.SAAD_LOCALE_EN=${JSON.stringify(phraseMap)};\n` +
    `window.SAAD_LOCALE_NAMED=${JSON.stringify({ ar: ar.named, en: en.named })};\n`;
  fs.writeFileSync(runtimePath, runtime);
  console.log("runtime regenerated:", runtimePath);
} else {
  const runtime = fs.readFileSync(runtimePath, "utf8");
  const m = runtime.match(/window\.SAAD_LOCALE_EN=(\{.*\});\nwindow\.SAAD_LOCALE_NAMED=/s);
  if (!m) fail("locales-en.js: SAAD_LOCALE_EN not found");
  else {
    const runtimeMap = JSON.parse(m[1]);
    const a = Object.keys(phraseMap), b = Object.keys(runtimeMap);
    if (a.length !== b.length || a.some((k) => runtimeMap[k] !== phraseMap[k])) {
      fail(`locales-en.js out of sync with locales/*.json (${b.length} vs ${a.length} phrases)`);
    } else console.log(`runtime sync: ${a.length} phrases`);
  }
}

/* zero-leak sweep simulation (same algorithm as www/js/i18n.js) */
const keys = Object.keys(phraseMap).filter((k) => k.length >= 2).sort((x, y) => y.length - x.length);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const phraseRe = new RegExp(
  "(^|[^\\u0621-\\u064A\\u066E-\\u06D3\\u064B-\\u0652])(" + keys.map(esc).join("|") +
  ")(?![\\u0621-\\u064A\\u066E-\\u06D3\\u064B-\\u0652])", "g");
const PUNCT = { "،": ",", "؛": ";", "؟": "?", "٪": "%" };
function translateString(src) {
  const trim = src.trim();
  if (phraseMap[trim]) return phraseMap[trim];
  return src
    .replace(phraseRe, (m, pre, key) => pre + (phraseMap[key] || key))
    .replace(/[،؛؟٪]/g, (c) => PUNCT[c] || c)
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
}

function collectFragments() {
  const frags = new Set();
  const add = (v) => {
    v = v.replace(/\s+/g, " ").trim();
    if (v && ARABIC.test(v) && v.length <= 400 && !v.startsWith("[") && !v.includes("\\u")) frags.add(v);
  };
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "locales") walk(p); continue; }
      if (!/\.(js|html|css)$/.test(e.name)) continue;
      if (["i18n.js", "locales-en.js"].includes(e.name)) continue;
      const s = fs.readFileSync(p, "utf8");
      if (e.name.endsWith(".html")) {
        for (const m of s.matchAll(/>([^<]+)</g)) add(m[1]);
        for (const m of s.matchAll(/(?:placeholder|title|aria-label|alt|content)="([^"]+)"/g)) add(m[1]);
      }
      if (e.name.endsWith(".css")) {
        for (const m of s.matchAll(/content\s*:\s*"([^"]+)"/g)) add(m[1]);
        continue;
      }
      for (const m of s.matchAll(/"([^"\n]{1,500})"|'([^'\n]{1,500})'|`([^`]{1,800})`/g)) {
        const v = m[1] ?? m[2] ?? m[3];
        if (!ARABIC.test(v)) continue;
        for (const part of v.split(/\$\{[^}]*\}/)) {
          for (const seg of part.split(/<[^>]*>/)) {
            const clean = seg.replace(/["'=;{}]/g, " ");
            for (const run of clean.matchAll(/[\u0600-\u06FF][\u0600-\u06FF\u064B-\u0652\s،؛؟٪.…\-–—«»()/:\d٠-٩]*/g)) {
              add(run[0].replace(/^[\s\-–—/:.]+|[\s\-–—/:.]+$/g, ""));
            }
          }
          for (const m2 of part.matchAll(/(?:placeholder|title|aria-label|alt)="([^"]+)"/g)) add(m2[1]);
        }
      }
    }
  };
  walk(WWW);
  return frags;
}

const frags = collectFragments();
const leaks = [];
for (const f of frags) {
  const out = translateString(f);
  if (ARABIC.test(out)) leaks.push([f, out]);
}
console.log(`sweep: ${frags.size} Arabic UI fragments, ${leaks.length} leaking`);
if (process.env.VERIFY_I18N_DUMP) fs.writeFileSync(process.env.VERIFY_I18N_DUMP, JSON.stringify(leaks.map(([f])=>f)));
for (const [f, out] of leaks.slice(0, 30)) console.error("LEAK:", JSON.stringify(f), "->", JSON.stringify(out));
if (leaks.length) fail(`${leaks.length} fragments leak Arabic in English mode`);

if (failures) { console.error(`verify-i18n: ${failures} failure(s)`); process.exit(1); }
console.log("verify-i18n: OK — zero missing keys, zero Arabic leak");
