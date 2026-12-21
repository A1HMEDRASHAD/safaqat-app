/* بوابات الإطلاق في SAAD: إعداد/صيانة/حد أدنى، إبلاغ أعطال، دعم بتشخيص،
 * واستحقاق خادمي. لا بيانات حساسة في التشخيص. */
(function () {
  var API = "https://api.safaqatkitabiya.com";
  var VERSION = window.SAAD_APP_VERSION || "1.1.1";
  var VERSION_CODE = Number(window.SAAD_VERSION_CODE || 3);
  var lastError = "";
  function diagnostics() {
    return { appVersion: VERSION, versionCode: VERSION_CODE,
      platform: navigator.platform || "", device: (navigator.userAgent || "").slice(0, 120),
      locale: document.documentElement.lang || navigator.language || "",
      route: location.hash || location.pathname, lastError: lastError.slice(0, 500) };
  }
  function banner(text) {
    if (document.getElementById("saad-gate-banner")) return;
    var el = document.createElement("div");
    el.id = "saad-gate-banner"; el.setAttribute("role", "alert");
    el.style.cssText = "position:fixed;inset-inline:16px;top:calc(var(--safe-area-inset-top, env(safe-area-inset-top, 0px)) + 12px);z-index:9999;background:rgba(163,36,58,.90);backdrop-filter:blur(20px) saturate(1.5);-webkit-backdrop-filter:blur(20px) saturate(1.5);border:1px solid rgba(255,255,255,.28);color:#FFF8F4;padding:14px 18px;border-radius:20px;font:600 15px system-ui;text-align:center;box-shadow:0 12px 32px rgba(0,0,0,.28)";
    el.textContent = text;
    var close = document.createElement("button");
    close.type = "button"; close.textContent = "إغلاق";
    close.setAttribute("aria-label", "إغلاق التنبيه");
    close.style.cssText = "display:block;min-height:44px;margin:10px auto 0;background:rgba(255,248,244,.95);color:#8F1D31;border:0;border-radius:999px;padding:8px 22px;font-weight:700;cursor:pointer";
    close.addEventListener("click", function () { el.remove(); });
    el.appendChild(close);
    document.body.appendChild(el);
  }
  fetch(API + "/config/app?versionCode=" + VERSION_CODE)
    .then(function (r) { return r.json(); })
    .then(function (d) {
      if (!d || !d.ok) return;
      window.SaadAppConfig = d.config;
      if (d.maintenance) banner((d.config && d.config.maintenance && d.config.maintenance.message) || "التطبيق تحت الصيانة مؤقتاً، حاول بعد قليل.");
      else if (d.updateRequired) banner("يتوفر تحديث إلزامي لـ SAAD، حدّث التطبيق للمتابعة.");
    }).catch(function () {});
  var sent = {};
  function reportCrash(message, stack) {
    var key = String(message).slice(0, 120);
    if (sent[key]) return; sent[key] = 1;
    lastError = key;
    try {
      fetch(API + "/crashes/report", { method: "POST", keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.assign({ message: key, stack: String(stack || "").slice(0, 4000) }, diagnostics())) })
        .catch(function () {});
    } catch (_) {}
  }
  window.addEventListener("error", function (e) { reportCrash(e.message || "error", e.error && e.error.stack); });
  window.addEventListener("unhandledrejection", function (e) {
    reportCrash((e.reason && e.reason.message) || String(e.reason || "rejection"), e.reason && e.reason.stack);
  });
  window.SaadSupport = {
    diagnostics: diagnostics,
    openTicket: function (message, email, subject) {
      return fetch(API + "/support/tickets", { method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: message, email: email || "", subject: subject || "طلب دعم",
          diagnostics: diagnostics() }) }).then(function (r) { return r.json(); });
    },
    checkEntitlement: function (bookId, idToken) {
      return fetch(API + "/entitlements/check", { method: "POST",
        headers: Object.assign({ "Content-Type": "application/json" },
          idToken ? { Authorization: "Bearer " + idToken } : {}),
        body: JSON.stringify({ bookId: bookId }) }).then(function (r) { return r.json(); });
    }
  };
})();
