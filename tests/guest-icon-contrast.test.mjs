import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
const read=(p)=>fs.readFileSync(new URL("../"+p,import.meta.url),"utf8");
test("guest avatar icon inherits banner button color, never fixed white",()=>{
 const app=read("www/css/saad-app.css"), banner=read("www/css/smart-banner.css"), html=read("www/index.html");
 const block=app.match(/\.header-avatar-placeholder \{[^}]+\}/)[0];
 assert.ok(block.includes("color: inherit"),block);
 assert.ok(!block.includes("--text-inverse"),block);
 assert.ok(banner.includes(".saad-header .header-avatar-placeholder{color:inherit!important}"));
 assert.ok(banner.includes("stroke:currentColor"));
 // button itself: dark icon on light glass, light icon on dark glass
 assert.ok(banner.includes('html[data-sfq-theme="light"] .saad-header .header-circle-btn,html[data-sfq-theme="light"] .saad-header .header-avatar-btn{'));
 assert.ok(banner.includes("color:#211417!important"));
 assert.ok(banner.includes("color:#FFF8F4!important"));
 assert.ok(html.includes("20261221guesticon1"));
});
