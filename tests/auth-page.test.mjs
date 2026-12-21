import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const app=fs.readFileSync(new URL("../www/js/app.js",import.meta.url),"utf8");
const css=fs.readFileSync(new URL("../www/css/saad-app.css",import.meta.url),"utf8");
test("login is a native app page (#login), not a sheet",()=>{
 assert.match(app,/page === "login"/); assert.match(app,/renderLoginPage\(container\)/);
 assert.match(app,/data-auth-page/); assert.match(app,/navigate\("login"\)/);
 const prompt=app.slice(app.indexOf("export function promptLogin"),app.indexOf("export function renderLoginPage"));
 assert.doesNotMatch(prompt,/openSheet/);
 assert.match(css,/\.auth-mode-switch/); assert.match(css,/grid-template-columns: 1fr 1fr/);
 assert.match(css,/var\(--sfq-ink/); assert.match(css,/var\(--sfq-surface-raised/);
});
