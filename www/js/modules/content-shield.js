/* Task 3: web layer of Strict Content Shield. Native FLAG_SECURE already
   enforced by reader before render; this adds copy/context/print guard and
   recording curtain, cloud books only, fully removed on close/local. */
import { AppEventBus, APP_EVENTS } from "../core/event-bus.js";
import { isCloudProtected } from "../core/content-model.js";
import { NativeAndroidBridge } from "../core/native-bridge.js";
import { isFeatureEnabled } from "../core/feature-flags.js";

const MSG = "محتوى هذا الكتاب محمي — يُرجى إيقاف تسجيل الشاشة لمتابعة القراءة";
let active = false, curtain = null, shieldSeq = 0;
const block = (e) => { if (active) e.preventDefault(); };
const EVENTS = ["copy", "cut", "contextmenu", "dragstart"];

function root() { return document.getElementById("reader-root"); }
function setCurtain(on) {
  const r = root(); if (!r) return;
  if (on && active && !curtain) {
    curtain = document.createElement("div");
    curtain.className = "saad-shield-curtain"; curtain.textContent = MSG;
    r.appendChild(curtain);
  } else if (!on && curtain) { curtain.remove(); curtain = null; }
}
async function enable(item) {
  if (!isFeatureEnabled("task03")) return;
  const mySeq = ++shieldSeq;
  active = true;
  const r = root(); r?.classList.add("saad-cloud-shield-active");
  EVENTS.forEach((t) => r?.addEventListener(t, block, true));
  await NativeAndroidBridge.enableContentShield(item?.id || "").catch(() => {});
  if (mySeq !== shieldSeq && !active) {
    await NativeAndroidBridge.disableContentShield().catch(() => {});
  }
}
async function disable() {
  shieldSeq += 1;
  const was = active; active = false; setCurtain(false);
  const r = root(); r?.classList.remove("saad-cloud-shield-active");
  EVENTS.forEach((t) => r?.removeEventListener(t, block, true));
  if (was) await NativeAndroidBridge.disableContentShield().catch(() => {});
}
export const ContentShield = {
  init() {
    if (this._started) return; this._started = true;
    AppEventBus.on(APP_EVENTS.READER_OPENED, (item) =>
      isCloudProtected(item) ? enable(item) : disable());
    AppEventBus.on(APP_EVENTS.READER_CLOSED, () => disable());
    AppEventBus.on(APP_EVENTS.NATIVE_EVENT_RECEIVED, (d) => {
      if (d?.type === "shieldRecordingDetected") setCurtain(Boolean(d.active));
    });
  },
  isActive: () => active
};
