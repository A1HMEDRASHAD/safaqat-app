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
      'position:fixed;inset-inline:14px;bottom:calc(96px + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)));' +
      'z-index:350;max-width:520px;margin-inline:auto;' +
      'background:var(--glass-bg,var(--sfq-surface-raised,#1F1619));' +
      'backdrop-filter:blur(22px) saturate(1.4);-webkit-backdrop-filter:blur(22px) saturate(1.4);' +
      'border:1px solid var(--glass-border,var(--sfq-border,rgba(245,236,230,.18)));border-radius:var(--sfq-radius-sheet,20px);' +
      'box-shadow:0 18px 44px rgba(0,0,0,.32);padding:18px 18px 14px;' +
      'font-family:inherit;color:var(--sfq-ink,#F5ECE6);text-align:start;' +
      'opacity:0;transform:translateY(14px);transition:opacity .3s ease,transform .3s ease;';
    wrap.innerHTML =
      '<div style="display:flex;gap:12px;align-items:flex-start">' +
        '<div style="flex:0 0 auto;width:44px;height:44px;border-radius:10px;display:flex;' +
          'align-items:center;justify-content:center;background:rgba(158,27,50,.18);color:var(--sfq-brand,#E0586F)">' +
          SHIELD_SVG + '</div>' +
        '<div style="min-width:0">' +
          '<div style="font-weight:700;font-size:15.5px;line-height:1.5">أهلاً بك في SAAD، واطمئن</div>' +
          '<p style="margin:6px 0 0;font-size:13.5px;line-height:1.85;color:var(--sfq-text-secondary,#C9B3B8)">' +
            'هذا هو التطبيق الرسمي لدار صفقات كتابية للقراءة والاستماع باشتراك، ولا شراء داخله. ' +
            'ولراحة بالك ننصحك بفحصه مرة واحدة: اضغط الزر وسنفتح لك شاشة ' +
            'Google Play Protect الرسمية في جهازك، ثم اضغط «فحص». ' +
            'بعض الأنظمة تنبّه عند تثبيت تطبيق جديد، والفحص يطمئنك ويطمئن جهازك.' +
          '</p>' +
        '</div>' +
      '</div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:14px">' +
        '<button type="button" data-safety="scan" style="flex:1;min-height:44px;border:0;cursor:pointer;' +
          'border-radius:8px;padding:10px 14px;font-family:inherit;font-weight:700;font-size:13.5px;' +
          'background:var(--sfq-brand-strong,#A3243A);color:#FFF8F4">افحص الآن بـ Play Protect</button>' +
        '<button type="button" data-safety="done" style="flex:0 0 auto;min-height:44px;cursor:pointer;' +
          'border-radius:8px;padding:10px 14px;font-family:inherit;font-weight:600;font-size:13.5px;' +
          'background:transparent;border:1px solid var(--sfq-border,rgba(245,236,230,.22));color:var(--sfq-ink,#F5ECE6)">فهمت</button>' +
        '<button type="button" data-safety="later" style="flex:0 0 auto;min-height:44px;cursor:pointer;' +
          'border-radius:8px;padding:10px 14px;font-family:inherit;font-weight:600;font-size:13.5px;' +
          'background:transparent;border:1px solid var(--sfq-border,rgba(245,236,230,.22));color:var(--sfq-text-secondary,#C9B3B8)">ذكّرني لاحقاً</button>' +
      '</div>';
    return wrap;
  }

  /* استدعاء Play Protect الحقيقي عبر الإضافة الأصلية، وبديل إرشادي عند غيابها */
  function openPlayProtect() {
    var plugin = window.Capacitor && window.Capacitor.Plugins &&
      window.Capacitor.Plugins.SaadNative;
    if (plugin && typeof plugin.openPlayProtect === 'function') {
      try {
        var res = plugin.openPlayProtect();
        if (res && typeof res.catch === 'function') res.catch(function () { showSteps(); });
      } catch (_) { showSteps(); }
    } else {
      showSteps();
    }
  }
  function showSteps() {
    var t = document.createElement('div');
    t.setAttribute('role', 'status');
    t.style.cssText =
      'position:fixed;inset-inline:14px;bottom:calc(96px + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)));' +
      'z-index:350;max-width:520px;margin-inline:auto;border-radius:16px;' +
      'background:var(--glass-bg,var(--sfq-surface-raised,#2B1E24));color:var(--sfq-ink,#F5ECE6);' +
      'backdrop-filter:blur(20px) saturate(1.35);-webkit-backdrop-filter:blur(20px) saturate(1.35);' +
      'border:1px solid var(--glass-border,var(--sfq-border,rgba(245,236,230,.18)));padding:14px 18px;font-family:inherit;' +
      'font-size:13.5px;line-height:1.85;text-align:start;' +
      'box-shadow:0 14px 36px rgba(0,0,0,.32)';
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

  function isLockScreenActive() {
    var lock = document.getElementById('biometric-lock-screen');
    return Boolean(lock && !lock.classList.contains('hidden'));
  }

  function show(force) {
    if (document.getElementById('saad-safety-guide')) return;
    if (!force && (!shouldShow() || isLockScreenActive())) return;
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
        s.scanned = true;
        s.snoozedUntil = Date.now() + SNOOZE_MS;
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
    /* تأخير هادئ حتى يستقر التطبيق ويُفتح القفل إن كان مفعّلاً */
    setTimeout(function () {
      if (isLockScreenActive()) {
        var retry = setInterval(function () {
          if (!isLockScreenActive()) { clearInterval(retry); show(false); }
        }, 1200);
        return;
      }
      show(false);
    }, 3500);
  }
  if (document.readyState === 'complete') schedule();
  else window.addEventListener('load', schedule, { once: true });
})();
