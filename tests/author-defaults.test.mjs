import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs";
test("SAAD approved author defaults", () => {
  const s = fs.readFileSync("www/js/core-sync.js","utf8");
  assert.match(s, /DEFAULT_AUTHOR_AVATAR = "assets\/author-default-avatar\.svg"/);
  assert.match(s, /DEFAULT_AUTHOR_BANNER = "assets\/author-default-banner\.svg"/);
  assert.match(s, /\|\| DEFAULT_AUTHOR_AVATAR/); assert.match(s, /\|\| DEFAULT_AUTHOR_BANNER/);
  for (const f of ["www/assets/author-default-avatar.svg","www/assets/author-default-banner.svg"]) assert.ok(fs.statSync(f).size > 10000, f);
});
