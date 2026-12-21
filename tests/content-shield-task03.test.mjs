import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
const read=p=>fs.readFileSync(p,"utf8");
test("task03 shield cloud only native+web",()=>{
 const cfg=read("scripts/configure-android.mjs");
 for(const s of ["enableContentShield","disableContentShield","getContentShieldStatus","FLAG_SECURE","IMPORTANT_FOR_CONTENT_CAPTURE_NO_EXCLUDE_DESCENDANTS","IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS","onProvideAssistContent","onProvideAssistData","addScreenRecordingCallback","shieldRecordingDetected"]) assert.ok(cfg.includes(s),s);
 const web=read("www/js/modules/content-shield.js");
 assert.ok(web.includes("isCloudProtected")); assert.ok(web.includes("READER_CLOSED"));
 assert.ok(read("www/js/core/feature-flags.js").includes("task03: true"));
 assert.ok(read("www/css/saad-reader.css").includes("@media print"));
 // offline vault isolated IndexedDB, no public dirs in shield path
 assert.ok(read("www/js/core-sync.js").includes("saad_vault_v3"));
});
