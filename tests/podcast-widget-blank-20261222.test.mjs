import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const cfg = fs.readFileSync(path.join(ROOT, "scripts/configure-android.mjs"), "utf8");

function generate() {
  const start = cfg.indexOf("function writeSaadWidgets()");
  const end = cfg.indexOf("\n/* Task 12:", start);
  assert.ok(start > 0 && end > start);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "saad-pod-widget-"));
  const javaDir = path.join(tmp, "java/com/safaqatkitabiya/saad");
  const resDir = path.join(tmp, "res");
  const ctx = vm.createContext({
    fs, path,
    console: { log() {}, warn() {}, error() {} },
    JAVA_PKG_DIR: javaDir, RES_DIR: resDir,
    ensureDir: (d) => fs.mkdirSync(d, { recursive: true })
  });
  vm.runInContext(`${cfg.slice(start, end)}\nwriteSaadWidgets();`, ctx);
  return { javaDir, resDir };
}

test("podcast widget is never a blank dark card", () => {
  const { javaDir, resDir } = generate();
  for (const layout of ["widget_podcast.xml", "widget_podcast_slim.xml", "widget_podcast_large.xml"]) {
    const xml = fs.readFileSync(path.join(resDir, "layout", layout), "utf8");
    // Visible default text before any update / if config is cancelled.
    assert.match(xml, /widget_title"[^>]*android:text="@string\/saad_widget_podcast_empty"|android:text="@string\/saad_widget_podcast_empty"/, layout);
    assert.match(xml, /@\+id\/widget_content/, layout);
    assert.match(xml, /@\+id\/widget_controls/, layout);
    assert.match(xml, /@\+id\/widget_toggle/, layout);
  }
  const provider = fs.readFileSync(
    path.join(javaDir, "widgets/SaadPodcastWidgetProvider.java"), "utf8");
  // Single-size build, not the triple-bitmap SizeF map that One UI blanked.
  assert.match(provider, /buildResponsive\(Context ctx, AppWidgetManager mgr/);
  assert.match(provider, /selectSizeBucket\(opts\)/);
  // Failure fallback is a plain visible player.
  assert.match(provider, /catch \(Exception e\) \{[\s\S]*widget_podcast_empty/);
  assert.match(provider, /setViewVisibility\(R\.id\.widget_content, View\.VISIBLE\)/);
  // Empty episode title falls back to the podcast name; cover+controls
  // can never both be hidden into an empty card.
  assert.match(provider, /epTitle\.isEmpty\(\)/);
  assert.match(provider, /if \(!showCover && !showControls\) showControls = true/);
  // Scrim lightened from near-opaque dark.
  const scrim = fs.readFileSync(path.join(resDir, "drawable/widget_podcast_scrim.xml"), "utf8");
  assert.doesNotMatch(scrim, /#DB16080D|#BA1F0B12/);
});
