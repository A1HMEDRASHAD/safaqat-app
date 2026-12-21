import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (p) => fs.readFileSync(new URL("../" + p, import.meta.url), "utf8");
test("task05 gateways: native intake, dedupe, cloud share link only", () => {
  const native = read("scripts/configure-android.mjs");
  for (const m of ["consumePendingIncomingFile","deleteLocalImportedFile","shareNative",
    "getFileGatewaysStatus","FileProvider","file_paths.xml","local_books","share_cache",
    "MessageDigest","SHA-256","alreadyImported","errorPayload","singleTask",
    "SAAD_TASK05_GATEWAYS","application/octet-stream","FLAG_GRANT_READ_URI_PERMISSION",
    "ClipData.newRawUri","getCanonicalPath"])
    assert.ok(native.includes(m), m);
  assert.ok(!native.includes('path="offline_cloud'), "cloud vault never in file_paths");
  assert.ok(native.includes('lowerMime.startsWith("text/")'), "existing txt view kept");
  const mod = read("www/js/modules/file-gateways.js");
  assert.ok(mod.includes('"local_device"') && mod.includes("validateBookMagic"));
  assert.ok(mod.includes("saadShareUrl(`book/"), "cloud share is public page link");
  const cloudBranch = mod.slice(mod.indexOf('origin === "safaqat_cloud"'), mod.indexOf('podcast_episode'));
  assert.ok(!cloudBranch.includes("localFileName") && !cloudBranch.includes("options.file"));
  const flags = read("www/js/core/feature-flags.js");
  assert.ok(flags.includes("task05: true") && flags.includes("FEATURE_FILE_GATEWAYS: true"));
  const lib = read("www/js/library-engine.js");
  assert.ok(lib.includes("GATEWAY_MSG.already") && lib.includes("deleteLocalImportedFile"));
});
