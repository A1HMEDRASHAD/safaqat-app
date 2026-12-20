import test from "node:test"; import assert from "node:assert"; import fs from "node:fs";
const app=fs.readFileSync(new URL("../www/js/assistant.js",import.meta.url),"utf8");
const landing=fs.readFileSync(new URL("../landing/assistant.js",import.meta.url),"utf8");
const css=fs.readFileSync(new URL("../www/css/saad-redesign.css",import.meta.url),"utf8");
test("SAAD full page aligned, landing full page sidebar",()=>{
 for(const x of ["sa-page-chat","sa-maintenance","sa-countdown","maintenanceActive"]) assert.ok(app.includes(x),x);
 for(const x of ["sa-panel-full sa-chat-page","sa-chat-sidebar","sa-maintenance","sa-countdown"]) assert.ok(landing.includes(x),x);
 for(const x of ["780px","640px","prefers-reduced-motion","100dvh"]) assert.ok(css.includes(x),x);});
