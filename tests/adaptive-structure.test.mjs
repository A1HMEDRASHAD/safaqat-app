import test from "node:test";import assert from "node:assert";import fs from "node:fs";
const css=fs.readFileSync(new URL("../www/css/saad-redesign.css",import.meta.url),"utf8");
const land=fs.readFileSync(new URL("../landing/landing-redesign.css",import.meta.url),"utf8");
test("saad web three-tier rail sidebar, landing tablet nav",()=>{
 for(const x of ["width:84px","width:216px","padding-inline-start:244px"])assert.ok(css.includes(x),x);
 assert.ok(land.includes("@media (min-width:768px) and (max-width:1023px)"));});
