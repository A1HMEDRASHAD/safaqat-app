import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

/* Build 1.5.1 run 42 broke on effectively-final captures in generated
   Java: shareTextFile reassigned `fileName` then captured it in a
   runOnUiThread lambda (SaadNativePlugin lines 1538-1549). Scan every
   Java template in the generator for the same class: a local variable
   or parameter that is assigned more than once and then referenced
   inside a lambda or anonymous class. Class fields are legal captures
   and excluded; blank variables assigned once per if/else branch are
   effectively final in Java but flagged here on purpose -- declare
   them final instead so the pattern stays unambiguous. */
const cfg = fs.readFileSync(
  new URL("../scripts/configure-android.mjs", import.meta.url), "utf8");

const KEYWORDS = new Set(("if else for while return new throw throws try catch " +
  "finally switch case break continue instanceof synchronized assert do this " +
  "super void class interface enum extends implements public private protected " +
  "static final abstract native transient volatile").split(" "));

function strip(src) {
  const out = [...src];
  let i = 0;
  const n = src.length;
  const blank = (a, b) => {
    for (let k = a; k < Math.min(b, n); k++) if (out[k] !== "\n") out[k] = " ";
  };
  while (i < n) {
    if (src.startsWith("//", i)) {
      let j = src.indexOf("\n", i); if (j < 0) j = n;
      blank(i, j); i = j;
    } else if (src.startsWith("/*", i)) {
      let j = src.indexOf("*/", i); j = j < 0 ? n : j + 2;
      blank(i, j); i = j;
    } else if (src[i] === '"' || src[i] === "'") {
      const q = src[i]; let j = i + 1;
      while (j < n) {
        if (src[j] === "\\") { j += 2; continue; }
        if (src[j] === q || src[j] === "\n") break;
        j++;
      }
      blank(i, j + 1); i = j + 1;
    } else if (src.startsWith("${", i)) {
      let j = src.indexOf("}", i); j = j < 0 ? n : j + 1;
      blank(i, j); i = j;
    } else i++;
  }
  return out.join("");
}

function matchBrace(s, open) {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === "{") depth++;
    else if (s[i] === "}" && --depth === 0) return i;
  }
  return s.length - 1;
}

function scanTemplate(body) {
  const s = strip(body);
  const n = s.length;
  const bdepth = new Array(n + 1), pdepth = new Array(n + 1);
  let b = 0, p = 0;
  for (let i = 0; i < n; i++) {
    bdepth[i] = b; pdepth[i] = p;
    if (s[i] === "{") b++; else if (s[i] === "}") b--;
    else if (s[i] === "(") p++; else if (s[i] === ")") p--;
  }
  bdepth[n] = b; pdepth[n] = p;

  const scopes = [];
  for (const m of s.matchAll(/->\s*\{/g)) {
    const o = s.indexOf("{", m.index);
    scopes.push([o, matchBrace(s, o), "lambda"]);
  }
  for (const m of s.matchAll(/\bnew\s+[\w.]+(?:<[^;{}()]*>)?\s*\(/g)) {
    let i = s.indexOf("(", m.index), depth = 0, j = i;
    while (j < n) {
      if (s[j] === "(") depth++;
      else if (s[j] === ")" && --depth === 0) break;
      j++;
    }
    let k = j + 1;
    while (k < n && " \t\r\n".includes(s[k])) k++;
    if (s[k] === "{") scopes.push([k, matchBrace(s, k), "anon"]);
  }
  for (const m of s.matchAll(/->(?!\s*\{)/g)) {
    const end = s.indexOf(";", m.index);
    if (end > 0) scopes.push([m.index + 2, end, "lambda-expr"]);
  }

  const declRe = /(?<![\w.])(final\s+)?((?:[a-z][\w]*\.)*[A-Z][\w]*(?:\s*<[^;{}()=]*>)?(?:\s*\[\])?|int|long|boolean|double|float|byte|short|char|var)\s+([a-zA-Z_]\w*)\s*(?=[=;,\):])/g;
  const decls = new Map();
  for (const m of s.matchAll(declRe)) {
    const name = m[3];
    if (KEYWORDS.has(name)) continue;
    const pos = m.index + m[0].lastIndexOf(name);
    if (bdepth[pos] <= 1 && pdepth[pos] === 0) continue; // class field: legal
    if (!decls.has(name)) decls.set(name, []);
    decls.get(name).push([pos, Boolean(m[1])]);
  }

  const problems = [];
  for (const [o, c, kind] of scopes) {
    const used = new Set(
      [...s.slice(o, c).matchAll(/(?<![\w.])([a-zA-Z_]\w*)/g)].map((m) => m[1]));
    for (const name of used) {
      if (KEYWORDS.has(name) || !decls.has(name)) continue;
      const all = decls.get(name);
      if (all.some(([d]) => d >= o && d <= c)) continue; // shadowed inside
      const cand = all.filter(([d]) => d < o);
      if (!cand.length) continue;
      const [d, isFinal] = cand[cand.length - 1];
      if (isFinal) continue;
      if (pdepth[d] > 0 && bdepth[d] <= 1) {
        const fb = s.indexOf("{", d); // parameter: its method body must contain scope
        if (fb < 0 || !(fb < o && o <= matchBrace(s, fb))) continue;
      } else {
        let min = Infinity;
        for (let i = d; i <= o; i++) min = Math.min(min, bdepth[i]);
        if (min < bdepth[d]) continue; // different block/method
      }
      const assigns = [...s.slice(d, c).matchAll(
        new RegExp(`(?<![\\w.])${name}\\s*(?:[+\\-*/%&|^]?=(?!=)|\\+\\+|--)`, "g"))].length;
      if (assigns > 1) {
        problems.push(`${kind} captures reassigned '${name}' (${assigns} assignments)`);
      }
    }
  }
  return [...new Set(problems)];
}

test("generated Java never captures a reassigned local in a lambda/anon class", () => {
  const chunks = cfg.split("package com.safaqatkitabiya").slice(1);
  assert.ok(chunks.length >= 20, "expected the generated Java templates");
  const problems = [];
  for (const chunk of chunks) {
    const body = chunk.split("\n`;")[0];
    problems.push(...scanTemplate(body));
  }
  assert.deepEqual(problems, []);
  // The run-42 site stays final-copied before the lambda.
  assert.match(cfg, /final String fileName = sanitizedName\.isEmpty\(\)/);
  assert.match(cfg, /final int constant = "success"\.equals\(style\)/);
});
