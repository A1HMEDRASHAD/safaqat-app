import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const core=fs.readFileSync(new URL("../www/js/core-sync.js",import.meta.url),"utf8");
const deep=fs.readFileSync(new URL("../www/js/deeplink-views.js",import.meta.url),"utf8");
test("app reads Cloudflare snapshot not Firestore settings/bundles/packages",()=>{assert.match(core,/catalog\/public\.json/);assert.doesNotMatch(core,/settings", "public/);assert.doesNotMatch(deep,/collection\(db, "(bundles|packages)"/)});
