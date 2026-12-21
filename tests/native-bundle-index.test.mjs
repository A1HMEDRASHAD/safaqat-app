import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const build = fs.readFileSync(path.join(root, "scripts/build-native-bundle.mjs"), "utf8");
const index = fs.readFileSync(path.join(root, "www/index.html"), "utf8");

// حادثة 1.3.0: app.js?v=... لم يطابق نمط الاستبدال، فشُحن APK يشير لملف غير
// موجود وكانت الشاشة فارغة إلا المساعد. هذا الحارس يمنع تكرارها.
test("native bundle replaces cache-busted app.js with app.bundle.js", () => {
  const pattern = /<script\s+type="module"\s+src="\.\/js\/app\.js(?:\?[^"]*)?"\s*><\/script>/i;
  assert.match(index, pattern);
  assert.ok(build.includes(String.raw`app\.js(?:\?[^"]*)?`), "build regex must allow ?v= query");
  assert.ok(build.includes("validateNativeIndexHtml(html)"), "build must validate native index");
});

test("every local script in www/index.html is shipped in dist-native", () => {
  const srcs = [...index.matchAll(/<script[^>]*\ssrc="([^"]+)"/gi)].map((m) => m[1].split("?")[0]);
  for (const src of srcs) {
    if (/^(?:https?:)?\/\//i.test(src)) continue;
    const name = path.basename(src);
    if (name === "app.js") continue; // يُجمَّع إلى app.bundle.js
    if (name === "totp-ui.js") {
      assert.ok(build.includes('outfile: path.join(jsOutDir, "totp-ui.js")'), "totp-ui must be bundled");
      continue;
    }
    assert.ok(build.includes(`"${name}"`), `${name} must be in standaloneScripts copy list`);
  }
});
