/* SAAD — إرشاد أمان ذكي عند أول تشغيل
   ينصح المستخدم بلطف بفحص التطبيق عبر Play Protect أو أداة أمان جهازه،
   ويطمئنه أن التطبيق رسمي. يظهر مرة واحدة، مع تذكير مؤجل مرتين كحد أقصى،
   ولا يحجب الاستخدام أبداً. */
(function () {
  'use strict';
  var KEY = 'saad.safetyGuide.v1';
  var MAX_SNOOZES = 2;
  var SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;

  function readState() {
    try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; }
    catch (e) { return {}; }
  }
  function writeState(s) {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {}
  }
  function shouldShow() {
    var s = readState();
    if (s.done) return false;
    if (s.snoozedUntil && Date.now() < s.snoozedUntil) return false;
    return true;
  }

  var SHIELD_SVG =
    '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" ' +
    'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M12 3l7 3v5c0 4.6-3 7.7-7 9-4-1.3-7-4.4-7-9V6z"/>' +
    '<path d="M9.2 12l2 2 3.6-4"/></svg>';

  function buildCard() {
    var wrap = document.createElement('div');
    wrap.id = 'saad-safety-guide';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-label', 'إرشاد أمان التطبيق');
    wrap.style.cssText =
      'position:fixed;inset-inline:14px;bottom:calc(96px + env(safe-area-inset-bottom,0px));' +
      'z-index:2147483000;max-width:520px;margin-inline:auto;' +
      'background:rgba(255,251,248,.92);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);' +
      'border:1px solid rgba(155,28,28,.18);border-radius:26px;' +
      'box-shadow:0 18px 44px rgba(60,10,10,.20);padding:18px 18px 14px;' +
      'font-family:inherit;color:#3a2320;direction:rtl;text-align:right;' +
      'opacity:0;transform:translateY(14px);transition:opacity .45s ease,transform .45s ease;';
    wrap.innerHTML =
      '<div style="display:flex;gap:12px;align-items:flex-start">' +
        '<div style="flex:0 0 auto;width:48px;height:48px;border-radius:16px;display:flex;' +
          'align-items:center;justify-content:center;background:rgba(155,28,28,.10);color:#9B1C1C">' +
          SHIELD_SVG + '</div>' +
        '<div style="min-width:0">' +
          '<div style="font-weight:800;font-size:16px;line-height:1.5">أهلاً بك في SAAD، واطمئن</div>' +
          '<p style="margin:6px 0 0;font-size:13.5px;line-height:1.9;color:#5b423c">' +
            'هذا هو التطبيق الرسمي لدار صفقات كتابية للقراءة باشتراك VIP، ولا شراء داخله. ' +
            'ولراحة بالك ننصحك بفحصه مرة واحدة: اضغط الزر وسنفتح لك شاشة ' +
            'Google Play Protect الرسمية في جهازك، ثم اضغط «فحص». ' +
            'بعض الأنظمة تنبّه عند تثبيت تطبيق جديد، والفحص يطمئنك ويطمئن جهازك.' +
          '</p>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;gap:10px;margin-top:14px">' +
        '<button type="button" data-safety="scan" style="flex:1;border:0;cursor:pointer;' +
          'border-radius:999px;padding:12px 16px;font-family:inherit;font-weight:800;font-size:14px;' +
          'background:#9B1C1C;color:#fff">افحص الآن بـ Play Protect</button>' +
        '<button type="button" data-safety="done" style="flex:0 0 auto;cursor:pointer;' +
          'border-radius:999px;padding:12px 16px;font-family:inherit;font-weight:700;font-size:14px;' +
          'background:transparent;border:1px solid rgba(155,28,28,.35);color:#9B1C1C">فهمت</button>' +
        '<button type="button" data-safety="later" style="flex:0 0 auto;cursor:pointer;' +
          'border-radius:999px;padding:12px 16px;font-family:inherit;font-weight:700;font-size:14px;' +
          'background:transparent;border:1px solid rgba(155,28,28,.35);color:#9B1C1C">ذكّرني لاحقاً</button>' +
      '</div>';
    return wrap;
  }

  /* استدعاء Play Protect الحقيقي عبر الإضافة الأصلية، وبديل إرشادي عند غيابها */
  function openPlayProtect() {
    var plugin = window.Capacitor && window.Capacitor.Plugins &&
      window.Capacitor.Plugins.SaadNative;
    if (plugin && typeof plugin.openPlayProtect === 'function') {
      plugin.openPlayProtect().catch(function () { showSteps(); });
    } else {
      showSteps();
    }
  }
  function showSteps() {
    var t = document.createElement('div');
    t.setAttribute('role', 'status');
    t.style.cssText =
      'position:fixed;inset-inline:14px;bottom:calc(96px + env(safe-area-inset-bottom,0px));' +
      'z-index:2147483000;max-width:520px;margin-inline:auto;border-radius:22px;' +
      'background:rgba(58,35,32,.94);color:#fff;padding:14px 18px;font-family:inherit;' +
      'font-size:13.5px;line-height:1.9;direction:rtl;text-align:right;' +
      'box-shadow:0 14px 36px rgba(60,10,10,.28)';
    t.textContent = 'افتح متجر Play ثم صورتك ثم «Play Protect» ثم «فحص»، ' +
      'أو افحص من تطبيق الأمان في هاتفك.';
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 8000);
  }

  function dismiss(card) {
    card.style.opacity = '0';
    card.style.transform = 'translateY(14px)';
    setTimeout(function () { card.remove(); }, 460);
  }

  function show(force) {
    if (document.getElementById('saad-safety-guide')) return;
    if (!force && !shouldShow()) return;
    var card = buildCard();
    document.body.appendChild(card);
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        card.style.opacity = '1';
        card.style.transform = 'translateY(0)';
      });
    });
    card.addEventListener('click', function (ev) {
      var btn = ev.target.closest('[data-safety]');
      if (!btn) return;
      var s = readState();
      if (btn.getAttribute('data-safety') === 'scan') {
        s.done = true; s.doneAt = Date.now(); s.scanned = true;
        writeState(s);
        dismiss(card);
        openPlayProtect();
        return;
      }
      if (btn.getAttribute('data-safety') === 'done') {
        s.done = true; s.doneAt = Date.now();
      } else {
        s.snoozes = (s.snoozes || 0) + 1;
        if (s.snoozes >= MAX_SNOOZES) { s.done = true; s.doneAt = Date.now(); }
        else s.snoozedUntil = Date.now() + SNOOZE_MS;
      }
      writeState(s);
      dismiss(card);
    });
  }

  /* إتاحة إعادة العرض من الإعدادات عند الحاجة */
  window.SaadSafetyGuide = { show: function () { show(true); } };

  function schedule() {
    if (!shouldShow()) return;
    /* تأخير هادئ حتى يستقر التطبيق ويبدأ المستخدم، دون مقاطعة فورية */
    setTimeout(function () { show(false); }, 3500);
  }
  if (document.readyState === 'complete') schedule();
  else window.addEventListener('load', schedule, { once: true });
})();
