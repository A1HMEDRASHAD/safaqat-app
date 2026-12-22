import { readFileSync } from "node:fs";
import assert from "node:assert";
const css = readFileSync(new URL("../www/css/saad-redesign.css", import.meta.url), "utf8");
const idx = readFileSync(new URL("../www/index.html", import.meta.url), "utf8");
// الشريط الرئيسي أطول أفقياً على الهاتف فقط، ولا يمس السياقي (فيه اسم «رجوع»)
assert.ok(css.includes(".morphing-dock:not(:has(.dock-item-label)):has(>.dock-item:nth-child(4))"), "scoped to main tabs dock");
assert.ok(css.includes("width:min(560px,calc(100vw - 20px))!important"), "dock wider horizontally");
assert.ok(css.includes("flex:1 1 0!important"), "each icon takes its space");
assert.ok(css.includes(".dock-item.icon-only.active{\n    flex:1.4 1 0!important"), "active capsule takes its space");
assert.ok(css.includes("@media (max-width:767px)"), "phone only, tablet rail untouched");
assert.ok(idx.includes("saad-redesign.css?v=20261222dockwide1"), "cache bust");
console.log("bottom-bar-wide 1/1");
