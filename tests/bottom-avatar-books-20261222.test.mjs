import { readFileSync } from "node:fs";
import assert from "node:assert";
const app = readFileSync(new URL("../www/js/app.js", import.meta.url), "utf8");
const idx = readFileSync(new URL("../www/index.html", import.meta.url), "utf8");
const shield = readFileSync(new URL("../www/js/modules/cloudflare-read-shield.js", import.meta.url), "utf8");
assert.ok(app.includes("const showLabel = Boolean(item.showLabel)"), "dock icons only");
assert.ok(app.includes("avatarUrl: getUserAvatarUrl()"), "avatar in dock me tab");
// Ahmed 2026-12-22: account removed from the top banner entirely —
// no button in the header markup and no dead wiring left in app.js.
assert.ok(!idx.includes("btn-account-hub"), "no header account button");
assert.ok(!idx.includes("header-user-avatar") && !idx.includes("header-user-icon"), "no header avatar markup");
assert.ok(!app.includes("btn-account-hub") && !app.includes("header-user-"), "no header account wiring in app.js");
assert.ok(!app.includes("btnAccountHub") && !app.includes("headerAvatar"), "no dead header account refs");
const header = idx.slice(idx.indexOf('id="app-header"'), idx.indexOf("</header>"));
assert.ok(header.includes("btn-saad-theme") && header.includes("btn-open-smart-search"), "header keeps theme + search only");
assert.ok(!/user-round|circle-user|account/.test(header), "no account icon in top banner");
assert.ok(shield.includes("cachedBody") && shield.includes("data:cached"), "304 returns cached catalog body");
assert.ok(shield.includes('const tag=cached?etags()[path]:""'), "no If-None-Match without cached body");
console.log("bottom-avatar-books 1/1");
