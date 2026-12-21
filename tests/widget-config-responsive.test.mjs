import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const cfg = fs.readFileSync(path.join(ROOT, "scripts/configure-android.mjs"), "utf8");
const engine = fs.readFileSync(path.join(ROOT, "www/js/modules/stats-engine.js"), "utf8");

function runWriteSaadWidgetsToTemp() {
  const start = cfg.indexOf("function writeSaadWidgets()");
  const end = cfg.indexOf("\n/* Task 12:", start);
  assert.ok(start > 0 && end > start, "writeSaadWidgets bounds found");
  const fnSource = cfg.slice(start, end);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "saad-widgets-test-"));
  const javaDir = path.join(tmp, "java/com/safaqatkitabiya/saad");
  const resDir = path.join(tmp, "res");
  const ensureDir = (d) => fs.mkdirSync(d, { recursive: true });
  const ctx = vm.createContext({
    fs,
    path,
    console: { log() {}, warn() {}, error() {} },
    JAVA_PKG_DIR: javaDir,
    RES_DIR: resDir,
    ensureDir
  });
  vm.runInContext(`${fnSource}\nwriteSaadWidgets();`, ctx);
  return { tmp, javaDir, resDir, widgetsDir: path.join(javaDir, "widgets") };
}

function checkJavaSource(file, src) {
  // Lexer: strip comments and strings while tracking raw newlines & bracket balance
  const stack = [];
  let i = 0;
  let line = 1;
  const openToClose = { "{": "}", "(": ")", "[": "]" };
  const closeToOpen = { "}": "{", ")": "(", "]": "[" };
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === "\n") { line++; i++; continue; }
    if (c === "/" && n === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && n === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] === "\n") line++;
        i++;
      }
      i += 2;
      continue;
    }
    if (c === '"') {
      i++;
      while (i < src.length && src[i] !== '"') {
        assert.notEqual(src[i], "\n", `${file}:${line} raw newline in string literal`);
        if (src[i] === "\\") i++;
        i++;
      }
      assert.equal(src[i], '"', `${file}:${line} unterminated string literal`);
      i++;
      continue;
    }
    if (c === "'") {
      i++;
      while (i < src.length && src[i] !== "'") {
        assert.notEqual(src[i], "\n", `${file}:${line} raw newline in char literal`);
        if (src[i] === "\\") i++;
        i++;
      }
      assert.equal(src[i], "'", `${file}:${line} unterminated char literal`);
      i++;
      continue;
    }
    if (openToClose[c]) stack.push({ ch: c, line });
    else if (closeToOpen[c]) {
      const top = stack.pop();
      assert.ok(top && top.ch === closeToOpen[c], `${file}:${line} mismatched ${c}`);
    }
    i++;
  }
  assert.equal(stack.length, 0, `${file} unclosed delimiters: ${JSON.stringify(stack)}`);

  // Duplicate imports
  const imports = [...src.matchAll(/^import\s+([^;]+);/gm)].map((m) => m[1].trim());
  assert.equal(new Set(imports).size, imports.length, `${file} has duplicate imports`);

  // No API 26+ java.nio.file
  assert.doesNotMatch(src, /java\.nio\.file|\.toPath\(\)/, `${file} must stay API 24 safe`);

  // Duplicate method signatures (same name + arity at class level)
  const methodRe = /^\s*(?:public|private|protected)\s+(?:static\s+)?(?:synchronized\s+)?(?:abstract\s+)?(?:final\s+)?[\w<>\[\],.\s]+\s+([a-zA-Z_]\w*)\s*\(([^)]*)\)\s*(?:throws\s+[\w,\s]+)?[{;]/gm;
  const seen = new Set();
  for (const m of src.matchAll(methodRe)) {
    const name = m[1];
    if (["if", "for", "while", "switch", "catch", "return", "new"].includes(name)) continue;
    const rawParams = m[2].trim();
    const paramTypes = rawParams
      ? rawParams.split(",").map((p) => p.trim().replace(/\s+[a-zA-Z_]\w*$/, "").replace(/\bfinal\s+/, "").trim()).join(",")
      : "";
    const sig = `${name}(${paramTypes})`;
    assert.ok(!seen.has(sig), `${file} duplicate method signature: ${sig}`);
    seen.add(sig);
  }
}

function checkXmlWellFormed(file, xml) {
  assert.match(xml.trimStart(), /^<\?xml version="1\.0" encoding="utf-8"\?>/, `${file} XML declaration`);
  const stripped = xml.replace(/<\?[\s\S]*?\?>/g, "").replace(/<!--[\s\S]*?-->/g, "");
  const tagRe = /<\/?([a-zA-Z0-9_.:-]+)(?:\s+[^<>]*?)?(\/?)>/g;
  const stack = [];
  for (const m of stripped.matchAll(tagRe)) {
    const full = m[0];
    const name = m[1];
    const selfClose = m[2] === "/";
    if (full.startsWith("</")) {
      const top = stack.pop();
      assert.equal(top, name, `${file} closing </${name}> mismatch (expected </${top}>)`);
    } else if (!selfClose) {
      stack.push(name);
    }
  }
  assert.equal(stack.length, 0, `${file} unclosed XML tags: ${JSON.stringify(stack)}`);
}

function extractLocaleStringsMap() {
  const start = cfg.indexOf("const localeStrings = {");
  const end = cfg.indexOf("};\n  for (const stale", start);
  assert.ok(start > 0 && end > start, "localeStrings found");
  const snippet = cfg.slice(start, end + 2);
  const ctx = vm.createContext({});
  vm.runInContext(`${snippet}\nthis.out = localeStrings;`, ctx);
  return ctx.out;
}

function loadReadingListHelpers() {
  // Extract pure functions directly from stats-engine.js so tests work without browser deps
  const start = engine.indexOf("function safeWidgetCoverUrl(");
  const end = engine.indexOf("export function dayKey(", start);
  assert.ok(start > 0 && end > start, "stats-engine helper slice found");
  const body = engine.slice(start, end)
    .replace(/^export\s+/gm, "");
  const ctx = vm.createContext({ URL });
  vm.runInContext(
    `const num = (v) => Math.max(0, Number(v) || 0);\n${body}\nthis.build = buildContinueReadingList; this.safeCover = safeWidgetCoverUrl;`,
    ctx
  );
  return { buildContinueReadingList: ctx.build, safeWidgetCoverUrl: ctx.safeCover };
}

test("widget manifest & provider XML configure activity + reconfigurable + responsive bounds", () => {
  // Separate idempotent manifest block for SaadWidgetConfigActivity
  assert.match(cfg, /if \(!xml\.includes\("SaadWidgetConfigActivity"\)\)/);
  const actMatch = cfg.match(/<activity[\s\S]*?SaadWidgetConfigActivity[\s\S]*?<\/activity>/);
  assert.ok(actMatch, "SaadWidgetConfigActivity declared in manifest");
  const actXml = actMatch[0];
  assert.match(actXml, /android:exported="true"/);
  assert.match(actXml, /android\.appwidget\.action\.APPWIDGET_CONFIGURE/);
  assert.match(actXml, /android:theme="@style\/Theme\.Saad\.WidgetConfig"/);
  assert.match(actXml, /android:excludeFromRecents="true"/);
  assert.match(actXml, /android:taskAffinity=""/);
  assert.doesNotMatch(actXml, /singleTask|singleInstance/, "singleTask breaks setResult");
  assert.doesNotMatch(actXml, /screenOrientation/, "translucent activity must not pin orientation (API 26+)");
  // Ensure global AppTheme.NoActionBar regex never rewrites Theme.Saad.WidgetConfig
  assert.equal(
    'android:theme="@style/Theme.Saad.WidgetConfig"'.replace(
      /android:theme="@style\/AppTheme\.NoActionBar(?:Launch)?"/g,
      'android:theme="@style/Theme.Saad.Starting"'
    ),
    'android:theme="@style/Theme.Saad.WidgetConfig"'
  );

  // Providers generated by writeSaadWidgets
  const { tmp, resDir } = runWriteSaadWidgetsToTemp();
  try {
    for (const infoName of [
      "widget_continue_reading_info.xml",
      "widget_podcast_info.xml",
      "widget_stats_info.xml"
    ]) {
      const xml = fs.readFileSync(path.join(resDir, "xml", infoName), "utf8");
      checkXmlWellFormed(infoName, xml);
      assert.match(xml, /android:configure="com\.safaqatkitabiya\.saad\.widgets\.SaadWidgetConfigActivity"/);
      assert.match(xml, /android:widgetFeatures="reconfigurable"/);
      assert.match(xml, /android:minResizeWidth="180dp"/);
      assert.match(xml, /android:minResizeHeight="44dp"/);
      assert.match(xml, /android:maxResizeWidth="560dp"/);
      assert.match(xml, /android:maxResizeHeight="440dp"/);
      assert.match(xml, /android:targetCellWidth="4"/);
      assert.match(xml, /android:targetCellHeight="2"/);
      assert.match(xml, /android:updatePeriodMillis="0"/);
      assert.match(xml, /android:resizeMode="horizontal\|vertical"/);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("generated widget Java classes pass static checks, prefs cleanup, and responsive selection", () => {
  const { tmp, widgetsDir, resDir } = runWriteSaadWidgetsToTemp();
  try {
    const javaFiles = fs.readdirSync(widgetsDir).filter((f) => f.endsWith(".java"));
    assert.deepEqual(
      javaFiles.sort(),
      [
        "SaadContinueReadingWidgetProvider.java",
        "SaadPodcastWidgetProvider.java",
        "SaadStatsWidgetProvider.java",
        "SaadWidgetActionReceiver.java",
        "SaadWidgetBase.java",
        "SaadWidgetConfigActivity.java",
        "SaadWidgetDataStore.java",
        "SaadWidgetPrefs.java"
      ]
    );
    const allJava = {};
    for (const f of javaFiles) {
      const src = fs.readFileSync(path.join(widgetsDir, f), "utf8");
      checkJavaSource(f, src);
      allJava[f] = src;
    }

    // No Compose/Glance/Material3 dependencies or imports
    assert.doesNotMatch(
      Object.values(allJava).join("\n"),
      /androidx\.glance|androidx\.compose|compose-bom|material3/i
    );

    // Config activity contract
    const act = allJava["SaadWidgetConfigActivity.java"];
    assert.match(act, /setResult\(RESULT_CANCELED\)/);
    assert.match(act, /INVALID_APPWIDGET_ID/);
    assert.match(act, /setResult\(RESULT_OK, resultValue\)/);
    assert.match(act, /EXTRA_APPWIDGET_ID/);
    assert.match(act, /SaadWidgetDataStore\.updateWidget\(this, appWidgetId\)/);
    assert.match(act, /SaadWidgetPrefs\.setGlass/);
    assert.match(act, /SaadWidgetPrefs\.setShowCover/);
    assert.match(act, /SaadWidgetPrefs\.setReadingMode/);
    assert.match(act, /SaadWidgetPrefs\.setStatsFocus/);
    assert.match(act, /SaadWidgetPrefs\.setShowControls/);

    // Prefs defaults match current look + delete cleans all 6 per-id keys
    const prefs = allJava["SaadWidgetPrefs.java"];
    assert.match(prefs, /getString\(kGlass\(id\), GLASS_FROSTED\)/);
    assert.match(prefs, /getBoolean\(kCover\(id\), true\)/);
    assert.match(prefs, /getString\(kReadingMode\(id\), READING_LIST\)/);
    assert.match(prefs, /getString\(kStatsFocus\(id\), STATS_TODAY\)/);
    assert.match(prefs, /getBoolean\(kControls\(id\), true\)/);
    assert.match(prefs, /getBoolean\(kArtworkBg\(id\), true\)/);
    for (const k of ["kGlass", "kCover", "kReadingMode", "kStatsFocus", "kControls", "kArtworkBg"]) {
      assert.match(prefs, new RegExp(`\\.remove\\(${k}\\(id\\)\\)`), `delete removes ${k}`);
    }

    // Base responsive lifecycle + API 31+ SizeF map + pre-31 fallback + onDeleted cleanup
    const base = allJava["SaadWidgetBase.java"];
    assert.match(base, /onAppWidgetOptionsChanged/);
    assert.match(base, /onDeleted[\s\S]*SaadWidgetPrefs\.deleteAll\(ctx, appWidgetIds\)/);
    assert.match(base, /Build\.VERSION\.SDK_INT >= 31/);
    assert.match(base, /new RemoteViews\(views\)/);
    assert.match(base, /selectSizeBucket\(opts\)/);
    assert.match(base, /if \(minH <= 0\) return SIZE_MEDIUM;/);
    assert.match(base, /if \(minH < 84\) return SIZE_SLIM;/);
    assert.match(base, /if \(minH < 168\) return SIZE_MEDIUM;/);
    assert.match(base, /return SIZE_LARGE;/);

    // Binder safety: RGB_565 + bounded thumbBitmap
    assert.match(allJava["SaadWidgetDataStore.java"], /Bitmap\.Config\.RGB_565/);
    assert.match(allJava["SaadWidgetDataStore.java"], /inSampleSize/);

    // Large reading list opens per-book route with unique per-widget request codes
    const reading = allJava["SaadContinueReadingWidgetProvider.java"];
    assert.match(reading, /continueReadingList/);
    assert.match(reading, /saad:\/\/continue-reading\?id=/);
    assert.match(reading, /widgetRequestCode\(PI_BASE, appWidgetId, 8 \+ i\)/);

    // Verify all XML layouts, drawables, colors, and styles are well-formed and referenced IDs exist
    const layoutDir = path.join(resDir, "layout");
    const layoutIds = {};
    for (const f of fs.readdirSync(layoutDir).filter((x) => x.endsWith(".xml"))) {
      const xml = fs.readFileSync(path.join(layoutDir, f), "utf8");
      checkXmlWellFormed(f, xml);
      layoutIds[f.replace(/\.xml$/, "")] = new Set([...xml.matchAll(/android:id="@\+id\/([a-zA-Z0-9_]+)"/g)].map((m) => m[1]));
    }
    for (const required of [
      "widget_continue_reading_slim", "widget_continue_reading", "widget_continue_reading_large",
      "widget_podcast_slim", "widget_podcast", "widget_podcast_large",
      "widget_stats_slim", "widget_stats", "widget_stats_large",
      "activity_widget_config"
    ]) {
      assert.ok(layoutIds[required], `missing layout ${required}`);
    }

    const drawables = new Set(
      fs.readdirSync(path.join(resDir, "drawable")).filter((x) => x.endsWith(".xml")).map((x) => {
        const xml = fs.readFileSync(path.join(resDir, "drawable", x), "utf8");
        checkXmlWellFormed(x, xml);
        return x.replace(/\.xml$/, "");
      })
    );
    const lightColorsXml = fs.readFileSync(path.join(resDir, "values/widget_colors.xml"), "utf8");
    const nightColorsXml = fs.readFileSync(path.join(resDir, "values-night/widget_colors.xml"), "utf8");
    checkXmlWellFormed("values/widget_colors.xml", lightColorsXml);
    checkXmlWellFormed("values-night/widget_colors.xml", nightColorsXml);
    const lightColors = new Set([...lightColorsXml.matchAll(/<color name="([^"]+)">/g)].map((m) => m[1]));
    const nightColors = new Set([...nightColorsXml.matchAll(/<color name="([^"]+)">/g)].map((m) => m[1]));
    assert.deepEqual([...lightColors].sort(), [...nightColors].sort(), "light/night widget_colors parity");

    checkXmlWellFormed("values/styles_widget.xml", fs.readFileSync(path.join(resDir, "values/styles_widget.xml"), "utf8"));
    checkXmlWellFormed("values-night/styles_widget.xml", fs.readFileSync(path.join(resDir, "values-night/styles_widget.xml"), "utf8"));

    // Check @drawable/, @color/, @layout/ references across generated widget XML & Java
    const combined = Object.values(allJava).join("\n");
    for (const m of combined.matchAll(/R\.layout\.([a-zA-Z0-9_]+)/g)) {
      assert.ok(layoutIds[m[1]], `Java references missing layout R.layout.${m[1]}`);
    }
    for (const m of combined.matchAll(/R\.drawable\.([a-zA-Z0-9_]+)/g)) {
      assert.ok(drawables.has(m[1]), `Java references missing drawable R.drawable.${m[1]}`);
    }
    for (const m of combined.matchAll(/R\.color\.([a-zA-Z0-9_]+)/g)) {
      assert.ok(lightColors.has(m[1]), `Java references missing color R.color.${m[1]}`);
    }
    // Every R.id.* referenced by each provider exists in at least one of its 3 layouts
    const unionIds = (...names) => new Set(names.flatMap((n) => [...layoutIds[n]]));
    for (const [javaFile, names] of [
      ["SaadContinueReadingWidgetProvider.java", ["widget_continue_reading_slim", "widget_continue_reading", "widget_continue_reading_large"]],
      ["SaadPodcastWidgetProvider.java", ["widget_podcast_slim", "widget_podcast", "widget_podcast_large"]],
      ["SaadStatsWidgetProvider.java", ["widget_stats_slim", "widget_stats", "widget_stats_large"]]
    ]) {
      const valid = unionIds(...names);
      for (const m of allJava[javaFile].matchAll(/R\.id\.([a-zA-Z0-9_]+)/g)) {
        assert.ok(valid.has(m[1]), `${javaFile} references missing id ${m[1]}`);
      }
    }
    // Check key IDs referenced by config activity exist in activity_widget_config.xml
    for (const m of allJava["SaadWidgetConfigActivity.java"].matchAll(/R\.id\.([a-zA-Z0-9_]+)/g)) {
      assert.ok(layoutIds.activity_widget_config.has(m[1]), `ConfigActivity references missing id ${m[1]}`);
    }
    // Check XML @color/ and @drawable/ references resolve
    for (const dir of ["layout", "drawable"]) {
      const d = path.join(resDir, dir);
      for (const f of fs.readdirSync(d).filter((x) => x.endsWith(".xml"))) {
        const xml = fs.readFileSync(path.join(d, f), "utf8");
        for (const m of xml.matchAll(/@color\/([a-zA-Z0-9_]+)/g)) {
          assert.ok(lightColors.has(m[1]), `${f} missing @color/${m[1]}`);
        }
        for (const m of xml.matchAll(/@drawable\/([a-zA-Z0-9_]+)/g)) {
          assert.ok(drawables.has(m[1]), `${f} missing @drawable/${m[1]}`);
        }
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("trilingual widget strings have parity across values/ar/en/tr and no Arabic leaks", () => {
  const locales = extractLocaleStringsMap();
  const widgetKeys = Object.keys(locales.values).filter((k) => k.startsWith("widget_"));
  assert.ok(widgetKeys.length >= 30, "expected >=30 widget string keys");
  for (const dir of ["values", "values-ar", "values-en", "values-tr"]) {
    const keys = Object.keys(locales[dir]).filter((k) => k.startsWith("widget_"));
    assert.deepEqual(keys.sort(), widgetKeys.sort(), `${dir} widget key parity`);
    for (const k of keys) {
      const val = String(locales[dir][k] || "").trim();
      assert.ok(val.length > 0, `${dir}.${k} non-empty`);
      if (dir !== "values-ar") {
        assert.doesNotMatch(val, /[\u0600-\u06FF]/, `${dir}.${k} must not contain Arabic: ${val}`);
      }
    }
  }
  // Every @string/saad_widget_* used in generated widget files must be wired into entries map
  const { tmp, widgetsDir, resDir } = runWriteSaadWidgetsToTemp();
  try {
    const usedStrings = new Set();
    const scanText = (t) => {
      for (const m of t.matchAll(/(?:R\.string\.|@string\/)(saad_widget_[a-zA-Z0-9_]+)/g)) {
        usedStrings.add(m[1]);
      }
    };
    for (const f of fs.readdirSync(widgetsDir).filter((x) => x.endsWith(".java"))) {
      scanText(fs.readFileSync(path.join(widgetsDir, f), "utf8"));
    }
    for (const sub of ["layout", "xml"]) {
      for (const f of fs.readdirSync(path.join(resDir, sub)).filter((x) => x.endsWith(".xml"))) {
        scanText(fs.readFileSync(path.join(resDir, sub, f), "utf8"));
      }
    }
    assert.ok(usedStrings.size > 0);
    for (const name of usedStrings) {
      assert.ok(cfg.includes(`${name}: strings.`), `strings.xml entries missing ${name}`);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("continueReadingList snapshot sanitizes cloud fields, blocks R2/excerpt/finished, caps at 4", () => {
  const { buildContinueReadingList } = loadReadingListHelpers();
  const books = [
    { id: "b1", title: "Book 1", authorName: "Author 1", coverUrl: "https://cdn.safaqatkitabiya.com/b1.jpg", excerpt: "SECRET", fileUrl: "https://pub.r2.dev/b1.epub" },
    { id: "b2", title: "Book 2", authorName: "Author 2", coverUrl: "https://abc.r2.dev/private.jpg" },
    { id: "b3", title: "Book 3", authorName: "Author 3", coverUrl: "https://x.r2.cloudflarestorage.com/b3.jpg" },
    { id: "b4", title: "Book 4", authorName: "Author 4", coverUrl: "https://firebasestorage.googleapis.com/v0/b/x" },
    { id: "b5", title: "Book 5", authorName: "Author 5", coverUrl: "http://insecure.example/b5.jpg" },
    { id: "done", title: "Finished", authorName: "Author D", coverUrl: "https://cdn.safaqatkitabiya.com/d.jpg" }
  ];
  const progress = {
    b1: { percent: 25, page: 10, totalPages: 40, updatedAtMs: 100 },
    b2: { percent: 40, page: 20, totalPages: 50, updatedAtMs: 500 },
    b3: { percent: 60, page: 30, totalPages: 50, updatedAtMs: 400 },
    b4: { percent: 15, page: 8, totalPages: 50, updatedAtMs: 300 },
    b5: { percent: 55, page: 22, totalPages: 40, updatedAtMs: 200 },
    done: { percent: 100, finished: true, updatedAtMs: 999 },
    "../bad": { percent: 50, title: "Evil", updatedAtMs: 900 },
    "local_42": { percent: 12, title: "Local EPUB", authorName: "Me", updatedAtMs: 350, origin: "local_device" },
    empty_unused: { percent: 0, page: 0, updatedAtMs: 0 }
  };
  const list = JSON.parse(JSON.stringify(
    buildContinueReadingList(progress, books, { id: "b1", origin: "safaqat_cloud" }, 4)
  ));
  assert.equal(list.length, 4);
  // lastBook first, then newest updatedAtMs
  assert.deepEqual(list.map((x) => x.bookId), ["b1", "b2", "b3", "local_42"]);
  assert.equal(list[0].coverUrl, "https://cdn.safaqatkitabiya.com/b1.jpg");
  assert.equal(list[1].coverUrl, ""); // r2.dev blocked
  assert.equal(list[2].coverUrl, ""); // r2.cloudflarestorage blocked
  assert.equal(list[3].origin, "local_device");

  // Strict allow-list: zero excerpt/file/audio/R2 fields
  const allowedKeys = new Set([
    "bookId", "origin", "title", "author", "progressPercent", "currentPage", "totalPages", "coverUrl"
  ]);
  for (const row of list) {
    assert.deepEqual(Object.keys(row).sort(), [...allowedKeys].sort());
  }
  const serialized = JSON.stringify(list);
  assert.doesNotMatch(serialized, /SECRET|r2\.dev|r2\.cloudflarestorage|firebasestorage|excerpt|fileUrl|audioUrl/);

  // Honest empty state
  assert.deepEqual(JSON.parse(JSON.stringify(buildContinueReadingList({}, [], null, 4))), []);

  // Native widgetsSyncSnapshot allow-lists continueReadingList and caps at 4
  assert.match(cfg, /optJSONArray\("continueReadingList"\)/);
  assert.match(cfg, /cleanList\.length\(\) < 4/);
  assert.match(cfg, /bid\.contains\("\.\."\)/);
  assert.match(cfg, /snap\.put\("continueReadingList", cleanList\)/);
});

test("podcast widget artwork background, Garnet scrim, config toggle, fallback, and -15/+15 controls", () => {
  const { tmp, widgetsDir, resDir } = runWriteSaadWidgetsToTemp();
  try {
    const podJava = fs.readFileSync(path.join(widgetsDir, "SaadPodcastWidgetProvider.java"), "utf8");
    const storeJava = fs.readFileSync(path.join(widgetsDir, "SaadWidgetDataStore.java"), "utf8");
    const cfgJava = fs.readFileSync(path.join(widgetsDir, "SaadWidgetConfigActivity.java"), "utf8");
    const receiverJava = fs.readFileSync(path.join(widgetsDir, "SaadWidgetActionReceiver.java"), "utf8");

    // Artwork background + Binder-safe roundedBgBitmap (capped to <=200x140)
    assert.match(storeJava, /roundedBgBitmap\(/);
    assert.match(storeJava, /Math\.min\(200, targetW\)/);
    assert.match(storeJava, /Math\.min\(140, targetH\)/);
    assert.match(storeJava, /BitmapShader/);
    assert.match(storeJava, /drawRoundRect/);
    assert.match(storeJava, /if \(!src\.isRecycled\(\)\) src\.recycle\(\)/);

    // Provider toggles between artwork+Garnet scrim and glass fallback cleanly
    assert.match(podJava, /SaadWidgetPrefs\.getArtworkBg\(ctx, appWidgetId\)/);
    assert.match(podJava, /boolean useArtBg = artBg != null/);
    assert.match(podJava, /R\.id\.widget_art_bg, View\.VISIBLE/);
    assert.match(podJava, /R\.id\.widget_art_scrim, View\.VISIBLE/);
    assert.match(podJava, /R\.id\.widget_art_bg, View\.GONE/);
    assert.match(podJava, /R\.id\.widget_art_scrim, View\.GONE/);
    assert.match(podJava, /R\.drawable\.widget_ctrl_art_bg/);
    assert.match(podJava, /R\.drawable\.widget_track_art_bg/);
    assert.match(podJava, /R\.drawable\.widget_pill_art_bg/);
    // Tap artwork/title/root opens episode directly
    assert.match(podJava, /setOnClickPendingIntent\(R\.id\.widget_cover, openEp\)/);
    assert.match(podJava, /setOnClickPendingIntent\(R\.id\.widget_title, openEp\)/);
    assert.match(podJava, /setOnClickPendingIntent\(R\.id\.widget_root, openEp\)/);
    // -15/+15 labels also trigger seek broadcasts on medium/large
    assert.match(podJava, /setOnClickPendingIntent\(R\.id\.widget_rewind_label/);
    assert.match(podJava, /setOnClickPendingIntent\(R\.id\.widget_forward_label/);

    // Config activity exposes artworkBg ONLY for podcast and persists it
    assert.match(cfgJava, /cfg_art_bg_section/);
    assert.match(cfgJava, /SaadWidgetPrefs\.setArtworkBg\(this, appWidgetId, artworkBg\)/);
    assert.match(cfgJava, /R\.drawable\.widget_podcast_scrim/);
    assert.match(cfgJava, /artBgSection\.setVisibility\(View\.VISIBLE\)/);
    assert.match(cfgJava, /artBgSection\.setVisibility\(View\.GONE\)/);

    // Media3 receiver updates snapshot positionMs immediately on -15/+15 seek
    assert.match(receiverJava, /ACTION_REWIND[\s\S]*?ep\.put\("positionMs", target\)/);
    assert.match(receiverJava, /ACTION_FORWARD[\s\S]*?ep\.put\("positionMs", target\)/);

    // Layouts & drawables exist and contain Garnet scrim + -15/+15 LTR labels
    for (const f of ["widget_podcast.xml", "widget_podcast_slim.xml", "widget_podcast_large.xml"]) {
      const xml = fs.readFileSync(path.join(resDir, "layout", f), "utf8");
      checkXmlWellFormed(f, xml);
      assert.match(xml, /@\+id\/widget_art_bg/);
      assert.match(xml, /@\+id\/widget_art_scrim/);
      assert.match(xml, /@drawable\/widget_podcast_scrim/);
      assert.match(xml, /@\+id\/widget_progress_shell/);
      if (f !== "widget_podcast_slim.xml") {
        assert.match(xml, /android:text="-15"/);
        assert.match(xml, /android:text="\+15"/);
        assert.match(xml, /android:textDirection="ltr"/);
      }
    }
    const scrimXml = fs.readFileSync(path.join(resDir, "drawable/widget_podcast_scrim.xml"), "utf8");
    checkXmlWellFormed("widget_podcast_scrim.xml", scrimXml);
    assert.match(scrimXml, /#992A0C16/);
    assert.match(scrimXml, /#DB16080D/);
    for (const d of ["widget_ctrl_art_bg.xml", "widget_track_art_bg.xml", "widget_pill_art_bg.xml"]) {
      checkXmlWellFormed(d, fs.readFileSync(path.join(resDir, "drawable", d), "utf8"));
    }

    // Stats engine preserves podcast artwork & position on cold start and pause
    assert.match(engine, /epProg\.artwork/);
    assert.match(engine, /d\?\.positionMs != null \? num\(d\.positionMs\) : num\(keep\?\.positionMs\)/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
