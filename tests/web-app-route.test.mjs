import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const worker = await readFile(new URL("../landing/_worker.js", import.meta.url), "utf8");

test("web app route serves the APK www app from main under /app/", () => {
  assert.match(worker, /APP_PREFIX = "\/app"/);
  assert.match(
    worker,
    /raw\.githubusercontent\.com\/A1HMEDRASHAD\/safaqat-app\/main\/www\//,
  );
  assert.match(worker, /assetPath \+= "index\.html"/);
});

test("landing and every other path keep static behaviour", () => {
  assert.match(worker, /env\.ASSETS\.fetch\(request\)/);
});

test("web app is never served stale while Ahmed tests fixes", () => {
  assert.match(worker, /Cache-Control", "no-cache, must-revalidate"/);
  assert.match(worker, /cacheTtl: 0/);
});
