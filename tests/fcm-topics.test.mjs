import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
const nb=fs.readFileSync(new URL("../www/js/native-bridge.js",import.meta.url),"utf8");
const app=fs.readFileSync(new URL("../www/js/app.js",import.meta.url),"utf8");
test("app subscribes to bridge broadcast topic saad_all",()=>{
  assert.match(nb,/"saad_all", "new_books", "app_updates"/);
  assert.match(app,/topic: "saad_all"/);
  assert.match(nb,/pushNotificationReceived/);
});
