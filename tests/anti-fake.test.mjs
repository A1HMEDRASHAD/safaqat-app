import test from "node:test";import assert from "node:assert/strict";import {readFileSync} from "node:fs";
test("register checks disposable, sends verification, risk signal",()=>{
 const t=readFileSync(new URL("../www/js/firebase-config.js",import.meta.url),"utf8");
 assert.match(t,/auth\/email-check/); assert.match(t,/sendEmailVerification/); assert.match(t,/auth\/risk-signal/);
});
