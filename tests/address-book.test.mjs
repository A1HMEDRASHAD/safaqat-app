import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  MAX_ADDRESSES, normalizeAddress, validateAddress, sortAddresses,
  defaultAddress, planDefaultChange, planDelete, canAddAddress, safeMapsUrl
} from "../www/js/address-book.js";

const base = {
  label: "العمل", recipientName: "سارة", phone: "01000000000",
  country: "مصر", region: "القاهرة", city: "مدينة نصر",
  detail: "شارع كذا، عمارة كذا"
};

test("same schema/logic as store: normalize, validate, default plans", () => {
  assert.deepEqual(validateAddress(base), []);
  assert.ok(validateAddress({ ...base, phone: "12" }).length);
  assert.equal(normalizeAddress({ ...base, mapsUrl: "javascript:x" }).mapsUrl, "");
  assert.equal(safeMapsUrl("https://maps.google.com/?q=1"), "https://maps.google.com/?q=1");
  const list = [
    { id: "b", isDefault: false, createdAt: { seconds: 200 } },
    { id: "a", isDefault: true, createdAt: { seconds: 100 } }
  ];
  assert.equal(sortAddresses(list)[0].id, "a");
  assert.equal(defaultAddress(list).id, "a");
  assert.deepEqual(planDefaultChange(list, "b"), ["a"]);
  assert.deepEqual(planDelete(list, "a"), { promoteId: "b" });
  assert.equal(canAddAddress(Array.from({ length: MAX_ADDRESSES }, (_, i) => ({ id: String(i) }))), false);
});

test("SAAD wiring: settings section, sheet CRUD, same cloud collection", () => {
  const settings = readFileSync(new URL("../www/js/settings-engine.js", import.meta.url), "utf8");
  for (const needle of [
    'collection(db, "users", auth.currentUser.uid, "addresses")',
    "set-addresses-section", "loadSavedAddresses", "openSavedAddressSheet",
    "setDefaultSavedAddress", "deleteSavedAddress", "confirmAction",
    "writeBatch", "عناوين الشحن المحفوظة"
  ]) assert.ok(settings.includes(needle), needle);
});
