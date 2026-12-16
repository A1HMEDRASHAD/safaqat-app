(function () {
  "use strict";
  var cfg = window.SAAD_LANDING_CONFIG || {};
  var links = cfg.links || {};
  var dl = cfg.download || {};

  document.querySelectorAll("[data-link]").forEach(function (a) {
    var key = a.getAttribute("data-link");
    if (key === "email" && links.email) a.href = "mailto:" + links.email;
    else if (links[key]) a.href = links[key];
  });

  var btn = document.querySelector("[data-download]");
  var label = document.querySelector("[data-download-label]");
  var note = document.querySelector("[data-download-note]");
  if (btn && dl.url && (dl.mode === "apk" || dl.mode === "play")) {
    btn.href = dl.url;
    btn.removeAttribute("aria-disabled");
    btn.classList.remove("is-pending");
    if (dl.mode === "play") {
      btn.target = "_blank";
      btn.rel = "noopener";
      if (label) label.textContent = "حمّل من Google Play";
      if (note) note.textContent = "متاح الآن على Google Play. الاشتراكات تُشترى من المتجر بحساب موثّق، وتُفتح داخل التطبيق بنفس الحساب.";
    } else {
      btn.setAttribute("download", "");
      if (label) label.textContent = "تحميل التطبيق APK" + (dl.versionLabel ? " — " + dl.versionLabel : "");
      if (note) note.textContent = "تحميل مباشر من دار صفقات كتابية. الاشتراكات تُشترى من المتجر بحساب موثّق، وتُفتح داخل التطبيق بنفس الحساب.";
    }
  } else if (btn) {
    btn.classList.add("is-pending");
    btn.addEventListener("click", function (e) { e.preventDefault(); });
  }

  var year = document.getElementById("year");
  if (year) year.textContent = String(new Date().getFullYear());
})();
