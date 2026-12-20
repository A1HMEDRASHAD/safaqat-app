import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/* حارس شارة التوثيق الصارمة في SAAD والهبوط: isVerified===true وبريد
 * مضاف معاً (hasLinkedEmail من الجسر دون كشف البريد)، شكل verified-crimson
 * مطابق للموقع، وأي شرط ناقص = لا شارة أبداً. */

function jsFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? jsFiles(path) : entry.name.endsWith(".js") ? [path] : [];
  });
}

const FORBIDDEN = [
  /isVerified\s*\|\|/,
  /\|\|\s*Boolean\([^)]*linkedEmail/,
  /isVerifiedAuthor\s*\?/,
  /verified\s*!==\s*false/,
  /verified:\s*d\.verified !== false/,
  /verified-badge/,
  /verified-label/,
  /verified-dot/,
  /#0a7d42/i
];

test("guard: no OR/default verification or legacy badge shape in SAAD + landing", () => {
  const files = [
    ...jsFiles("www/js"),
    "www/css/saad-app.css",
    "landing/app.js",
    "landing/styles.css"
  ];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    for (const pattern of FORBIDDEN) {
      assert.doesNotMatch(source, pattern, `${file} matches forbidden ${pattern}`);
    }
  }
});

test("guard: every SAAD badge call site is gated by a strict helper", () => {
  for (const file of jsFiles("www/js")) {
    if (file.endsWith("core-sync.js")) continue; // تعريف الشارة والمساعدات
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.includes("verifiedBadgeHtml(")) continue;
      assert.match(
        line,
        /(isStrictlyVerifiedAuthor|isBookAuthorVerified|isStrictVerifiedInteraction)\([^)]*\)\s*\?/,
        `${file}: ungated badge: ${line.trim()}`
      );
    }
  }
});

test("guard: SAAD strict helper, normalization and crimson shape match the store", () => {
  const core = readFileSync("www/js/core-sync.js", "utf8");
  assert.match(core, /return author\.isVerified === true && hasLinkedEmail;/);
  assert.match(core, /const isVerified = d\.isVerified === true && hasLinkedEmail;/);
  assert.match(core, /verified: isVerified,/);
  assert.match(core, /class="verified-crimson"/);
  assert.match(core, /verifiedAuthorId:/);
  const css = readFileSync("www/css/saad-app.css", "utf8");
  assert.match(css, /\.verified-crimson \{[^}]*color: var\(--crimson-badge, #C4324B\);/s);
  assert.match(css, /\.verified-crimson i,\s*\.verified-crimson svg \{[^}]*width: 16px;[^}]*height: 16px;[^}]*fill: var\(--crimson-badge, #C4324B\);[^}]*color: #fff;/s);
});

test("guard: landing requires both bridge flags and uses crimson badge", () => {
  const app = readFileSync("landing/app.js", "utf8");
  assert.match(app, /book\.authorVerified === true && book\.authorHasLinkedEmail === true/);
  assert.match(app, /authorVerified:b\.authorVerified===true&&b\.authorHasLinkedEmail===true/);
  assert.match(app, /class="verified-crimson"/);
  const css = readFileSync("landing/styles.css", "utf8");
  assert.match(css, /\.verified-crimson\{[^}]*color:var\(--crimson-badge,#C4324B\)/s);
  assert.match(css, /\.verified-crimson i,\.verified-crimson svg\{[^}]*width:16px;height:16px;fill:var\(--crimson-badge,#C4324B\);color:#fff/s);
});

test("guard: SAAD unverified author page offers light verification request", () => {
  const view = readFileSync("www/js/discovery-engine.js", "utf8");
  assert.match(view, /هل أنت هذا الكاتب؟ وثّق حسابك/);
  assert.match(view, /\[الاسم\]/);
  assert.match(view, /\[البريد\]/);
  assert.match(view, /نسخ الرسالة/);
  assert.match(view, /navigator\.clipboard\.writeText/);
  const start = view.indexOf('container.querySelector("#btn-author-verify-request")');
  const modal = view.slice(start, view.indexOf("data-author-tab", start));
  assert.doesNotMatch(modal, /isVerified|linkedEmail|الكنترول/);
});
