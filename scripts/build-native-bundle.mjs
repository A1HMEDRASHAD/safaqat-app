import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const WWW_DIR = path.join(ROOT_DIR, "www");
const DIST_DIR = path.join(ROOT_DIR, "dist-native");
const NODE_MODULES = path.join(ROOT_DIR, "node_modules");

const ARABIC_UNICODE_RANGE =
  "U+0600-06FF, U+0750-077F, U+0870-088E, U+0890-0891, U+0898-08E1, U+08E3-08FF, U+200C-200E, U+2010-2011, U+204F, U+2E41, U+FB50-FDFF, U+FE70-FE74, U+FE76-FEFC";
const LATIN_UNICODE_RANGE =
  "U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+2074, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD";

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function copyDirRecursive(src, dest, { skipDirs = new Set() } = {}) {
  if (!fs.existsSync(src)) return;
  ensureDir(dest);
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.isDirectory() && skipDirs.has(entry.name)) continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      if (/\.(map|md)$/i.test(entry.name)) continue; // dev-only dead weight
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

/* ============================================================================
 * 1. تضمين الخطوط العربية محلياً (woff2 فقط للغتين العربية واللاتينية لتقليل الحجم)
 * ========================================================================== */
function bundleLocalFonts() {
  const fontsOutDir = path.join(DIST_DIR, "vendor", "fonts");
  ensureDir(fontsOutDir);

  const fontSpecs = [
    { pkg: "amiri", family: "Amiri", weights: [400, 700], styles: ["normal", "italic"] },
    { pkg: "ibm-plex-sans-arabic", family: "IBM Plex Sans Arabic", weights: [400, 500, 600, 700], styles: ["normal"] },
    { pkg: "tajawal", family: "Tajawal", weights: [400, 500, 700, 800], styles: ["normal"] }
  ];

  const cssRules = [];
  let copiedCount = 0;

  for (const spec of fontSpecs) {
    const filesDir = path.join(NODE_MODULES, "@fontsource", spec.pkg, "files");
    if (!fs.existsSync(filesDir)) {
      console.warn(`[SAAD Build] Font package missing: @fontsource/${spec.pkg}`);
      continue;
    }

    const availableFiles = fs.readdirSync(filesDir);

    for (const subset of ["arabic", "latin"]) {
      const unicodeRange = subset === "arabic" ? ARABIC_UNICODE_RANGE : LATIN_UNICODE_RANGE;

      for (const weight of spec.weights) {
        for (const style of spec.styles) {
          const expected = `${spec.pkg}-${subset}-${weight}-${style}.woff2`;
          if (!availableFiles.includes(expected)) continue;

          fs.copyFileSync(path.join(filesDir, expected), path.join(fontsOutDir, expected));
          copiedCount += 1;

          cssRules.push(`@font-face {
  font-family: '${spec.family}';
  font-style: ${style};
  font-weight: ${weight};
  font-display: swap;
  src: url('./${expected}') format('woff2');
  unicode-range: ${unicodeRange};
}`);
        }
      }
    }
  }

  fs.writeFileSync(path.join(fontsOutDir, "fonts.css"), cssRules.join("\n\n"), "utf8");
  console.log(`[SAAD Build] Bundled ${copiedCount} local woff2 font files.`);
}

/* ============================================================================
 * 2. تضمين أيقونات Lucide ومحرك القراءة PDF.js + CMaps + JSZip محلياً
 * ========================================================================== */
async function bundleLocalVendors() {
  const vendorDir = path.join(DIST_DIR, "vendor");
  ensureDir(vendorDir);

  // 2.1 Lucide UMD
  const lucideCandidates = [
    path.join(NODE_MODULES, "lucide", "dist", "umd", "lucide.min.js"),
    path.join(NODE_MODULES, "lucide", "dist", "umd", "lucide.js")
  ];
  const lucideSrc = lucideCandidates.find((p) => fs.existsSync(p));
  if (!lucideSrc) throw new Error("lucide UMD bundle not found in node_modules/lucide.");
  fs.copyFileSync(lucideSrc, path.join(vendorDir, "lucide.min.js"));

  // 2.2 PDF.js + Worker + Arabic CMaps + Standard Fonts
  const pdfSrcRoot = path.join(NODE_MODULES, "pdfjs-dist");
  const pdfDestRoot = path.join(vendorDir, "pdfjs");
  ensureDir(path.join(pdfDestRoot, "build"));

  const pdfBuildFiles = ["pdf.min.mjs", "pdf.worker.min.mjs"];
  for (const f of pdfBuildFiles) {
    const srcFile = path.join(pdfSrcRoot, "build", f);
    if (!fs.existsSync(srcFile)) throw new Error(`Missing PDF.js file: ${srcFile}`);
    fs.copyFileSync(srcFile, path.join(pdfDestRoot, "build", f));
  }

  copyDirRecursive(path.join(pdfSrcRoot, "cmaps"), path.join(pdfDestRoot, "cmaps"));
  copyDirRecursive(path.join(pdfSrcRoot, "standard_fonts"), path.join(pdfDestRoot, "standard_fonts"));

  // 2.3 JSZip من نسخته الجاهزة للمتصفح (بدون أي اعتماد على Node stream)
  const jszipDist = path.join(NODE_MODULES, "jszip", "dist", "jszip.min.js");
  if (!fs.existsSync(jszipDist)) {
    throw new Error(`Missing JSZip browser dist file: ${jszipDist}`);
  }

  await esbuild.build({
    stdin: {
      contents: `import JSZip from "./node_modules/jszip/dist/jszip.min.js"; export default JSZip;`,
      resolveDir: ROOT_DIR,
      loader: "js"
    },
    bundle: true,
    minifyWhitespace: true,
    minifySyntax: true,
    minifyIdentifiers: false,
    keepNames: true,
    charset: "utf8",
    format: "esm",
    platform: "browser",
    target: ["chrome100", "es2020"],
    outfile: path.join(vendorDir, "jszip.mjs")
  });

  console.log("[SAAD Build] Bundled local Lucide, PDF.js (+CMaps), and JSZip.");
}

/* ============================================================================
 * 3. تجميع التطبيق مع جسور Capacitor وFirebase محلياً في حزمة فورية واحدة
 * ========================================================================== */
async function bundleAppJavaScript() {
  const jsOutDir = path.join(DIST_DIR, "js");
  ensureDir(jsOutDir);

  const virtualEntryCode = `
import { Capacitor, registerPlugin } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Haptics, ImpactStyle, NotificationType } from "@capacitor/haptics";
import { Share } from "@capacitor/share";
import { Filesystem, Directory } from "@capacitor/filesystem";
import { StatusBar, Style } from "@capacitor/status-bar";
import { SplashScreen } from "@capacitor/splash-screen";
import { LocalNotifications } from "@capacitor/local-notifications";
import { PushNotifications } from "@capacitor/push-notifications";
import { FirebaseAuthentication } from "@capacitor-firebase/authentication";

const SaadNative = registerPlugin("SaadNative");
const KeepAwake = {
  keepAwake: () => SaadNative.setKeepAwake({ enabled: true }),
  allowSleep: () => SaadNative.setKeepAwake({ enabled: false })
};

window.__SAAD_NATIVE__ = {
  isNative: Capacitor.isNativePlatform(),
  platform: Capacitor.getPlatform(),
  Capacitor,
  App,
  Haptics,
  ImpactStyle,
  NotificationType,
  Share,
  Filesystem,
  Directory,
  StatusBar,
  StatusBarStyle: Style,
  SplashScreen,
  LocalNotifications,
  PushNotifications,
  KeepAwake,
  FirebaseAuthentication,
  SaadNative
};

import "./www/js/app.js";
`;

  const saadRewritePlugin = {
    name: "saad-offline-rewrite",
    setup(build) {
      build.onResolve(
        { filter: /^https:\/\/www\.gstatic\.com\/firebasejs\/[^/]+\/firebase-([a-z0-9-]+)\.js$/i },
        (args) => {
          const match = /firebase-([a-z0-9-]+)\.js$/i.exec(args.path);
          const sub = match ? match[1] : "app";
          return build.resolve(`firebase/${sub}`, {
            resolveDir: ROOT_DIR,
            kind: args.kind
          });
        }
      );

      build.onLoad({ filter: /[\\/]www[\\/]js[\\/].+\.js$/ }, async (args) => {
        let code = await fs.promises.readFile(args.path, "utf8");
        code = code.replace(
          /https:\/\/cdn\.jsdelivr\.net\/npm\/pdfjs-dist@[^"'`\/]+/g,
          "/vendor/pdfjs"
        );
        code = code.replace(
          /https:\/\/cdn\.jsdelivr\.net\/npm\/jszip@[^"'`]+/g,
          "/vendor/jszip.mjs"
        );
        return { contents: code, loader: "js" };
      });
    }
  };

  await esbuild.build({
    stdin: {
      contents: virtualEntryCode,
      resolveDir: ROOT_DIR,
      sourcefile: "saad-native-entry.js",
      loader: "js"
    },
    bundle: true,
    minifyWhitespace: true,
    minifySyntax: true,
    minifyIdentifiers: false,
    keepNames: true,
    charset: "utf8",
    sourcemap: false,
    format: "esm",
    platform: "browser",
    target: ["chrome100", "es2020"],
    external: ["/vendor/*", "./vendor/*"],
    outfile: path.join(jsOutDir, "app.bundle.js"),
    plugins: [saadRewritePlugin],
    define: {
      "process.env.NODE_ENV": '"production"',
      "SAAD_BUILD_VERSION": JSON.stringify(process.env.SAAD_VERSION_NAME || "1.1.1"),
      "SAAD_STORE_BUILD": process.env.SAAD_STORE_BUILD === "true" ? "true" : "false"
    }
  });

  // totp-ui وحدة مستقلة تستورد firebase-config من CDN في الويب؛ تُجمَّع محلياً
  // بنفس إعادة الكتابة حتى لا تشير نسخة APK إلى ملف غير موجود أو CDN.
  await esbuild.build({
    entryPoints: [path.join(WWW_DIR, "js", "totp-ui.js")],
    bundle: true,
    minifyWhitespace: true,
    minifySyntax: true,
    minifyIdentifiers: false,
    keepNames: true,
    charset: "utf8",
    sourcemap: false,
    format: "esm",
    platform: "browser",
    target: ["chrome100", "es2020"],
    external: ["/vendor/*", "./vendor/*"],
    outfile: path.join(jsOutDir, "totp-ui.js"),
    plugins: [saadRewritePlugin],
    define: { "process.env.NODE_ENV": '"production"' }
  });

  console.log("[SAAD Build] Bundled app.bundle.js + totp-ui.js with local Firebase & Capacitor plugins.");
}

/* ============================================================================
 * 4. تجهيز index.html المحلي الخالي من أي طلبات CDN عند الإقلاع
 * ========================================================================== */
// حارس إقلاع: أي سكربت محلي في index الأصلي يجب أن يوجد فعلياً في dist-native،
// وإلا يفشل البناء بدل شحن APK بشاشة فارغة (حادثة 1.3.0).
function validateNativeIndexHtml(html) {
  if (!html.includes("./js/app.bundle.js")) {
    throw new Error("[SAAD Build] Native index does not reference ./js/app.bundle.js; app.js replacement failed.");
  }
  if (/(?:unpkg\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)/i.test(html)) {
    throw new Error("[SAAD Build] Native index still references a CDN at startup.");
  }
  const missing = [];
  for (const match of html.matchAll(/<script[^>]*\ssrc="([^"]+)"/gi)) {
    const src = match[1].split("?")[0];
    if (/^(?:https?:)?\/\//i.test(src) || src.startsWith("data:")) continue;
    const rel = src.replace(/^\.\//, "");
    if (!fs.existsSync(path.join(DIST_DIR, rel))) missing.push(src);
  }
  if (missing.length) {
    throw new Error(`[SAAD Build] Native index references missing local scripts: ${missing.join(", ")}`);
  }
}

function buildNativeIndexHtml() {
  const srcHtmlPath = path.join(WWW_DIR, "index.html");
  let html = fs.readFileSync(srcHtmlPath, "utf8");

  html = html.replace(/<link[^>]*fonts\.googleapis\.com[^>]*>\s*/gi, "");
  html = html.replace(/<link[^>]*fonts\.gstatic\.com[^>]*>\s*/gi, "");
  html = html.replace(
    /<title>([\s\S]*?)<\/title>/i,
    `<title>$1</title>\n  <link rel="stylesheet" href="./vendor/fonts/fonts.css" />`
  );

  html = html.replace(
    /<script[^>]*unpkg\.com\/lucide[^>]*><\/script>/i,
    `<script src="./vendor/lucide.min.js" defer></script>`
  );

  html = html.replace(
    /<script\s+type="module"\s+src="\.\/js\/app\.js(?:\?[^"]*)?"\s*><\/script>/i,
    `<script type="module" src="./js/app.bundle.js"></script>`
  );

  validateNativeIndexHtml(html);
  fs.writeFileSync(path.join(DIST_DIR, "index.html"), html, "utf8");
  console.log("[SAAD Build] Generated local-first dist-native/index.html.");
}

async function minifyDistCss() {
  const cssDir = path.join(DIST_DIR, "css");
  if (!fs.existsSync(cssDir)) return;
  for (const f of fs.readdirSync(cssDir).filter((n) => n.endsWith(".css"))) {
    const src = fs.readFileSync(path.join(cssDir, f), "utf8");
    const out = await esbuild.transform(src, { loader: "css", minify: true });
    fs.writeFileSync(path.join(cssDir, f), out.code, "utf8");
  }
}

async function main() {
  if (!fs.existsSync(WWW_DIR)) {
    throw new Error(`Source directory not found: ${WWW_DIR}`);
  }

  fs.rmSync(DIST_DIR, { recursive: true, force: true });
  ensureDir(DIST_DIR);

  copyDirRecursive(WWW_DIR, DIST_DIR, { skipDirs: new Set(["js", "locales"]) });
  // السكربتات المستقلة المحمّلة من www/index.html: تُنسخ كما هي إلى dist-native/js
  // (landing/ خارج www أصلاً فلا تدخل APK؛ webDir=dist-native)
  ensureDir(path.join(DIST_DIR, "js"));
  const standaloneScripts = [
    "assistant-profile-brain.js",
    "assistant.js",
    "safety-guide.js",
    "locales-en.js",
    "i18n.js",
    "launch-gates.js",
    "smart-banner.js"
  ];
  for (const scriptName of standaloneScripts) {
    const src = path.join(WWW_DIR, "js", scriptName);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing required standalone script: ${src}`);
    }
    const code = fs.readFileSync(src, "utf8");
    const out = await esbuild.transform(code, {
      loader: "js", minifyWhitespace: true, minifySyntax: true,
      minifyIdentifiers: false, keepNames: true, charset: "utf8", target: ["chrome100", "es2020"]
    });
    fs.writeFileSync(path.join(DIST_DIR, "js", scriptName), out.code, "utf8");
  }
  const copiedHtml = path.join(DIST_DIR, "index.html");
  if (fs.existsSync(copiedHtml)) fs.rmSync(copiedHtml);

  await minifyDistCss();
  bundleLocalFonts();
  await bundleLocalVendors();
  await bundleAppJavaScript();
  buildNativeIndexHtml();

  console.log("[SAAD Build] dist-native/ is ready for Capacitor sync.");
}

main().catch((err) => {
  console.error("[SAAD Build] Failed:", err);
  process.exit(1);
});
