import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const css = fs.readFileSync(new URL("../www/css/saad-discovery.css", import.meta.url), "utf8");
test("book detail: offline capsule full size, four icons below, tidy cards", () => {
  assert.ok(css.includes(".detail-secondary-actions {\n  display: grid;\n  grid-template-columns: repeat(4, minmax(0, 1fr));"));
  assert.ok(css.includes(".detail-secondary-actions #btn-detail-offline {\n  grid-column: 1 / -1;"));
  assert.ok(css.includes("min-block-size: 52px;\n  padding: 0 26px;"));
  assert.ok(css.includes(".detail-secondary-actions .icon-btn {"));
  assert.ok(css.includes("block-size: 56px;"));
  assert.ok(css.includes(".glass-card:has(#btn-detail-read) .stat-pill"));
  assert.ok(css.includes(".meta-tile {\n  min-block-size: 84px;"));
});
