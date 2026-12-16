/* مساعدة دار صفقات كتابية «مي / راوي الشاب» + المقولات الموثقة — ملف مستقل واحد (IIFE، بلا imports)
   يعمل في الصفحة التعريفية (landing) وداخل تطبيق صاد (www) بنفس الشكل.
   المظهر: تصميم Gemini (CSS + أفاتارات SVG) مدمج كما هو، مع تعديل أحمد:
   عنوان الدار بخط أصغر في سطر واحد، والوصف يُخفى (لا يُحذف) وتظهر مكانه المقولات
   بنفس خط الوصف، شفافة بلا زجاج، بعلامتي اقتباس جانبيتين.
   البيانات: الكتالوج والمقولات الموثقة من api.safaqatkitabiya.com، ومفاتيح إيقاف فورية
   منفصلة assistant.mai و assistant.quotes تُفحص عند الإقلاع وكل 20 ثانية. */
(function () {
  "use strict";
  if (window.__safaqatAssistant) return;
  window.__safaqatAssistant = true;

  var CFG = window.SAFAQAT_ASSISTANT || {};
  var API = "https://api.safaqatkitabiya.com";
  var STORE = "https://safaqatkitabiya.com";
  var MODE = CFG.mode || (document.getElementById("app-view") ? "app" : "landing");
  var QUOTE_MS = 120000, FLAG_MS = 20000;
  var CONSENT_KEY = "safaqat_assistant_consent_v1";
  var PERSONA_STORAGE_KEY = "safaqat_assistant_persona_v1";

  /* ---------- أدوات ---------- */
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function norm(s) {
    return String(s || "").toLowerCase()
      .replace(/[\u064B-\u0652\u0670]/g, "")
      .replace(/[إأآا]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي")
      .replace(/[^\u0600-\u06FFa-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  }
  function refreshIcons(root) { try { if (window.lucide && window.lucide.createIcons) window.lucide.createIcons({ root: root || document }); } catch (e) {} }
  function fetchJson(url, opts, timeoutMs) {
    var ctrl = ("AbortController" in window) ? new AbortController() : null;
    var t = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs || 12000) : null;
    var o = opts || {}; if (ctrl) o.signal = ctrl.signal;
    return fetch(url, o).then(function (r) {
      if (t) clearTimeout(t);
      return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, ok: r.ok, json: j }; });
    }, function (e) { if (t) clearTimeout(t); throw e; });
  }

  /* ---------- الحالة ---------- */
  var state = {
    persona: "mai", visual: "idle", open: false, busy: false,
    messages: [], books: null, quotes: [], quoteIdx: 0, quoteTimer: null, quotePaused: false,
    flags: { mai: true, quotes: true }, aiAvailable: null, catalogLoading: null
  };
  try { var p = localStorage.getItem("safaqat_assistant_persona_v1"); if (p === "rawi" || p === "mai") state.persona = p; } catch (e) {}

  var escapeHtml = esc;
  const PERSONAS = {
  mai: {
    id: "mai",
    name: "مي",
    role: "مساعدة القراءة والكتب",
    shortGreeting: "أهلاً بك في دار صفقات كتابية! أنا مي، كيف أساعدك اليوم في اختيار كتابك القادم أو متابعة طلبك؟",
    bio: "مساعدتك الأدبية في دار صفقات كتابية — ترشدك بين الروايات والإصدارات والباكجات، وتساعدك في الوصول لاشتراكك وتطبيق «ص» بكل سلاسة.",
    states: {
      idle: { label: "متاحة لمساعدتك", icon: "sparkles" },
      welcome: { label: "ترحّب بك في الدار", icon: "smile" },
      thinking: { label: "تبحث وتفكّر لك...", icon: "loader-2" },
      typing: { label: "تكتب ردّها الآن...", icon: "pen-line" }
    }
  },
  rawi: {
    id: "rawi",
    name: "راوي الشاب",
    role: "راوي ومستشار الكتب",
    shortGreeting: "حيّاك الله في دار صفقات كتابية! أنا راوي الشاب، أخبرني عمّا تبحث عنه وسأدلك على أقرب رفّ يناسب ذوقك.",
    bio: "راوٍ وقارئ شغوف بإصدارات دار صفقات كتابية — يساعدك في استكشاف المؤلفين والعروض، والوصول السريع لتطبيق «ص» وسلتك.",
    states: {
      idle: { label: "جاهز لمساعدتك", icon: "sparkles" },
      welcome: { label: "يرحّب بك في الدار", icon: "smile" },
      thinking: { label: "يبحث ويفكّر لك...", icon: "loader-2" },
      typing: { label: "يكتب ردّه الآن...", icon: "pen-line" }
    }
  }
};

function getSavedPersona() {
  try {
    const val = localStorage.getItem(PERSONA_STORAGE_KEY);
    return val === "rawi" ? "rawi" : "mai";
  } catch {
    return "mai";
  }
}

function savePersona(personaId) {
  const safe = personaId === "rawi" ? "rawi" : "mai";
  try {
    localStorage.setItem(PERSONA_STORAGE_KEY, safe);
  } catch (_) {}
  return safe;
}

function getPersonaMeta(personaId) {
  return PERSONAS[personaId === "rawi" ? "rawi" : "mai"];
}

/**
 * SVG حي بالكامل للمساعدة «مي» — شابة رزينة ومحتشمة بحجاب ناعم، نظّارة قارئة، وكتاب صغير
 */
function buildMaiSvg(u) {
  return `
    <svg class="sa-avatar-svg" viewBox="0 0 140 140" role="img" aria-label="أفاتار المساعدة مي">
      <defs>
        <radialGradient id="mai-bg-${u}" cx="50%" cy="38%" r="62%">
          <stop offset="0%" stop-color="#FFFFFF" />
          <stop offset="68%" stop-color="#FAF1EF" />
          <stop offset="100%" stop-color="#F2DDD9" />
        </radialGradient>
        <linearGradient id="mai-hijab-${u}" x1="15%" y1="10%" x2="85%" y2="95%">
          <stop offset="0%" stop-color="#D43A3A" />
          <stop offset="55%" stop-color="#B91C1C" />
          <stop offset="100%" stop-color="#8C141A" />
        </linearGradient>
        <linearGradient id="mai-shawl-${u}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#FFFBF9" />
          <stop offset="100%" stop-color="#F0E2DE" />
        </linearGradient>
        <linearGradient id="mai-skin-${u}" x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stop-color="#FADEC9" />
          <stop offset="100%" stop-color="#F0C7AC" />
        </linearGradient>
        <linearGradient id="mai-book-${u}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#C62828" />
          <stop offset="100%" stop-color="#8E161C" />
        </linearGradient>
        <clipPath id="mai-clip-${u}">
          <circle cx="70" cy="70" r="64" />
        </clipPath>
      </defs>

      <!-- الهالة الخارجية الناعمة -->
      <circle class="av-halo" cx="70" cy="70" r="67" fill="none" stroke="var(--brand-500, #C62828)" stroke-width="2" stroke-dasharray="6 5" />
      <circle cx="70" cy="70" r="64" fill="url(#mai-bg-${u})" stroke="rgba(198,40,40,0.18)" stroke-width="1.6" />

      <g clip-path="url(#mai-clip-${u})">
        <!-- الجذع والعباءة المحتشمة (تتحرك مع التنفس) -->
        <g class="av-breathe">
          <!-- طبقة الرداء الخارجي الكريمي المحتشم -->
          <path d="M22 142 C24 110, 42 98, 70 98 C98 98, 116 110, 118 142 Z" fill="url(#mai-shawl-${u})" stroke="rgba(165,29,36,0.14)" stroke-width="1.2" />
          <!-- طيّة الحجاب المنسدلة بأناقة على الكتفين -->
          <path d="M35 96 C44 113, 56 120, 70 120 C84 120, 96 113, 105 96 C100 107, 89 115, 70 115 C51 115, 40 107, 35 96 Z" fill="url(#mai-hijab-${u})" opacity="0.92" />
          <path d="M40 102 C50 122, 62 128, 70 128 C78 128, 90 122, 100 102 L94 98 C86 112, 78 117, 70 117 C62 117, 54 112, 46 98 Z" fill="url(#mai-hijab-${u})" />
          <!-- خط تطريز ناعم على الياقة -->
          <path d="M56 124 Q70 131 84 124" fill="none" stroke="rgba(198,40,40,0.28)" stroke-width="1.4" stroke-linecap="round" />
        </g>

        <!-- الرأس والحجاب وتفاصيل الوجه -->
        <g class="av-head">
          <!-- الحجاب الخلفي المحيط بالرأس -->
          <path class="av-sway-accent" d="M33 74 C31 44, 46 25, 70 25 C94 25, 109 44, 107 74 C106 92, 99 105, 89 111 L51 111 C41 105, 34 92, 33 74 Z" fill="url(#mai-hijab-${u})" />
          <!-- طبقة بطانة داخلية بيضاء رقيقة تحيط بالوجه -->
          <path d="M44 63 C44 43, 55 34, 70 34 C85 34, 96 43, 96 63 C96 84, 85 97, 70 97 C55 97, 44 84, 44 63 Z" fill="#FFFDFC" opacity="0.95" />

          <!-- الوجه -->
          <path d="M47 64 C47 47, 57 38, 70 38 C83 38, 93 47, 93 64 C93 81, 83 94, 70 94 C57 94, 47 81, 47 64 Z" fill="url(#mai-skin-${u})" />

          <!-- طيّات حجاب ناعمة علوية -->
          <path d="M43 49 C54 37, 86 37, 97 49 C91 34, 82 28, 70 28 C58 28, 49 34, 43 49 Z" fill="#9E171D" opacity="0.32" />
          <path d="M46 53 C57 42, 83 42, 94 53" fill="none" stroke="rgba(255,255,255,0.4)" stroke-width="1.3" stroke-linecap="round" />

          <!-- حمرة وجنتين خفيفة جداً -->
          <ellipse cx="55.5" cy="74" rx="5" ry="2.7" fill="#E07A74" opacity="0.26" />
          <ellipse cx="84.5" cy="74" rx="5" ry="2.7" fill="#E07A74" opacity="0.26" />

          <!-- الحاجبان -->
          <path d="M53.5 55.5 Q59 52.8 64.5 55" fill="none" stroke="#3D2422" stroke-width="1.9" stroke-linecap="round" />
          <path d="M75.5 55 Q81 52.8 86.5 55.5" fill="none" stroke="#3D2422" stroke-width="1.9" stroke-linecap="round" />

          <!-- العيون مع الرمش الطبيعي -->
          <g class="av-blink">
            <g class="av-eyes-pupils">
              <ellipse cx="59" cy="64" rx="3.4" ry="3.7" fill="#2A1918" />
              <ellipse cx="81" cy="64" rx="3.4" ry="3.7" fill="#2A1918" />
              <circle cx="60.2" cy="62.7" r="1.15" fill="#FFFFFF" />
              <circle cx="82.2" cy="62.7" r="1.15" fill="#FFFFFF" />
            </g>
            <!-- رمش علوي ناعم -->
            <path d="M54.8 62.6 Q59 59.5 63.2 62.4" fill="none" stroke="#2A1918" stroke-width="1.4" stroke-linecap="round" />
            <path d="M76.8 62.4 Q81 59.5 85.2 62.6" fill="none" stroke="#2A1918" stroke-width="1.4" stroke-linecap="round" />
          </g>

          <!-- أنف رقيق -->
          <path d="M70 67.5 Q68.6 71.5 70.6 72.5" fill="none" stroke="#D19E82" stroke-width="1.4" stroke-linecap="round" />

          <!-- الفم (يتبدّل حسب الحالة: هادئ / ترحيبي / تفكير) -->
          <path class="av-mouth-calm" d="M63.5 79.5 Q70 84 76.5 79.5" fill="none" stroke="#8C423E" stroke-width="1.9" stroke-linecap="round" />
          <path class="av-mouth-smile" d="M62 78.5 Q70 86.5 78 78.5" fill="none" stroke="#8C423E" stroke-width="2.2" stroke-linecap="round" />
          <path class="av-mouth-think" d="M66.5 80.5 Q70 79.2 73.5 80.5" fill="none" stroke="#8C423E" stroke-width="1.9" stroke-linecap="round" />

          <!-- نظّارة القارئة الأنيقة -->
          <g class="av-glasses">
            <rect x="49.5" y="57.5" width="18" height="13.5" rx="6" fill="rgba(255,255,255,0.22)" stroke="#5C2020" stroke-width="1.8" />
            <rect x="72.5" y="57.5" width="18" height="13.5" rx="6" fill="rgba(255,255,255,0.22)" stroke="#5C2020" stroke-width="1.8" />
            <path d="M67.5 63.5 Q70 61.5 72.5 63.5" fill="none" stroke="#5C2020" stroke-width="1.7" />
            <line x1="47.2" y1="62.5" x2="49.5" y2="63" stroke="#5C2020" stroke-width="1.5" />
            <line x1="90.5" y1="63" x2="92.8" y2="62.5" stroke="#5C2020" stroke-width="1.5" />
            <!-- لمعان العدسات -->
            <line class="av-lens-glint" x1="53" y1="60.5" x2="57" y2="64.5" stroke="#FFFFFF" stroke-width="1.4" stroke-linecap="round" />
            <line class="av-lens-glint" x1="76" y1="60.5" x2="80" y2="64.5" stroke="#FFFFFF" stroke-width="1.4" stroke-linecap="round" />
          </g>
        </g>

        <!-- كتاب صغير أنيق في اليد اليسرى -->
        <g class="av-book">
          <rect x="27" y="102" width="24" height="30" rx="4" transform="rotate(-11 39 117)" fill="url(#mai-book-${u})" stroke="#FFFFFF" stroke-width="1.5" />
          <line x1="33" y1="104" x2="38" y2="128" stroke="rgba(255,255,255,0.45)" stroke-width="1.3" />
          <rect x="40" y="108" width="7" height="10" rx="1.5" transform="rotate(-11 43 113)" fill="rgba(255,255,255,0.28)" />
          <!-- فاصل قراءة ذهبي صغير -->
          <path d="M41 129 L43 135 L46 132 L48 135 L46 128 Z" fill="#F59E0B" />
        </g>

        <!-- يد التلويح الترحيبي عند الفتح أو التمرير -->
        <g class="av-wave-hand">
          <path d="M101 112 C99 104, 102 96, 106 95 C109 94, 111 97, 110 101 C112 97, 115 98, 114 103 C116 101, 118 103, 116 108 C114 114, 109 118, 104 117 Z" fill="url(#mai-skin-${u})" stroke="#D8A78B" stroke-width="1.1" />
        </g>
      </g>

      <!-- مؤشر حالة التفكير (3 نقاط ناعمة أعلى اليسار) -->
      <g class="av-think-dots">
        <circle class="av-think-dot-1" cx="22" cy="34" r="3.2" fill="#C62828" />
        <circle class="av-think-dot-2" cx="31" cy="24" r="4.2" fill="#C62828" />
        <circle class="av-think-dot-3" cx="44" cy="18" r="5" fill="#FFFFFF" stroke="#C62828" stroke-width="1.6" />
      </g>

      <!-- مؤشر حالة الكتابة (بريق قلم لطيف) -->
      <g class="av-type-sparks">
        <path d="M115 22 L117.2 27.8 L123 30 L117.2 32.2 L115 38 L112.8 32.2 L107 30 L112.8 27.8 Z" fill="#C62828" />
        <circle cx="104" cy="20" r="2.4" fill="#D97706" />
      </g>
    </svg>
  `;
}

/**
 * SVG حي بالكامل للبديل «راوي الشاب» — شاب راوٍ وقارئ بنفس الأسلوب والحيوية والحالات
 */
function buildRawiSvg(u) {
  return `
    <svg class="sa-avatar-svg" viewBox="0 0 140 140" role="img" aria-label="أفاتار المساعد راوي الشاب">
      <defs>
        <radialGradient id="rawi-bg-${u}" cx="50%" cy="38%" r="62%">
          <stop offset="0%" stop-color="#FFFFFF" />
          <stop offset="68%" stop-color="#F9F2F0" />
          <stop offset="100%" stop-color="#EFE0DC" />
        </radialGradient>
        <linearGradient id="rawi-coat-${u}" x1="10%" y1="0%" x2="90%" y2="100%">
          <stop offset="0%" stop-color="#362828" />
          <stop offset="100%" stop-color="#1E1616" />
        </linearGradient>
        <linearGradient id="rawi-skin-${u}" x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stop-color="#F5D3B8" />
          <stop offset="100%" stop-color="#E7BA9A" />
        </linearGradient>
        <linearGradient id="rawi-book-${u}" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#C62828" />
          <stop offset="100%" stop-color="#8E161C" />
        </linearGradient>
        <clipPath id="rawi-clip-${u}">
          <circle cx="70" cy="70" r="64" />
        </clipPath>
      </defs>

      <!-- الهالة الخارجية الناعمة -->
      <circle class="av-halo" cx="70" cy="70" r="67" fill="none" stroke="var(--brand-500, #C62828)" stroke-width="2" stroke-dasharray="6 5" />
      <circle cx="70" cy="70" r="64" fill="url(#rawi-bg-${u})" stroke="rgba(198,40,40,0.18)" stroke-width="1.6" />

      <g clip-path="url(#rawi-clip-${u})">
        <!-- الكتفان والسترة الأدبية الأنيقة -->
        <g class="av-breathe">
          <path d="M20 142 C23 111, 41 99, 70 99 C99 99, 117 111, 120 142 Z" fill="url(#rawi-coat-${u})" />
          <!-- قميص أبيض داخلي وياقة -->
          <path d="M54 99 L70 124 L86 99 Z" fill="#FFFFFF" />
          <!-- لمسة وشاح/ياقة قرمزية خفيفة توافق هوية الدار -->
          <path d="M51 100 L64 123 L57 126 L44 104 Z" fill="#C62828" opacity="0.92" />
          <path d="M89 100 L76 123 L83 126 L96 104 Z" fill="#C62828" opacity="0.92" />
          <!-- العنق -->
          <rect x="61.5" y="88" width="17" height="16" rx="7" fill="url(#rawi-skin-${u})" />
        </g>

        <!-- الرأس والشعر وتفاصيل الوجه -->
        <g class="av-head">
          <!-- الأذنان -->
          <ellipse cx="45.5" cy="67" rx="4.2" ry="6.2" fill="#E9BE9F" />
          <ellipse cx="94.5" cy="67" rx="4.2" ry="6.2" fill="#E9BE9F" />

          <!-- الوجه -->
          <path d="M47 62 C47 44, 56 35, 70 35 C84 35, 93 44, 93 62 C93 80, 83 94, 70 94 C57 94, 47 80, 47 62 Z" fill="url(#rawi-skin-${u})" />

          <!-- الشعر الشبابي المرتّب بحركة خفيفة -->
          <g class="av-sway-accent">
            <path d="M44 61 C42 40, 52 26, 71 26 C89 26, 98 39, 96 61 C94 52, 91 45, 84 43 C75 40, 62 43, 55 46 C49 48, 46 54, 44 61 Z" fill="#261B1A" />
            <path d="M58 31 C67 27, 79 29, 86 35" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="1.6" stroke-linecap="round" />
          </g>

          <!-- لحية شابة خفيفة ومهذبة -->
          <path d="M51 74 C52 87, 60 94, 70 94 C80 94, 88 87, 89 74 C86 82, 80 87, 70 87 C60 87, 54 82, 51 74 Z" fill="#2D201E" opacity="0.22" />

          <!-- الحاجبان -->
          <path d="M53.5 55 Q59 52.8 64.5 54.8" fill="none" stroke="#261B1A" stroke-width="2.2" stroke-linecap="round" />
          <path d="M75.5 54.8 Q81 52.8 86.5 55" fill="none" stroke="#261B1A" stroke-width="2.2" stroke-linecap="round" />

          <!-- العيون مع الرمش الطبيعي -->
          <g class="av-blink">
            <g class="av-eyes-pupils">
              <ellipse cx="59" cy="63.5" rx="3.2" ry="3.4" fill="#231716" />
              <ellipse cx="81" cy="63.5" rx="3.2" ry="3.4" fill="#231716" />
              <circle cx="60.1" cy="62.4" r="1.1" fill="#FFFFFF" />
              <circle cx="82.1" cy="62.4" r="1.1" fill="#FFFFFF" />
            </g>
          </g>

          <!-- الأنف -->
          <path d="M70 66.5 L68.8 72 Q70 73.2 71.6 72.4" fill="none" stroke="#C89474" stroke-width="1.5" stroke-linecap="round" />

          <!-- الفم حسب الحالة -->
          <path class="av-mouth-calm" d="M63.5 79.5 Q70 83.8 76.5 79.5" fill="none" stroke="#7A3E38" stroke-width="2" stroke-linecap="round" />
          <path class="av-mouth-smile" d="M61.8 78.4 Q70 86.4 78.2 78.4" fill="none" stroke="#7A3E38" stroke-width="2.3" stroke-linecap="round" />
          <path class="av-mouth-think" d="M66.2 80.5 Q70 79.3 73.8 80.5" fill="none" stroke="#7A3E38" stroke-width="2" stroke-linecap="round" />

          <!-- نظّارة قراءة خفيفة بإطار عصري داكن -->
          <g class="av-glasses">
            <rect x="49.8" y="57.2" width="17.8" height="12.8" rx="4.8" fill="rgba(255,255,255,0.20)" stroke="#2C2020" stroke-width="1.8" />
            <rect x="72.4" y="57.2" width="17.8" height="12.8" rx="4.8" fill="rgba(255,255,255,0.20)" stroke="#2C2020" stroke-width="1.8" />
            <line x1="67.6" y1="63" x2="72.4" y2="63" stroke="#2C2020" stroke-width="1.7" />
            <line x1="47" y1="62" x2="49.8" y2="62.8" stroke="#2C2020" stroke-width="1.5" />
            <line x1="90.2" y1="62.8" x2="93" y2="62" stroke="#2C2020" stroke-width="1.5" />
            <line class="av-lens-glint" x1="53" y1="60" x2="56.8" y2="63.8" stroke="#FFFFFF" stroke-width="1.35" stroke-linecap="round" />
            <line class="av-lens-glint" x1="75.8" y1="60" x2="79.6" y2="63.8" stroke="#FFFFFF" stroke-width="1.35" stroke-linecap="round" />
          </g>
        </g>

        <!-- كتاب صغير بجلد قرمزي -->
        <g class="av-book">
          <rect x="27" y="103" width="24" height="30" rx="4" transform="rotate(-10 39 118)" fill="url(#rawi-book-${u})" stroke="#FFFFFF" stroke-width="1.5" />
          <line x1="33" y1="105" x2="38" y2="129" stroke="rgba(255,255,255,0.45)" stroke-width="1.3" />
          <rect x="40" y="109" width="7" height="10" rx="1.5" transform="rotate(-10 43 114)" fill="rgba(255,255,255,0.28)" />
        </g>

        <!-- يد التلويح الترحيبي -->
        <g class="av-wave-hand">
          <path d="M101 112 C99 104, 102 96, 106 95 C109 94, 111 97, 110 101 C112 97, 115 98, 114 103 C116 101, 118 103, 116 108 C114 114, 109 118, 104 117 Z" fill="url(#rawi-skin-${u})" stroke="#CFA080" stroke-width="1.1" />
        </g>
      </g>

      <!-- مؤشر حالة التفكير -->
      <g class="av-think-dots">
        <circle class="av-think-dot-1" cx="22" cy="34" r="3.2" fill="#C62828" />
        <circle class="av-think-dot-2" cx="31" cy="24" r="4.2" fill="#C62828" />
        <circle class="av-think-dot-3" cx="44" cy="18" r="5" fill="#FFFFFF" stroke="#C62828" stroke-width="1.6" />
      </g>

      <!-- مؤشر حالة الكتابة -->
      <g class="av-type-sparks">
        <path d="M115 22 L117.2 27.8 L123 30 L117.2 32.2 L115 38 L112.8 32.2 L107 30 L112.8 27.8 Z" fill="#C62828" />
        <circle cx="104" cy="20" r="2.4" fill="#D97706" />
      </g>
    </svg>
  `;
}

/**
 * بناء حاوية الأفاتار بالحجم والحالة المحددين مع معرّف فريد للـ gradients
 */
function buildAvatarHtml(personaId = "mai", { size = "md", state = "idle" } = {}) {
  const safePersona = personaId === "rawi" ? "rawi" : "mai";
  const safeState = ["idle", "welcome", "thinking", "typing"].includes(state) ? state : "idle";
  const u = ++svgUidSeed;
  const svg = safePersona === "rawi" ? buildRawiSvg(u) : buildMaiSvg(u);

  return `
    <span class="sa-avatar-frame size-${escapeHtml(size)}" data-sa-avatar data-persona="${safePersona}" data-state="${safeState}">
      ${svg}
    </span>
  `;
}



  function meta() { return PERSONAS[state.persona] || PERSONAS.mai; }
  function avatarHtml(size, st) {
    var u = ++svgUidSeed;
    var svg = state.persona === "rawi" ? buildRawiSvg(u) : buildMaiSvg(u);
    return '<span class="sa-avatar-frame size-' + esc(size) + '" data-sa-avatar data-persona="' + esc(state.persona) + '" data-state="' + esc(st || state.visual) + '">' + svg + "</span>";
  }
  function personaSwitchHtml() {
    var isMai = state.persona !== "rawi";
    return '<div class="sa-persona-switch" role="radiogroup" aria-label="اختيار شخصية المساعد">' +
      '<button type="button" class="sa-persona-opt ' + (isMai ? "active" : "") + '" data-pick-persona="mai" role="radio" aria-checked="' + isMai + '"><i data-lucide="sparkles"></i><span>مي</span></button>' +
      '<button type="button" class="sa-persona-opt ' + (!isMai ? "active" : "") + '" data-pick-persona="rawi" role="radio" aria-checked="' + (!isMai) + '"><i data-lucide="feather"></i><span>راوي الشاب</span></button></div>';
  }

  /* ---------- CSS: تصميم Gemini كما هو + تعديلات أحمد ---------- */
  var css = "/* ============================================================================\n * css/assistant-and-quote.css\n * \u0645\u0643\u0648\u0651\u0646 \u0634\u0631\u064a\u0637 \u0627\u0644\u0627\u0642\u062a\u0628\u0627\u0633 \u062a\u062d\u062a \u0627\u0644\u0628\u0646\u0631 + \u0627\u0644\u0645\u0633\u0627\u0639\u062f\u0629 \u00ab\u0645\u064a\u00bb \u0648\u0628\u062f\u064a\u0644\u0647\u0627 \u00ab\u0631\u0627\u0648\u064a \u0627\u0644\u0634\u0627\u0628\u00bb\n * \u0639\u0631\u0628\u064a RTL \u2022 \u0632\u062c\u0627\u062c\u064a \u0645\u0646\u062d\u0646\u064a \u0623\u062d\u0645\u0631 \u0648\u0623\u0628\u064a\u0636 \u2022 \u0623\u064a\u0642\u0648\u0646\u0627\u062a Lucide \u0641\u0642\u0637 \u2022 \u0628\u062f\u0648\u0646 \u0625\u064a\u0645\u0648\u062c\u064a\n * ========================================================================== */\n\n/* ============================================================================\n * 1. \u0634\u0631\u064a\u0637 \u0627\u0644\u0627\u0642\u062a\u0628\u0627\u0633 \u0627\u0644\u0623\u062f\u0628\u064a \u0627\u0644\u0646\u062d\u064a\u0641 \u0623\u0633\u0641\u0644 \u0627\u0644\u0628\u0646\u0631 \u0645\u0628\u0627\u0634\u0631\u0629 (\u063a\u064a\u0631 \u0645\u062a\u0631\u0627\u0643\u0628 \u0648\u0644\u0627 \u0645\u0632\u0627\u062d\u0645)\n * ========================================================================== */\n.quote-ribbon-host {\n  position: relative;\n  z-index: 3;\n  width: 100%;\n  background: rgba(255, 255, 255, 0.56);\n  backdrop-filter: blur(14px) saturate(160%);\n  -webkit-backdrop-filter: blur(14px) saturate(160%);\n  border-bottom: 1px solid rgba(198, 40, 40, 0.10);\n  box-shadow: 0 4px 16px rgba(45, 16, 16, 0.035);\n}\n\n.quote-ribbon-inner {\n  max-width: var(--container-max, 1180px);\n  margin: 0 auto;\n  padding: 7px 20px;\n  min-height: 38px;\n  display: flex;\n  align-items: center;\n  justify-content: center;\n  gap: 10px;\n}\n\n.quote-ribbon-icon {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  width: 24px;\n  height: 24px;\n  border-radius: 50%;\n  background: var(--brand-soft, rgba(198, 40, 40, 0.10));\n  color: var(--brand-600, #A51D24);\n  flex-shrink: 0;\n}\n\n.quote-ribbon-icon i,\n.quote-ribbon-icon svg {\n  width: 13px;\n  height: 13px;\n}\n\n.quote-ribbon-content {\n  display: flex;\n  align-items: baseline;\n  justify-content: center;\n  flex-wrap: wrap;\n  gap: 6px 10px;\n  min-width: 0;\n  flex: 1;\n  text-align: center;\n  transition: opacity 0.34s var(--spring, cubic-bezier(0.22, 1, 0.36, 1)),\n              transform 0.34s var(--spring, cubic-bezier(0.22, 1, 0.36, 1));\n}\n\n.quote-ribbon-content.is-fading {\n  opacity: 0;\n  transform: translateY(-4px);\n}\n\n.quote-ribbon-text {\n  font-size: 0.83rem;\n  font-weight: 500;\n  color: var(--ink-800, #2C2222);\n  line-height: 1.5;\n  margin: 0;\n}\n\n.quote-ribbon-author {\n  font-size: 0.76rem;\n  font-weight: 700;\n  color: var(--brand-600, #A51D24);\n  font-style: normal;\n  white-space: nowrap;\n}\n\n.quote-ribbon-author::before {\n  content: \"\u2014 \";\n  opacity: 0.7;\n}\n\n.quote-ribbon-controls {\n  display: inline-flex;\n  align-items: center;\n  gap: 4px;\n  flex-shrink: 0;\n}\n\n.quote-ribbon-pause-dot {\n  width: 6px;\n  height: 6px;\n  border-radius: 50%;\n  background: var(--brand-500, #C62828);\n  opacity: 0;\n  transition: opacity 0.2s ease;\n}\n\n.quote-ribbon-host.is-paused .quote-ribbon-pause-dot {\n  opacity: 0.75;\n}\n\n.quote-ribbon-btn {\n  width: 26px;\n  height: 26px;\n  border-radius: 50%;\n  border: 1px solid transparent;\n  background: transparent;\n  color: var(--text-muted, #8B7E7E);\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  cursor: pointer;\n  transition: background 0.18s ease, color 0.18s ease, border-color 0.18s ease, transform 0.18s ease;\n}\n\n.quote-ribbon-btn:hover,\n.quote-ribbon-btn:focus-visible {\n  background: rgba(255, 255, 255, 0.92);\n  border-color: var(--brand-border, rgba(198, 40, 40, 0.22));\n  color: var(--brand-600, #A51D24);\n}\n\n.quote-ribbon-btn:active {\n  transform: scale(0.9);\n}\n\n.quote-ribbon-btn i,\n.quote-ribbon-btn svg {\n  width: 13px;\n  height: 13px;\n}\n\n/* ============================================================================\n * 2. \u0627\u0644\u0623\u0641\u0627\u062a\u0627\u0631 \u0627\u0644\u062d\u064a \u0627\u0644\u0645\u0631\u0633\u0648\u0645 \u0628\u0627\u0644\u0643\u0627\u0645\u0644 \u0628\u0640 SVG (\u00ab\u0645\u064a\u00bb \u0648\u00ab\u0631\u0627\u0648\u064a \u0627\u0644\u0634\u0627\u0628\u00bb) \u0648\u062d\u0627\u0644\u0627\u062a\u0647 \u0627\u0644\u0628\u0635\u0631\u064a\u0629\n * ========================================================================== */\n.sa-avatar-frame {\n  position: relative;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  border-radius: 50%;\n  flex-shrink: 0;\n  user-select: none;\n}\n\n.sa-avatar-frame.size-sm { width: 46px; height: 46px; }\n.sa-avatar-frame.size-md { width: 62px; height: 62px; }\n.sa-avatar-frame.size-lg { width: 128px; height: 128px; }\n\n.sa-avatar-svg {\n  width: 100%;\n  height: 100%;\n  display: block;\n  overflow: visible;\n}\n\n/* \u062d\u0644\u0642\u0629 \u0627\u0644\u0647\u0627\u0644\u0629 \u0627\u0644\u0646\u0627\u0628\u0636\u0629 \u062d\u0633\u0628 \u0627\u0644\u062d\u0627\u0644\u0629 */\n.sa-avatar-svg .av-halo {\n  transform-origin: 70px 70px;\n  opacity: 0.45;\n  transition: opacity 0.3s ease;\n  animation: avHaloBreath 4.2s ease-in-out infinite alternate;\n}\n\n/* \u0627\u0644\u062a\u0646\u0641\u0633 \u0627\u0644\u062e\u0641\u064a\u0641 \u0644\u0644\u062c\u0630\u0639 \u0648\u0627\u0644\u0643\u062a\u0641\u064a\u0646 */\n.sa-avatar-svg .av-breathe {\n  transform-origin: 70px 118px;\n  animation: avBreathe 4.6s ease-in-out infinite alternate;\n}\n\n/* \u062d\u0631\u0643\u0629 \u0627\u0644\u0631\u0623\u0633 \u0648\u0627\u0644\u0634\u0639\u0631/\u0627\u0644\u062d\u062c\u0627\u0628 \u0627\u0644\u0647\u0627\u062f\u0626\u0629 */\n.sa-avatar-svg .av-head {\n  transform-origin: 70px 84px;\n  animation: avHeadSway 6.2s ease-in-out infinite alternate;\n  transition: transform 0.35s var(--spring, cubic-bezier(0.22, 1, 0.36, 1));\n}\n\n.sa-avatar-svg .av-sway-accent {\n  transform-origin: 70px 44px;\n  animation: avAccentSway 5.4s ease-in-out infinite alternate;\n}\n\n/* \u0631\u0645\u0634 \u0637\u0628\u064a\u0639\u064a \u0645\u062a\u0642\u0637\u0639 \u063a\u064a\u0631 \u0645\u0632\u0639\u062c */\n.sa-avatar-svg .av-blink {\n  transform-origin: 70px 64px;\n  animation: avNaturalBlink 5.6s ease-in-out infinite;\n}\n\n/* \u0644\u0645\u0639\u0627\u0646 \u0647\u0627\u062f\u0626 \u0639\u0644\u0649 \u0639\u062f\u0633\u0627\u062a \u0627\u0644\u0646\u0638\u0651\u0627\u0631\u0629 */\n.sa-avatar-svg .av-lens-glint {\n  opacity: 0.45;\n  animation: avLensGlint 7s ease-in-out infinite;\n}\n\n/* \u0627\u0644\u0643\u062a\u0627\u0628 \u0627\u0644\u0635\u063a\u064a\u0631 */\n.sa-avatar-svg .av-book {\n  transform-origin: 42px 112px;\n  animation: avBookFloat 4.8s ease-in-out infinite alternate;\n}\n\n/* \u064a\u062f \u0627\u0644\u062a\u0644\u0648\u064a\u062d \u0627\u0644\u062a\u0631\u062d\u064a\u0628\u064a (\u062a\u0638\u0647\u0631 \u0648\u062a\u0644\u0648\u0651\u062d \u0639\u0646\u062f \u0627\u0644\u062a\u0631\u062d\u064a\u0628 \u0623\u0648 \u0627\u0644\u062a\u0645\u0631\u064a\u0631) */\n.sa-avatar-svg .av-wave-hand {\n  transform-origin: 104px 104px;\n  opacity: 0;\n  transform: translate(0, 8px) rotate(12deg);\n  transition: opacity 0.28s ease, transform 0.35s var(--spring, cubic-bezier(0.22, 1, 0.36, 1));\n}\n\n/* \u062a\u0639\u0628\u064a\u0631\u0627\u062a \u0627\u0644\u0641\u0645 \u062d\u0633\u0628 \u0627\u0644\u062d\u0627\u0644\u0629 */\n.sa-avatar-svg .av-mouth-calm  { opacity: 1; transition: opacity 0.2s ease; }\n.sa-avatar-svg .av-mouth-smile { opacity: 0; transition: opacity 0.2s ease; }\n.sa-avatar-svg .av-mouth-think { opacity: 0; transition: opacity 0.2s ease; }\n\n/* \u0645\u0624\u0634\u0631\u0627\u062a \u0627\u0644\u062a\u0641\u0643\u064a\u0631 \u0648\u0627\u0644\u0643\u062a\u0627\u0628\u0629 \u0627\u0644\u0645\u062f\u0645\u062c\u0629 \u0641\u064a \u0627\u0644\u0640 SVG */\n.sa-avatar-svg .av-think-dots,\n.sa-avatar-svg .av-type-sparks {\n  opacity: 0;\n  transition: opacity 0.25s ease;\n}\n\n/* --- \u062d\u0627\u0644\u0629 \u0627\u0644\u062a\u0631\u062d\u064a\u0628 (welcome) \u0623\u0648 \u0627\u0644\u062a\u0645\u0631\u064a\u0631 \u0639\u0644\u0649 \u0627\u0644\u0641\u0642\u0627\u0639\u0629 --- */\n.sa-avatar-frame[data-state=\"welcome\"] .av-mouth-calm {\n  opacity: 0;\n}\n\n.sa-avatar-frame[data-state=\"welcome\"] .av-mouth-smile {\n  opacity: 1;\n}\n\n.sa-avatar-frame[data-state=\"welcome\"] .av-wave-hand {\n  opacity: 1;\n  animation: avWelcomeWave 0.9s ease-in-out 2;\n}\n\n.sa-avatar-frame[data-state=\"welcome\"] .av-halo {\n  opacity: 0.85;\n}\n\n/* --- \u062d\u0627\u0644\u0629 \u0627\u0644\u062a\u0641\u0643\u064a\u0631 (thinking) --- */\n.sa-avatar-frame[data-state=\"thinking\"] .av-head {\n  animation: avHeadThink 2.2s ease-in-out infinite alternate;\n}\n\n.sa-avatar-frame[data-state=\"thinking\"] .av-eyes-pupils {\n  transform: translate(1.8px, -1.6px);\n  transition: transform 0.3s ease;\n}\n\n.sa-avatar-frame[data-state=\"thinking\"] .av-mouth-calm  { opacity: 0; }\n.sa-avatar-frame[data-state=\"thinking\"] .av-mouth-think { opacity: 1; }\n\n.sa-avatar-frame[data-state=\"thinking\"] .av-think-dots {\n  opacity: 1;\n}\n\n.sa-avatar-frame[data-state=\"thinking\"] .av-think-dot-1 { animation: avDotPulse 1.2s ease-in-out infinite 0s; }\n.sa-avatar-frame[data-state=\"thinking\"] .av-think-dot-2 { animation: avDotPulse 1.2s ease-in-out infinite 0.2s; }\n.sa-avatar-frame[data-state=\"thinking\"] .av-think-dot-3 { animation: avDotPulse 1.2s ease-in-out infinite 0.4s; }\n\n/* --- \u062d\u0627\u0644\u0629 \u0627\u0644\u0643\u062a\u0627\u0628\u0629 (typing) --- */\n.sa-avatar-frame[data-state=\"typing\"] .av-head {\n  animation: avHeadType 1.15s ease-in-out infinite alternate;\n}\n\n.sa-avatar-frame[data-state=\"typing\"] .av-eyes-pupils {\n  transform: translate(0, 1.4px);\n  transition: transform 0.25s ease;\n}\n\n.sa-avatar-frame[data-state=\"typing\"] .av-book {\n  animation: avBookType 0.8s ease-in-out infinite alternate;\n}\n\n.sa-avatar-frame[data-state=\"typing\"] .av-type-sparks {\n  opacity: 1;\n  animation: avSparkPulse 1.1s ease-in-out infinite alternate;\n}\n\n/* \u062d\u0631\u0643\u0627\u062a SVG \u0627\u0644\u0623\u0633\u0627\u0633\u064a\u0629 */\n@keyframes avHaloBreath {\n  0%   { transform: scale(0.97); opacity: 0.36; }\n  100% { transform: scale(1.03); opacity: 0.68; }\n}\n\n@keyframes avBreathe {\n  0%   { transform: translateY(0px) scaleY(1); }\n  100% { transform: translateY(-1.4px) scaleY(1.015); }\n}\n\n@keyframes avHeadSway {\n  0%   { transform: rotate(-1.6deg) translateY(0px); }\n  100% { transform: rotate(1.6deg) translateY(-1px); }\n}\n\n@keyframes avAccentSway {\n  0%   { transform: rotate(-1deg); }\n  100% { transform: rotate(1.2deg); }\n}\n\n@keyframes avNaturalBlink {\n  0%, 44%, 48%, 94%, 100% { transform: scaleY(1); }\n  46%, 96%                { transform: scaleY(0.08); }\n}\n\n@keyframes avLensGlint {\n  0%, 72%, 100% { opacity: 0.35; }\n  84%           { opacity: 0.78; }\n}\n\n@keyframes avBookFloat {\n  0%   { transform: translateY(0px) rotate(-2deg); }\n  100% { transform: translateY(-1.8px) rotate(1deg); }\n}\n\n@keyframes avWelcomeWave {\n  0%   { transform: translate(0, 0) rotate(0deg); }\n  25%  { transform: translate(0, -1px) rotate(-14deg); }\n  55%  { transform: translate(0, -1px) rotate(12deg); }\n  80%  { transform: translate(0, -1px) rotate(-10deg); }\n  100% { transform: translate(0, 0) rotate(0deg); }\n}\n\n@keyframes avHeadThink {\n  0%   { transform: rotate(3.5deg) translateY(-1px); }\n  100% { transform: rotate(6deg) translateY(-2px); }\n}\n\n@keyframes avHeadType {\n  0%   { transform: rotate(-1deg) translateY(0.5px); }\n  100% { transform: rotate(1deg) translateY(2px); }\n}\n\n@keyframes avBookType {\n  0%   { transform: translateY(0px) rotate(-2deg); }\n  100% { transform: translateY(-2.5px) rotate(2deg); }\n}\n\n@keyframes avDotPulse {\n  0%, 100% { opacity: 0.35; transform: translateY(0px); }\n  50%      { opacity: 1; transform: translateY(-2.5px); }\n}\n\n@keyframes avSparkPulse {\n  0%   { opacity: 0.45; transform: scale(0.92); }\n  100% { opacity: 1; transform: scale(1.08); }\n}\n\n/* ============================================================================\n * 3. \u0641\u0642\u0627\u0639\u0629 \u0627\u0644\u0645\u0633\u0627\u0639\u062f\u0629 \u0627\u0644\u0639\u0627\u0626\u0645\u0629 \u0648\u0646\u0627\u0641\u0630\u0629 \u0627\u0644\u0645\u062d\u0627\u062f\u062b\u0629 \u0627\u0644\u0632\u062c\u0627\u062c\u064a\u0629 \u0627\u0644\u0645\u0646\u062d\u0646\u064a\u0629\n * ========================================================================== */\n.sa-widget-root {\n  position: fixed;\n  left: 22px;\n  bottom: calc(24px + var(--safe-bottom, 0px));\n  z-index: 75;\n  display: flex;\n  flex-direction: column;\n  align-items: flex-start;\n  gap: 12px;\n  pointer-events: none;\n}\n\n.sa-widget-root > * {\n  pointer-events: auto;\n}\n\n/* \u0632\u0631 \u0627\u0644\u0641\u0642\u0627\u0639\u0629 \u0627\u0644\u0639\u0627\u0626\u0645\u0629 */\n\n\n\n\n\n\n\n/* \u0646\u0627\u0641\u0630\u0629 \u0627\u0644\u0645\u062d\u0627\u062f\u062b\u0629 \u0627\u0644\u0639\u0627\u0626\u0645\u0629 */\n.sa-panel {\n  width: min(392px, calc(100vw - 28px));\n  max-height: min(600px, calc(100vh - 130px));\n  border-radius: 28px;\n  background: rgba(255, 255, 255, 0.93);\n  backdrop-filter: blur(26px) saturate(190%);\n  -webkit-backdrop-filter: blur(26px) saturate(190%);\n  border: 1px solid var(--brand-border, rgba(198, 40, 40, 0.22));\n  box-shadow:\n    0 26px 64px rgba(38, 14, 14, 0.22),\n    inset 0 1px 0 rgba(255, 255, 255, 0.96);\n  display: flex;\n  flex-direction: column;\n  overflow: hidden;\n  transform-origin: bottom left;\n  animation: saPanelRise 0.28s var(--spring, cubic-bezier(0.22, 1, 0.36, 1));\n}\n\n@keyframes saPanelRise {\n  from { opacity: 0; transform: translateY(14px) scale(0.95); }\n  to   { opacity: 1; transform: translateY(0) scale(1); }\n}\n\n.sa-panel-header {\n  padding: 14px 16px;\n  background: linear-gradient(135deg, rgba(255, 255, 255, 0.95), rgba(254, 242, 242, 0.88));\n  border-bottom: 1px solid var(--glass-border, rgba(34, 24, 24, 0.08));\n  display: flex;\n  flex-direction: column;\n  gap: 10px;\n}\n\n.sa-panel-head-top {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 10px;\n}\n\n.sa-persona-meta {\n  display: flex;\n  align-items: center;\n  gap: 10px;\n  min-width: 0;\n}\n\n.sa-persona-meta h3 {\n  font-size: 1rem;\n  line-height: 1.25;\n  color: var(--ink-900, #1C1616);\n}\n\n.sa-state-caption {\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  font-size: 0.75rem;\n  font-weight: 600;\n  color: var(--brand-600, #A51D24);\n}\n\n.sa-state-caption i,\n.sa-state-caption svg {\n  width: 12px;\n  height: 12px;\n}\n\n.sa-panel-head-actions {\n  display: flex;\n  align-items: center;\n  gap: 6px;\n}\n\n/* \u0645\u0641\u062a\u0627\u062d \u0627\u0644\u062a\u0628\u062f\u064a\u0644 \u0627\u0644\u0648\u0627\u0636\u062d \u0628\u064a\u0646 \u00ab\u0645\u064a\u00bb \u0648\u00ab\u0631\u0627\u0648\u064a \u0627\u0644\u0634\u0627\u0628\u00bb */\n.sa-persona-switch {\n  display: grid;\n  grid-template-columns: 1fr 1fr;\n  gap: 4px;\n  padding: 4px;\n  border-radius: var(--radius-pill, 999px);\n  background: rgba(34, 24, 24, 0.055);\n  border: 1px solid var(--glass-border, rgba(34, 24, 24, 0.08));\n}\n\n.sa-persona-opt {\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  gap: 6px;\n  padding: 6px 10px;\n  border-radius: var(--radius-pill, 999px);\n  border: none;\n  background: transparent;\n  color: var(--text-secondary, #5D5151);\n  font-size: 0.79rem;\n  font-weight: 700;\n  cursor: pointer;\n  transition: background 0.2s ease, color 0.2s ease, box-shadow 0.2s ease;\n}\n\n.sa-persona-opt i,\n.sa-persona-opt svg {\n  width: 14px;\n  height: 14px;\n}\n\n.sa-persona-opt.active {\n  background: linear-gradient(135deg, var(--brand-500, #C62828), var(--brand-600, #A51D24));\n  color: #fff;\n  box-shadow: 0 5px 14px var(--brand-glow, rgba(198, 40, 40, 0.28));\n}\n\n/* \u0645\u0646\u0637\u0642\u0629 \u0627\u0644\u0645\u062d\u0627\u062f\u062b\u0629 \u0648\u0627\u0644\u0631\u0633\u0627\u0626\u0644 */\n.sa-messages {\n  flex: 1;\n  overflow-y: auto;\n  padding: 14px 16px;\n  display: flex;\n  flex-direction: column;\n  gap: 11px;\n  background: rgba(250, 247, 245, 0.56);\n}\n\n.sa-msg-row {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n  max-width: 88%;\n}\n\n.sa-msg-row.assistant {\n  align-self: flex-start;\n}\n\n.sa-msg-row.user {\n  align-self: flex-end;\n}\n\n.sa-bubble {\n  padding: 10px 14px;\n  border-radius: 18px;\n  font-size: 0.87rem;\n  line-height: 1.72;\n  white-space: pre-line;\n  word-break: break-word;\n}\n\n.sa-msg-row.assistant .sa-bubble {\n  background: #fff;\n  color: var(--ink-900, #1C1616);\n  border: 1px solid var(--glass-border, rgba(34, 24, 24, 0.08));\n  border-top-right-radius: 6px;\n  box-shadow: 0 4px 14px rgba(45, 16, 16, 0.045);\n}\n\n.sa-msg-row.user .sa-bubble {\n  background: linear-gradient(135deg, var(--brand-500, #C62828), var(--brand-600, #A51D24));\n  color: #fff;\n  border-top-left-radius: 6px;\n  box-shadow: 0 6px 16px var(--brand-glow, rgba(198, 40, 40, 0.24));\n}\n\n.sa-msg-links {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 6px;\n}\n\n.sa-msg-link-chip {\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  padding: 6px 11px;\n  border-radius: var(--radius-pill, 999px);\n  border: 1px solid var(--brand-border, rgba(198, 40, 40, 0.24));\n  background: rgba(255, 255, 255, 0.92);\n  color: var(--brand-600, #A51D24);\n  font-size: 0.78rem;\n  font-weight: 700;\n  cursor: pointer;\n  transition: background 0.18s ease, color 0.18s ease, transform 0.18s ease;\n}\n\n.sa-msg-link-chip:hover {\n  background: var(--brand-500, #C62828);\n  color: #fff;\n  transform: translateY(-1px);\n}\n\n.sa-msg-link-chip i,\n.sa-msg-link-chip svg {\n  width: 13px;\n  height: 13px;\n}\n\n/* \u0645\u0624\u0634\u0631 \u0627\u0644\u062a\u0641\u0643\u064a\u0631 / \u0627\u0644\u0643\u062a\u0627\u0628\u0629 \u062f\u0627\u062e\u0644 \u0627\u0644\u0645\u062d\u0627\u062f\u062b\u0629 */\n.sa-typing-pill {\n  display: inline-flex;\n  align-items: center;\n  gap: 7px;\n  padding: 9px 14px;\n  border-radius: 18px;\n  border-top-right-radius: 6px;\n  background: #fff;\n  border: 1px solid var(--glass-border, rgba(34, 24, 24, 0.08));\n  color: var(--text-secondary, #5D5151);\n  font-size: 0.8rem;\n  font-weight: 600;\n  width: fit-content;\n}\n\n.sa-typing-dots {\n  display: inline-flex;\n  gap: 3px;\n}\n\n.sa-typing-dots span {\n  width: 6px;\n  height: 6px;\n  border-radius: 50%;\n  background: var(--brand-500, #C62828);\n  animation: saTypingBounce 1.1s ease-in-out infinite;\n}\n\n.sa-typing-dots span:nth-child(2) { animation-delay: 0.16s; }\n.sa-typing-dots span:nth-child(3) { animation-delay: 0.32s; }\n\n@keyframes saTypingBounce {\n  0%, 80%, 100% { transform: translateY(0); opacity: 0.4; }\n  40%           { transform: translateY(-4px); opacity: 1; }\n}\n\n/* \u0634\u0631\u064a\u0637 \u0627\u0644\u0627\u0642\u062a\u0631\u0627\u062d\u0627\u062a \u0627\u0644\u0633\u0631\u064a\u0639\u0629 \u0648\u0625\u062f\u062e\u0627\u0644 \u0627\u0644\u0631\u0633\u0627\u0644\u0629 */\n.sa-quick-chips {\n  padding: 8px 14px 4px;\n  display: flex;\n  align-items: center;\n  gap: 6px;\n  overflow-x: auto;\n  scrollbar-width: none;\n  background: rgba(255, 255, 255, 0.86);\n  border-top: 1px solid var(--glass-border, rgba(34, 24, 24, 0.08));\n}\n\n.sa-quick-chips::-webkit-scrollbar { display: none; }\n\n.sa-quick-chip {\n  display: inline-flex;\n  align-items: center;\n  gap: 5px;\n  padding: 6px 11px;\n  border-radius: var(--radius-pill, 999px);\n  border: 1px solid var(--glass-border, rgba(34, 24, 24, 0.09));\n  background: var(--bg-paper, #FAF7F5);\n  color: var(--ink-800, #2C2222);\n  font-size: 0.77rem;\n  font-weight: 600;\n  white-space: nowrap;\n  cursor: pointer;\n  transition: background 0.18s ease, border-color 0.18s ease, color 0.18s ease;\n}\n\n.sa-quick-chip:hover {\n  background: var(--brand-soft, rgba(198, 40, 40, 0.10));\n  border-color: var(--brand-border, rgba(198, 40, 40, 0.24));\n  color: var(--brand-600, #A51D24);\n}\n\n.sa-quick-chip i,\n.sa-quick-chip svg {\n  width: 13px;\n  height: 13px;\n  color: var(--brand-500, #C62828);\n}\n\n.sa-input-form {\n  padding: 10px 14px 12px;\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  background: #fff;\n}\n\n.sa-input-field {\n  flex: 1;\n  min-width: 0;\n  padding: 10px 14px;\n  border-radius: var(--radius-pill, 999px);\n  border: 1px solid var(--glass-border, rgba(34, 24, 24, 0.10));\n  background: var(--bg-paper, #FAF7F5);\n  color: var(--ink-900, #1C1616);\n  font-size: 0.88rem;\n}\n\n.sa-input-field:focus {\n  outline: none;\n  border-color: var(--brand-500, #C62828);\n  background: #fff;\n  box-shadow: 0 0 0 3px var(--brand-soft, rgba(198, 40, 40, 0.10));\n}\n\n.sa-send-btn {\n  width: 40px;\n  height: 40px;\n  border-radius: 50%;\n  border: none;\n  background: linear-gradient(135deg, var(--brand-500, #C62828), var(--brand-600, #A51D24));\n  color: #fff;\n  display: inline-flex;\n  align-items: center;\n  justify-content: center;\n  cursor: pointer;\n  flex-shrink: 0;\n  box-shadow: 0 6px 16px var(--brand-glow, rgba(198, 40, 40, 0.26));\n  transition: transform 0.18s ease, opacity 0.18s ease;\n}\n\n.sa-send-btn:hover:not(:disabled) { transform: scale(1.06); }\n.sa-send-btn:active:not(:disabled) { transform: scale(0.92); }\n.sa-send-btn:disabled { opacity: 0.55; cursor: not-allowed; }\n.sa-send-btn i,\n.sa-send-btn svg { width: 17px; height: 17px; }\n\n/* ============================================================================\n * 4. \u0646\u0633\u062e\u0629 \u0627\u0644\u0635\u0641\u062d\u0629 \u0627\u0644\u0643\u0627\u0645\u0644\u0629 \u0644\u0644\u0645\u0633\u0627\u0639\u062f\u0629 (Desktop Split + Mobile Stacked)\n * ========================================================================== */\n.sa-page-grid {\n  display: grid;\n  grid-template-columns: 320px 1fr;\n  gap: 20px;\n  align-items: start;\n}\n\n.sa-page-sidebar {\n  padding: 24px 20px;\n  border-radius: 28px;\n  display: flex;\n  flex-direction: column;\n  align-items: center;\n  text-align: center;\n  gap: 14px;\n  background: linear-gradient(160deg, rgba(255, 255, 255, 0.90), rgba(254, 242, 242, 0.84));\n}\n\n.sa-page-bio {\n  font-size: 0.86rem;\n  color: var(--text-secondary, #5D5151);\n  line-height: 1.72;\n}\n\n.sa-page-capabilities {\n  width: 100%;\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n  text-align: right;\n  padding-top: 10px;\n  border-top: 1px solid var(--glass-border, rgba(34, 24, 24, 0.08));\n}\n\n.sa-cap-item {\n  display: flex;\n  align-items: center;\n  gap: 8px;\n  font-size: 0.82rem;\n  color: var(--ink-800, #2C2222);\n  padding: 7px 10px;\n  border-radius: 12px;\n  background: rgba(255, 255, 255, 0.78);\n  border: 1px solid var(--glass-border, rgba(34, 24, 24, 0.07));\n}\n\n.sa-cap-item i,\n.sa-cap-item svg {\n  width: 15px;\n  height: 15px;\n  color: var(--brand-500, #C62828);\n  flex-shrink: 0;\n}\n\n.sa-page-chat-card {\n  border-radius: 28px;\n  overflow: hidden;\n  display: flex;\n  flex-direction: column;\n  min-height: 540px;\n  max-height: 74vh;\n}\n\n.sa-page-chat-bar {\n  padding: 14px 18px;\n  border-bottom: 1px solid var(--glass-border, rgba(34, 24, 24, 0.08));\n  background: rgba(255, 255, 255, 0.88);\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 10px;\n  flex-wrap: wrap;\n}\n\n/* ============================================================================\n * 5. \u0627\u0644\u062a\u062c\u0627\u0648\u0628 \u0645\u0639 \u0627\u0644\u0634\u0627\u0634\u0627\u062a \u0627\u0644\u0635\u063a\u064a\u0631\u0629 \u0648\u0627\u062d\u062a\u0631\u0627\u0645 prefers-reduced-motion\n * ========================================================================== */\n@media (max-width: 860px) {\n  .sa-page-grid {\n    grid-template-columns: 1fr;\n  }\n\n  .sa-page-sidebar {\n    padding: 18px 16px;\n  }\n\n  .sa-avatar-frame.size-lg {\n    width: 96px;\n    height: 96px;\n  }\n\n  .sa-page-chat-card {\n    min-height: 440px;\n    max-height: none;\n  }\n}\n\n@media (max-width: 720px) {\n  .quote-ribbon-inner {\n    padding: 6px 12px;\n    gap: 8px;\n    justify-content: space-between;\n  }\n\n  .quote-ribbon-content {\n    text-align: right;\n    justify-content: flex-start;\n  }\n\n  .quote-ribbon-text {\n    font-size: 0.78rem;\n  }\n\n  .quote-ribbon-author {\n    font-size: 0.72rem;\n  }\n\n  /* \u0625\u0628\u0639\u0627\u062f \u0627\u0644\u0641\u0642\u0627\u0639\u0629 \u0627\u0644\u0639\u0627\u0626\u0645\u0629 \u0639\u0646 \u0627\u0644\u0634\u0631\u064a\u0637 \u0627\u0644\u0633\u0641\u0644\u064a .store-dock \u0628\u0645\u0633\u0627\u062d\u0629 \u0645\u0631\u064a\u062d\u0629 \u0648\u0622\u0645\u0646\u0629 */\n  .sa-widget-root {\n    left: 14px;\n    bottom: calc(82px + var(--safe-bottom, 0px));\n  }\n\n  \n@media (prefers-reduced-motion: reduce) {\n  .sa-avatar-svg .av-halo,\n  .sa-avatar-svg .av-breathe,\n  .sa-avatar-svg .av-head,\n  .sa-avatar-svg .av-sway-accent,\n  .sa-avatar-svg .av-blink,\n  .sa-avatar-svg .av-lens-glint,\n  .sa-avatar-svg .av-book,\n  .sa-avatar-svg .av-wave-hand,\n  .sa-avatar-svg .av-think-dot-1,\n  .sa-avatar-svg .av-think-dot-2,\n  .sa-avatar-svg .av-think-dot-3,\n  .sa-avatar-svg .av-type-sparks,\n  .sa-typing-dots span {\n    animation: none !important;\n  }\n\n  .quote-ribbon-content {\n    transform: none !important;\n    transition: opacity 0.15s ease !important;\n  }\n}\n" + [
    "}\n.sa-widget-root{z-index:9990}",
    "body.sa-app-mode .sa-widget-root{bottom:calc(92px + env(safe-area-inset-bottom,0px))}",
    ".sa-panel{max-height:min(620px,calc(100dvh - 150px))}",
    ".sa-icon-btn{width:34px;height:34px;border-radius:50%;border:1px solid rgba(198,40,40,.18);background:rgba(255,255,255,.85);color:#A51D24;display:inline-flex;align-items:center;justify-content:center;cursor:pointer}",
    ".sa-icon-btn svg{width:16px;height:16px}",
    /* عنوان الدار: خط أصغر، سطر واحد */
    ".sa-site-title{font-size:.72rem!important;font-weight:600!important;line-height:1.35!important;white-space:nowrap!important;overflow:hidden;text-overflow:ellipsis;max-width:46vw;display:block}",
    /* الوصف يُخفى ولا يُحذف */
    ".sa-desc-hidden{display:none!important}",
    /* المقولة مكان الوصف: نفس خطه (ترث كلاس الوصف)، شفافة بلا زجاج، علامتا اقتباس جانبيتان */
    ".sa-quote-inline{background:transparent!important;background-color:transparent!important;border:0!important;box-shadow:none!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;display:block;width:100%!important;max-width:none!important;text-wrap:balance;transition:opacity .34s ease,transform .34s ease}",
    ".sa-quote-line{display:flex;align-items:baseline;gap:.45em;width:100%}",
    ".sa-quote-text{flex:1;min-width:0;width:100%;font:inherit;text-wrap:balance}",
    ".sa-quote-inline.is-fading{opacity:0;transform:translateY(-4px)}",
    ".sa-quote-mark{color:#C62828;font-weight:800;line-height:1;flex-shrink:0;font-size:1.15em}",
    ".sa-quote-author{display:block;width:100%;margin-top:.15em;line-height:1.5;font-weight:700;color:#A51D24;white-space:nowrap}",
    ".sa-quote-author::before{content:'— ';opacity:.7}",
    /* نفس القاعدة لأي شريط نحيف/هيرو منسوخ داخل هذه الواجهة */
    ".quote-ribbon-content,.hero-quote-content{display:block;width:100%;max-width:none}",
    ".quote-ribbon-line,.hero-quote-line{display:flex;align-items:baseline;gap:8px;width:100%}",
    ".quote-ribbon-text,.hero-quote-text{flex:1;min-width:0;width:100%;font:inherit;text-wrap:balance;text-align:center}",
    ".hero-quote-text{text-align:inherit}",
    ".quote-ribbon-author,.hero-quote-author{display:block;width:100%;text-align:center;margin-top:2px}",
    ".hero-quote-author{text-align:inherit}",
    ".hero-quote-host{width:100%;max-width:none;background:transparent;border:0;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none}",
    ".sa-book-card{display:flex;gap:10px;align-items:center;background:rgba(255,255,255,.75);border:1px solid rgba(198,40,40,.14);border-radius:16px;padding:8px;margin-top:8px;text-align:right}",
    ".sa-book-card img{width:42px;height:58px;object-fit:cover;border-radius:8px;flex-shrink:0;background:#f3e2e2}",
    ".sa-book-card .sa-bc-t{font-weight:700;font-size:.86rem;line-height:1.4}",
    ".sa-book-card .sa-bc-a{font-size:.76rem;opacity:.75}",
    ".sa-book-card .sa-bc-p{font-size:.78rem;font-weight:700;color:#A51D24}",
    ".sa-confirm-back{position:fixed;inset:0;z-index:9995;background:rgba(45,16,16,.38);display:flex;align-items:center;justify-content:center;padding:18px}",
    ".sa-confirm{background:rgba(255,255,255,.96);backdrop-filter:blur(20px);border:1px solid rgba(198,40,40,.22);border-radius:24px;max-width:380px;width:100%;padding:20px;box-shadow:0 26px 64px rgba(38,14,14,.28);font-family:inherit}",
    ".sa-confirm h4{margin:0 0 8px;font-size:1rem;color:#2C2222}",
    ".sa-confirm p{margin:0 0 16px;font-size:.88rem;line-height:1.7;color:#5b4a4a}",
    ".sa-confirm-row{display:flex;gap:10px}",
    ".sa-confirm-row button{flex:1;border-radius:999px;padding:11px;cursor:pointer;font-family:inherit;font-weight:700;font-size:.9rem}",
    ".sa-btn-yes{background:#C62828;color:#fff;border:0}",
    ".sa-btn-no{background:transparent;color:#A51D24;border:1px solid rgba(198,40,40,.35)}",
    ".sa-dock-btn{display:inline-flex;align-items:center;gap:6px;cursor:pointer;border:0;background:transparent;font-family:inherit;color:inherit;padding:4px 8px;border-radius:999px}",
    ".sa-dock-btn .sa-avatar-frame{width:36px;height:36px;border-radius:50%;overflow:hidden;border:1.5px solid rgba(198,40,40,.35);background:rgba(255,255,255,.9);flex-shrink:0}",
    ".sa-dock-btn .sa-dock-label{font-size:.78rem;font-weight:700}",
    ".sa-dock-btn.is-open{background:rgba(198,40,40,.12)}",
    "body.sa-dock-mode .sa-widget-root{left:50%;transform:translateX(-50%);align-items:center}",
    /* لا فقاعة إطلاقاً: أيقونة المساعدة داخل الشريط السفلي فقط، والشريط ظاهر دائماً */
    ".sa-bottom-bar{position:fixed;bottom:calc(12px + var(--safe-bottom,0px));left:50%;transform:translateX(-50%);z-index:60;display:flex;align-items:center;justify-content:center;gap:8px;padding:8px;border-radius:26px;background:rgba(255,255,255,.90);backdrop-filter:blur(22px) saturate(180%);-webkit-backdrop-filter:blur(22px) saturate(180%);border:1px solid var(--brand-border,rgba(198,40,40,.22));box-shadow:0 18px 42px rgba(38,14,14,.18)}",
    "@media (max-width:1023px){body.sa-landing-mode .mobile-action-dock:has(> #sa-dock-btn){grid-template-columns:1fr 1fr auto;align-items:center}}",
    "@media (min-width:1024px){body.sa-landing-mode .mobile-action-dock{display:grid!important;grid-template-columns:1fr 1fr;align-items:center;gap:8px;position:fixed;bottom:calc(14px + var(--safe-bottom,0px));left:50%;right:auto;transform:translateX(-50%)!important;width:min(640px,calc(100vw - 32px));z-index:60;padding:8px;border-radius:26px;background:rgba(255,255,255,.90);backdrop-filter:blur(22px) saturate(180%);-webkit-backdrop-filter:blur(22px) saturate(180%);border:1px solid var(--brand-border,rgba(198,40,40,.22));box-shadow:0 18px 42px rgba(38,14,14,.18);opacity:1!important;pointer-events:auto!important}body.sa-landing-mode .mobile-action-dock:has(> #sa-dock-btn){grid-template-columns:1fr 1fr auto}body.sa-landing-mode .mobile-action-dock .dock-cta-btn{min-height:48px;padding:10px 12px;border-radius:20px;font-size:.86rem}body.sa-landing-mode{padding-bottom:96px}}"
  ].join("\n");
  var styleEl = document.createElement("style");
  styleEl.id = "safaqat-assistant-css";
  styleEl.textContent = css;
  document.head.appendChild(styleEl);
  document.body.classList.add(MODE === "app" ? "sa-app-mode" : "sa-landing-mode");

  /* ---------- الإذن والموافقات ---------- */
  function hasConsent() { try { return !!(JSON.parse(localStorage.getItem(CONSENT_KEY) || "null") || {}).granted; } catch (e) { return false; } }
  function saveConsent() {
    var rec = { granted: true, at: new Date().toISOString(), mode: MODE };
    try { localStorage.setItem(CONSENT_KEY, JSON.stringify(rec)); } catch (e) {}
    /* Firestore إن توفرت جلسة مسجّلة في الصفحة */
    try {
      var fb = window.firebase;
      var user = fb && fb.auth && fb.auth().currentUser;
      if (user && fb.firestore) {
        fb.firestore().collection("users").doc(user.uid)
          .set({ assistantConsent: rec }, { merge: true }).catch(function () {});
      }
    } catch (e) {}
  }
  function restoreConsentFromFirestore() {
    if (hasConsent()) return;
    try {
      var fb = window.firebase;
      var user = fb && fb.auth && fb.auth().currentUser;
      if (user && fb.firestore) {
        fb.firestore().collection("users").doc(user.uid).get().then(function (snap) {
          var d = snap && snap.exists ? snap.data() : null;
          if (d && d.assistantConsent && d.assistantConsent.granted) {
            try { localStorage.setItem(CONSENT_KEY, JSON.stringify(d.assistantConsent)); } catch (e) {}
          }
        }).catch(function () {});
      }
    } catch (e) {}
  }
  /* تأكيد كل إجراء؛ أول مرة يُسجَّل الإذن العام */
  function askConfirm(title, body) {
    return new Promise(function (resolve) {
      var first = !hasConsent();
      var back = document.createElement("div");
      back.className = "sa-confirm-back"; back.setAttribute("role", "dialog"); back.setAttribute("aria-modal", "true");
      back.innerHTML = '<div class="sa-confirm"><h4>' + esc(title) + "</h4><p>" + esc(body) +
        (first ? "<br><br>هذه أول مرة: بموافقتك تسمح لـ«" + esc(meta().name) + "» بتنفيذ إجراءات التنقّل وفتح الكتب نيابة عنك، وسيُطلب تأكيدك قبل كل إجراء، ويُحفظ إذنك على جهازك" + (MODE === "app" ? " وحسابك إن كنت مسجّلاً" : "") + "." : "") +
        '</p><div class="sa-confirm-row"><button type="button" class="sa-btn-yes">' + (first ? "أوافق ونفّذ" : "نعم، نفّذ") +
        '</button><button type="button" class="sa-btn-no">إلغاء</button></div></div>';
      document.body.appendChild(back);
      function done(v) { back.remove(); resolve(v); }
      back.querySelector(".sa-btn-yes").addEventListener("click", function () { if (first) saveConsent(); done(true); });
      back.querySelector(".sa-btn-no").addEventListener("click", function () { done(false); });
      back.addEventListener("click", function (e) { if (e.target === back) done(false); });
      back.querySelector(".sa-btn-yes").focus();
    });
  }

  /* ---------- تنفيذ الإجراءات مباشرة ---------- */
  function scrollToId(id) {
    var el = document.getElementById(id);
    if (!el) return false;
    if (el.classList.contains("hidden")) el.classList.remove("hidden");
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    return true;
  }
  function appNavigate(route) { window.location.hash = "#" + route; }
  function runAction(action) {
    if (!action || !action.type) return Promise.resolve(false);
    var label = action.label || "تنفيذ الإجراء";
    return askConfirm(label, action.confirm || ("هل أنفّذ الآن: " + label + "؟")).then(function (ok) {
      if (!ok) { pushMsg("assistant", "حسناً، لن أنفّذ شيئاً. أخبرني بما تريد متى شئت."); paint(); return false; }
      var done = true;
      switch (action.type) {
        case "scroll": done = scrollToId(action.id); if (done) state.open = false; break;
        case "app-route": appNavigate(action.route); state.open = false; break;
        case "open-url": window.open(action.url, "_blank", "noopener"); break;
        case "same-url": window.location.href = action.url; break;
        default: done = false;
      }
      if (done) pushMsg("assistant", action.doneText || "تم التنفيذ.");
      paint();
      return done;
    });
  }
  function bookActions(book) {
    if (MODE === "app") {
      return [
        { label: "افتح الكتاب داخل التطبيق", type: "app-route", route: "book/" + encodeURIComponent(book.id),
          confirm: "أفتح «" + book.title + "» داخل تطبيق صاد الآن؟", doneText: "فتحت لك «" + book.title + "» داخل التطبيق." },
        { label: "شراء / إضافة للسلة في المتجر", type: "open-url", url: STORE + "/?p=book&id=" + encodeURIComponent(book.id),
          confirm: "السلة في متجر الدار، أفتح صفحة «" + book.title + "» في المتجر لتضيفه للسلة وتكمل الشراء؟", doneText: "فتحت صفحة الكتاب في المتجر." }
      ];
    }
    return [
      { label: "افتح الكتاب في المتجر", type: "open-url", url: STORE + "/?p=book&id=" + encodeURIComponent(book.id),
        confirm: "أفتح «" + book.title + "» في متجر الدار الآن؟", doneText: "فتحت لك «" + book.title + "» في المتجر." },
      { label: "أضف للسلة", type: "open-url", url: STORE + "/?p=book&id=" + encodeURIComponent(book.id),
        confirm: "السلة تعمل داخل المتجر (نطاق مختلف)، أفتح صفحة «" + book.title + "» مباشرة لتضيفه للسلة من هناك؟", doneText: "فتحت صفحة الكتاب في المتجر لإضافته للسلة." },
      { label: "المكتبة الحية هنا", type: "scroll", id: "live-catalog",
        confirm: "أنقلك إلى قسم المكتبة الحية في هذه الصفحة؟", doneText: "هذه المكتبة الحية." }
    ];
  }
  function navActions(kind) {
    if (MODE === "app") {
      if (kind === "library") return [{ label: "افتح مكتبتي", type: "app-route", route: "library", confirm: "أنقلك إلى مكتبتك داخل التطبيق؟", doneText: "هذه مكتبتك." }];
      if (kind === "discover") return [{ label: "اكتشف الكتب", type: "app-route", route: "discover", confirm: "أنقلك إلى صفحة اكتشاف الكتب؟", doneText: "هذه صفحة الاكتشاف." }];
      if (kind === "subscriptions") return [
        { label: "اشتراكي في التطبيق", type: "app-route", route: "settings", confirm: "أنقلك إلى إعدادات حسابك داخل التطبيق لمتابعة اشتراكك؟", doneText: "هذه إعدادات حسابك." },
        { label: "باقات الاشتراك في المتجر", type: "open-url", url: STORE + "/?p=subscriptions", confirm: "أفتح باقات اشتراك تطبيق صاد في المتجر؟", doneText: "فتحت باقات الاشتراك في المتجر." }];
      if (kind === "orders") return [{ label: "طلباتي وفواتيري في المتجر", type: "open-url", url: STORE + "/?p=account", confirm: "الطلبات والفواتير في حسابك بالمتجر، أفتحه لك الآن؟", doneText: "فتحت حسابك في المتجر." }];
    }
    if (kind === "library" || kind === "discover") return [{ label: "المكتبة الحية", type: "scroll", id: "live-catalog", confirm: "أنقلك إلى قسم المكتبة الحية في هذه الصفحة؟", doneText: "هذه المكتبة الحية." }];
    if (kind === "subscriptions") return [
      { label: "الباقات هنا", type: "scroll", id: "packages-section", confirm: "أنقلك إلى قسم باقات الاشتراك في هذه الصفحة؟", doneText: "هذه باقات الاشتراك." },
      { label: "الاشتراك في المتجر", type: "open-url", url: STORE + "/?p=subscriptions", confirm: "أفتح صفحة الاشتراك في المتجر؟", doneText: "فتحت صفحة الاشتراك." }];
    if (kind === "orders") return [{ label: "طلباتي وفواتيري في المتجر", type: "open-url", url: STORE + "/?p=account", confirm: "الطلبات والفواتير في حسابك بالمتجر، أفتحه لك الآن؟", doneText: "فتحت حسابك في المتجر." }];
    return [];
  }

  /* ---------- الكتالوج والمقولات ---------- */
  function loadCatalog() {
    if (state.books) return Promise.resolve(state.books);
    if (state.catalogLoading) return state.catalogLoading;
    state.catalogLoading = fetchJson(API + "/catalog/books.json").then(function (r) {
      state.books = (r.json && r.json.books) || [];
      return state.books;
    }).catch(function () { state.books = []; return state.books; });
    return state.catalogLoading;
  }
  function loadQuotes() {
    return fetchJson(API + "/catalog/quotes.json", { cache: "no-store" }).then(function (r) {
      var qs = ((r.json && r.json.quotes) || []).filter(function (q) { return q && q.text; });
      if (qs.length) { state.quotes = qs; state.quoteIdx = Math.floor(Math.random() * qs.length); }
      applyQuotePlacement(); paintQuote(true);
    }).catch(function () {});
  }

  /* ---------- المقولة مكان الوصف + عنوان الدار ---------- */
  function descEl() {
    return document.getElementById("hero-subtitle") || document.querySelector(".greeting-subtitle");
  }
  function applyTitleStyle() {
    var t = document.getElementById("brand-site-subtitle");
    if (t) t.classList.add("sa-site-title");
    var lt = document.querySelector(".logo-mark-text");
    if (lt) { if (lt.textContent.trim() !== "دار صفقات كتابية للنشر والتوزيع") lt.textContent = "دار صفقات كتابية للنشر والتوزيع"; lt.classList.add("sa-site-title"); }
  }
  function quoteNode() { return document.getElementById("sa-quote-inline"); }
  function applyQuotePlacement() {
    applyTitleStyle();
    var desc = descEl(), q = quoteNode();
    if (!state.flags.quotes || !state.quotes.length) {
      if (q) q.remove();
      if (desc) desc.classList.remove("sa-desc-hidden");
      return;
    }
    if (desc) {
      desc.classList.add("sa-desc-hidden"); /* يُخفى لا يُحذف */
      if (!q) {
        q = document.createElement("p");
        q.id = "sa-quote-inline";
        q.setAttribute("aria-live", "polite");
        desc.parentNode.insertBefore(q, desc.nextSibling);
      }
      var wantCls=(desc.className||"").replace("sa-desc-hidden","").trim()+" sa-quote-inline"; if(q.className!==wantCls) q.className=wantCls;
      if (q.previousElementSibling !== desc) desc.parentNode.insertBefore(q, desc.nextSibling);
    } else if (!q) {
      /* لا وصف في هذه الواجهة: شريط نحيف شفاف تحت الهيدر مباشرة */
      var header = document.querySelector("header");
      if (!header || !header.parentNode) return;
      q = document.createElement("p");
      q.id = "sa-quote-inline"; q.className = "sa-quote-inline";
      q.style.cssText = "width:100%;box-sizing:border-box;text-align:center;padding:6px 16px;margin:0;font-size:.85rem";
      header.parentNode.insertBefore(q, header.nextSibling);
    }
    if (q && !q.dataset.bound) {
      q.dataset.bound = "1";
      q.addEventListener("mouseenter", function () { state.quotePaused = true; });
      q.addEventListener("mouseleave", function () { state.quotePaused = false; });
    }
    paintQuote(true);
  }
  function paintQuote(instant) {
    var q = quoteNode();
    if (!q || !state.quotes.length || !state.flags.quotes) return;
    var item = state.quotes[state.quoteIdx % state.quotes.length];
    var html = '<span class="sa-quote-line"><span class="sa-quote-mark" aria-hidden="true">❝</span>' +
      '<span class="sa-quote-text">' + esc(item.text) + '</span>' +
      '<span class="sa-quote-mark" aria-hidden="true">❞</span></span>' +
      (item.author ? '<span class="sa-quote-author">' + esc(item.author) + "</span>" : "");
    if (instant || q.innerHTML === html) { q.innerHTML = html; return; }
    q.classList.add("is-fading");
    setTimeout(function () { q.innerHTML = html; q.classList.remove("is-fading"); }, 340);
  }
  function startQuoteRotation() {
    if (state.quoteTimer) clearInterval(state.quoteTimer);
    state.quoteTimer = setInterval(function () {
      if (!state.flags.quotes || state.quotePaused || document.hidden || state.quotes.length < 2) return;
      state.quoteIdx = (state.quoteIdx + 1) % state.quotes.length;
      paintQuote(false);
    }, QUOTE_MS);
  }

  /* ---------- المحادثة ---------- */
  function pushMsg(role, text, extra) {
    var m = { role: role, text: text || "", books: (extra && extra.books) || null, actions: (extra && extra.actions) || null };
    state.messages.push(m);
    if (state.messages.length > 60) state.messages.splice(0, state.messages.length - 60);
    return m;
  }
  function priceText(b) {
    if (b.isFree) return "مجاني";
    if (b.paperPrice) return Number(b.paperPrice).toLocaleString("ar-EG") + " ر.س";
    return "";
  }
  function bookCardHtml(b, mi, bi) {
    return '<div class="sa-book-card">' + (b.cover ? '<img src="' + esc(b.cover) + '" alt="" loading="lazy" onerror="this.style.display=\'none\'">' : "") +
      '<div style="min-width:0"><div class="sa-bc-t">' + esc(b.title) + '</div><div class="sa-bc-a">' + esc(b.authorName || "") +
      (b.category ? " · " + esc(b.category) : "") + '</div>' + (priceText(b) ? '<div class="sa-bc-p">' + esc(priceText(b)) + "</div>" : "") +
      '<div class="sa-msg-links" style="margin-top:6px">' +
      bookActions(b).map(function (a, ai) {
        return '<button type="button" class="sa-msg-link-chip" data-sa-book-action="' + mi + ":" + bi + ":" + ai + '">' + esc(a.label) + "</button>";
      }).join("") + "</div></div></div>";
  }
  function messagesHtml() {
    return state.messages.map(function (m, mi) {
      var inner = '<div class="sa-bubble">' + esc(m.text).replace(/\n/g, "<br>") + "</div>";
      if (m.books && m.books.length) inner += m.books.map(function (b, bi) { return bookCardHtml(b, mi, bi); }).join("");
      if (m.actions && m.actions.length) {
        inner += '<div class="sa-msg-links">' + m.actions.map(function (a, ai) {
          return '<button type="button" class="sa-msg-link-chip" data-sa-action="' + mi + ":" + ai + '">' + esc(a.label) + "</button>";
        }).join("") + "</div>";
      }
      return '<div class="sa-msg-row ' + m.role + '">' + inner + "</div>";
    }).join("") + (state.busy ? '<div class="sa-msg-row assistant"><div class="sa-typing-pill" role="status"><span class="sa-typing-dots"><span></span><span></span><span></span></span></div></div>' : "");
  }
  var QUICK = [
    { label: "رشّح لي كتاباً", prompt: "رشّح لي كتاباً مميزاً" },
    { label: "باقات الاشتراك", prompt: "ما هي باقات الاشتراك؟" },
    { label: "المكتبة", prompt: "أرني المكتبة" },
    { label: "طلباتي وفواتيري", prompt: "أين طلباتي وفواتيري؟" }
  ];

  var host = null;
  function paint() {
    if (!host) return;
    if (!state.flags.mai) { host.style.display = "none"; return; }
    host.style.display = "";
    var m = meta(), st = m.states[state.visual] || m.states.idle;
    var prevVal = (host.querySelector("#sa-widget-input") || {}).value || "";
    var hadFocus = document.activeElement && document.activeElement.id === "sa-widget-input";
    host.innerHTML =
      (state.open ?
        '<section id="sa-widget-panel" class="sa-panel" role="dialog" aria-label="نافذة المساعدة — ' + esc(m.name) + '">' +
          '<div class="sa-panel-header"><div class="sa-panel-head-top"><div class="sa-persona-meta">' +
            avatarHtml("md") +
            "<div><h3>" + esc(m.name) + '</h3><span class="sa-state-caption"><i data-lucide="' + esc(st.icon) + '"></i><span>' + esc(st.label) + "</span></span></div></div>" +
            '<div class="sa-panel-head-actions"><button type="button" class="sa-icon-btn" id="sa-btn-close-panel" aria-label="إغلاق نافذة المساعدة"><i data-lucide="x"></i></button></div></div>' +
            personaSwitchHtml() +
          "</div>" +
          '<div class="sa-messages" id="sa-widget-messages" aria-live="polite">' + messagesHtml() + "</div>" +
          '<div class="sa-quick-chips">' + QUICK.map(function (q, i) {
            return '<button type="button" class="sa-quick-chip" data-sa-quick="' + i + '">' + esc(q.label) + "</button>";
          }).join("") + "</div>" +
          '<form class="sa-input-form" id="sa-widget-form"><input type="text" id="sa-widget-input" class="sa-input-field" placeholder="اسأل ' + esc(m.name) + ' عن كتاب أو اشتراك..." autocomplete="off" value="' + esc(prevVal) + '" aria-label="اكتب سؤالك للمساعد">' +
          '<button type="submit" class="sa-send-btn" ' + (state.busy ? "disabled" : "") + ' aria-label="إرسال الرسالة"><i data-lucide="send"></i></button></form>' +
        "</section>" : "");

    var closeBtn = host.querySelector("#sa-btn-close-panel");
    if (closeBtn) closeBtn.addEventListener("click", function () { state.open = false; paint(); });
    host.querySelectorAll("[data-pick-persona]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.persona = btn.getAttribute("data-pick-persona") === "rawi" ? "rawi" : "mai";
        try { localStorage.setItem("safaqat_assistant_persona_v1", state.persona); } catch (e) {}
        pushMsg("assistant", meta().shortGreeting, { actions: navActions("library").concat(navActions("subscriptions")) });
        setVisual("welcome", 2000); syncDock(); paint();
      });
    });
    host.querySelectorAll("[data-sa-quick]").forEach(function (btn) {
      btn.addEventListener("click", function () { handleUser(QUICK[Number(btn.getAttribute("data-sa-quick"))].prompt); });
    });
    host.querySelectorAll("[data-sa-action]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var parts = btn.getAttribute("data-sa-action").split(":");
        var msg = state.messages[Number(parts[0])];
        if (msg && msg.actions) runAction(msg.actions[Number(parts[1])]);
      });
    });
    host.querySelectorAll("[data-sa-book-action]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var parts = btn.getAttribute("data-sa-book-action").split(":");
        var msg = state.messages[Number(parts[0])];
        var book = msg && msg.books && msg.books[Number(parts[1])];
        if (book) runAction(bookActions(book)[Number(parts[2])]);
      });
    });
    var form = host.querySelector("#sa-widget-form");
    if (form) form.addEventListener("submit", function (e) {
      e.preventDefault();
      var inp = host.querySelector("#sa-widget-input");
      var v = inp ? inp.value : "";
      if (inp) inp.value = "";
      handleUser(v);
    });
    var box = host.querySelector("#sa-widget-messages");
    if (box) box.scrollTop = box.scrollHeight;
    if (hadFocus) { var i2 = host.querySelector("#sa-widget-input"); if (i2) i2.focus(); }
    refreshIcons(host);
  }
  var visualTimer = null;
  function setVisual(v, backMs) {
    state.visual = v;
    if (visualTimer) clearTimeout(visualTimer);
    if (backMs) visualTimer = setTimeout(function () { state.visual = "idle"; paint(); }, backMs);
  }
  function ensureGreeting() {
    if (state.messages.length) return;
    pushMsg("assistant", meta().shortGreeting, { actions: navActions("library").concat(navActions("subscriptions")) });
  }

  /* ---------- عقل محلي فوق الكتالوج (بديل عند 501) ---------- */
  function searchBooks(q, limit) {
    var nq = norm(q), words = nq.split(" ").filter(function (w) { return w.length > 2; });
    var scored = (state.books || []).map(function (b) {
      var hay = norm([b.title, b.authorName, b.category, b.branch, (b.tags || []).join ? b.tags.join(" ") : b.tags].join(" "));
      var desc = norm(b.description || "");
      var score = 0;
      if (nq && norm(b.title).indexOf(nq) > -1) score += 50;
      words.forEach(function (w) {
        if (norm(b.title).indexOf(w) > -1) score += 12;
        if (norm(b.authorName).indexOf(w) > -1) score += 10;
        if (hay.indexOf(w) > -1) score += 5;
        if (desc.indexOf(w) > -1) score += 1;
      });
      if (b.isFeatured) score += 2;
      return { b: b, score: score };
    }).filter(function (x) { return x.score > 4; }).sort(function (a, b2) { return b2.score - a.score; });
    return scored.slice(0, limit || 3).map(function (x) { return x.b; });
  }
  function localReply(text) {
    var q = norm(text);
    function has() { for (var i = 0; i < arguments.length; i++) if (q.indexOf(norm(arguments[i])) > -1) return true; return false; }
    if (has("اشتراك", "باقه", "باقات", "vip", "عضويه")) {
      return { text: "باقات اشتراك تطبيق صاد تفتح لك القراءة الرقمية المحمية في التطبيق، والاشتراك يتم من متجر الدار بحسابك الموثّق. أنقلك إليها؟", actions: navActions("subscriptions") };
    }
    if (has("طلب", "فاتوره", "فواتير", "سله", "شحن", "دفع")) {
      return { text: "طلباتك وفواتيرك وسلتك في حسابك بمتجر الدار. أفتحه لك مباشرة؟", actions: navActions("orders") };
    }
    if (has("مكتبتي", "مكتبة", "رفوف", "تصفح", "اكتشف")) {
      return { text: MODE === "app" ? "أنقلك إلى مكتبتك أو صفحة الاكتشاف داخل التطبيق؟" : "المكتبة الحية في هذه الصفحة تعرض إصدارات الدار الحالية. أنقلك إليها؟",
        actions: navActions("library").concat(MODE === "app" ? navActions("discover") : []) };
    }
    if (has("مقوله", "اقتباس", "حكمه")) {
      var item = state.quotes[state.quoteIdx % Math.max(1, state.quotes.length)];
      return { text: item ? ("❝ " + item.text + " ❞" + (item.author ? " — " + item.author : "")) : "المقولات الموثقة تظهر أعلى الصفحة وتتبدل كل دقيقتين." };
    }
    if (has("سلام", "مرحبا", "اهلا", "هلا") && q.length < 30) {
      return { text: meta().shortGreeting, actions: navActions("library").concat(navActions("subscriptions")) };
    }
    var free = has("مجاني", "مجانا");
    var found = searchBooks(text, 3);
    if (free && state.books) {
      var frees = state.books.filter(function (b) { return b.isFree; }).slice(0, 3);
      if (frees.length) return { text: "هذه إصدارات مجانية من كتالوج الدار:", books: frees };
    }
    if (found.length) {
      return { text: "وجدت لك في كتالوج الدار ما يقارب طلبك. اختر كتاباً وسأنفّذ فتحه بعد تأكيدك:", books: found };
    }
    if (has("رشح", "اقترح", "كتاب", "روايه", "اقرا", "جديد")) {
      var picks = (state.books || []).filter(function (b) { return b.cover; })
        .sort(function (a, b) { return (b.isFeatured ? 1 : 0) - (a.isFeatured ? 1 : 0); }).slice(0, 3);
      if (picks.length) return { text: "أرشّح لك من إصدارات الدار الحالية:", books: picks };
    }
    return { text: "أستطيع مساعدتك في اختيار كتاب من كتالوج الدار، أو نقلك للمكتبة والباقات وطلباتك. جرّب: «رشّح لي رواية» أو اكتب اسم كتاب أو مؤلف.",
      actions: navActions("library").concat(navActions("subscriptions")) };
  }

  function handleUser(text) {
    text = String(text || "").trim();
    if (!text || state.busy) return;
    pushMsg("user", text);
    state.busy = true; setVisual("thinking"); paint();
    loadCatalog().then(function () {
      var finish = function (reply) {
        state.busy = false; setVisual("typing", 1600);
        pushMsg("assistant", reply.text, { books: reply.books, actions: reply.actions });
        paint();
      };
      if (state.aiAvailable === false) { finish(localReply(text)); return; }
      var history = state.messages.slice(-8).map(function (m) { return { role: m.role, content: m.text }; });
      fetchJson(API + "/ai/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: text, context: "الشخصية: " + state.persona + "، الوضع: " + MODE, messages: history, mode: MODE, persona: state.persona })
      }, 30000).then(function (r) {
        var replyText = r.json && (r.json.reply || r.json.text || r.json.message);
        if (r.ok && replyText) {
          state.aiAvailable = true;
          var local = localReply(text);
          finish({ text: String(replyText), books: local.books, actions: local.actions });
        } else {
          if (r.status === 501) state.aiAvailable = false;
          finish(localReply(text));
        }
      }).catch(function () { finish(localReply(text)); });
    });
  }

  /* ---------- مفاتيح الإيقاف الفورية ---------- */
  function checkFlags() {
    return fetchJson(API + "/features", null, 8000).then(function (r) {
      var f = (r.json && r.json.flags) || {};
      /* غياب المفتاح = مفعّل؛ الإيقاف فقط بقيمة false صريحة */
      var mai = f["assistant.mai"] !== false;
      var quotes = f["assistant.quotes"] !== false;
      var changed = mai !== state.flags.mai || quotes !== state.flags.quotes;
      state.flags.mai = mai; state.flags.quotes = quotes;
      if (changed) { if (!mai) state.open = false; applyQuotePlacement(); syncDock(); paint(); }
    }).catch(function () {});
  }


  /* ---------- زر المساعدة داخل الشريط السفلي العائم (الدوك) ---------- */
  function findDock() {
    return document.getElementById("morphing-dock") || document.querySelector(".mobile-action-dock") ||
      document.getElementById("sa-bottom-bar");
  }
  /* الشريط السفلي هو المكان الوحيد لزر المساعدة: إن غاب دوك الصفحة أُنشئ شريط سفلي دائم، ولا فقاعة أبداً */
  function ensureDock() {
    var dock = findDock();
    if (dock && dock.id !== "sa-bottom-bar") {
      var bar = document.getElementById("sa-bottom-bar");
      if (bar) bar.remove();
      return dock;
    }
    if (dock) return dock;
    var nav = document.createElement("nav");
    nav.id = "sa-bottom-bar";
    nav.className = "sa-bottom-bar";
    nav.setAttribute("aria-label", "الشريط السفلي");
    document.body.appendChild(nav);
    return nav;
  }
  function dockVisible() {
    var d = findDock();
    if (!d) return false;
    var cs = window.getComputedStyle(d);
    return cs.display !== "none" && cs.visibility !== "hidden" && d.getBoundingClientRect().height > 0;
  }
  function toggleAssistant() {
    state.open = !state.open;
    if (state.open) { ensureGreeting(); loadCatalog(); setVisual("welcome", 2400); }
    paint(); syncDock();
    if (state.open) setTimeout(function () { var i = host && host.querySelector("#sa-widget-input"); if (i) i.focus(); }, 80);
  }
  function syncDock() {
    var dock = state.flags.mai ? ensureDock() : null;
    var existing = document.getElementById("sa-dock-btn");
    if (!dock || !state.flags.mai) {
      if (existing) existing.remove();
      var bar = document.getElementById("sa-bottom-bar");
      if (bar) bar.remove();
      document.body.classList.remove("sa-dock-mode");
      return;
    }
    document.body.classList.add("sa-dock-mode");
    if (!existing || existing.parentNode !== dock) {
      if (existing) existing.remove();
      existing = document.createElement("button");
      existing.type = "button";
      existing.id = "sa-dock-btn";
      existing.addEventListener("click", toggleAssistant);
      dock.appendChild(existing);
    }
    var cls = (MODE === "app" ? "dock-item " : "") + "sa-dock-btn" + (state.open ? " is-open" : "");
    if (existing.className !== cls) existing.className = cls;
    existing.setAttribute("aria-label", "افتح المساعدة مع " + meta().name);
    existing.setAttribute("aria-expanded", String(state.open));
    var want = avatarHtml("sm", state.open ? state.visual : "idle") + '<span class="sa-dock-label">' + esc(meta().name) + "</span>";
    if (existing.dataset.persona !== state.persona || existing.dataset.open !== String(state.open)) {
      existing.innerHTML = want;
      existing.dataset.persona = state.persona;
      existing.dataset.open = String(state.open);
    }
    var dv = dockVisible();
    if (syncDock._dv !== dv) { syncDock._dv = dv; if (host) paint(); }
    if (host && dv) {
      var r = dock.getBoundingClientRect();
      host.style.bottom = Math.max(12, window.innerHeight - r.top + 12) + "px";
    } else if (host) host.style.bottom = "";
  }

  /* ---------- الإقلاع ---------- */
  function boot() {
    host = document.createElement("div");
    host.id = "safaqat-assistant-widget";
    host.className = "sa-widget-root";
    document.body.appendChild(host);
    paint();
    syncDock(); paint();
    applyQuotePlacement();
    loadQuotes();
    startQuoteRotation();
    checkFlags();
    setInterval(checkFlags, FLAG_MS);
    restoreConsentFromFirestore();
    /* التطبيق يعيد رسم الواجهات: أعد وضع المقولة مكان الوصف متى ظهر */
    if (window.MutationObserver) {
      var pending = false;
      new MutationObserver(function () {
        if (pending) return; pending = true;
        setTimeout(function () { pending = false; applyQuotePlacement(); syncDock(); }, 250);
      }).observe(document.body, { childList: true, subtree: true });
    }
    window.addEventListener("resize", function () { syncDock(); paint(); });
    window.SafaqatAssistant = { open: function () { if (!state.open) toggleAssistant(); }, mode: MODE };
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
