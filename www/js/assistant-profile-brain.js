/* عقل المساعد المرتبط بالملف الشخصي الإضافي الحالي في SAAD.
   يعرف الاسم والسلوك والذوق من بيانات الملف النشط فقط، بلا أي معلومة حساسة،
   وذاكرة المحادثة محفوظة لكل ملف على حدة فلا تبدأ خوارزمية جديدة عند التبديل. */
(function () {
  "use strict";
  function norm(s) {
    return String(s || "").toLowerCase()
      .replace(/[ً-ٰٟ]/g, "").replace(/[إأآا]/g, "ا").replace(/ة/g, "ه")
      .replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي").trim();
  }
  function ctx() {
    try {
      if (typeof window.SaadAssistantContext === "function") return window.SaadAssistantContext() || {};
    } catch (e) {}
    var pid = "main";
    try { pid = localStorage.getItem("saad_active_profile_v3") || "main"; } catch (e) {}
    return { profileId: pid, profileName: "", isKids: false, profileCount: 1, profileNames: [] };
  }
  function name() {
    var c = ctx();
    return String(c.profileName || "").trim();
  }
  function greeting(persona) {
    var c = ctx(), n = name();
    var who = n ? " يا " + n : "";
    var base = persona === "rawi"
      ? "حيّاك الله" + who + "! أنا راوي، أعرف ذوقك من ملفك هذا وأدلّك على أقرب رفّ يناسبك. وش تدوّر عليه اليوم؟"
      : "أهلاً بيك" + who + "! أنا مي، متابعة ذوقك من ملفك ده. تحب أرشّحلك كتاب على مزاجك ولا نكمل من حيث وقفنا؟";
    if (c.profileCount > 1 && n) {
      base += " أنت الآن في ملف «" + n + "» من " + c.profileCount + " ملفات، ومساحتك هنا محمية ومستقلة عن بقية الملفات.";
    }
    if (c.isKids) base += " ووضع الأطفال مفعّل، فلن أعرض إلا ما يناسب الأطفال.";
    return base;
  }
  var TECH = [
    [["ملف شخصي", "ملفات شخصيه", "ملفات اضافيه", "الملفات"], "الملفات الشخصية الإضافية مساحات مستقلة داخل حساب واحد: لكل ملف اسمه ومكتبته ومفضلته وتقدم قراءته وبحثه وتوصياته وذاكرتي معه، ولا تختلط بملف آخر. عند التبديل أناديك باسم الملف الحالي وأكمل من ذاكرته هو، لا أبدأ من الصفر. يمكنك حماية أي ملف برمز PIN، وتفعيل وضع الأطفال له، من الإعدادات ← الملفات الشخصية المعزولة."],
    [["بين", "pin", "رمز الحمايه", "قفل الملف"], "رمز PIN يحمي ملفاً شخصياً بعينه: عند التبديل إليه يطلب التطبيق الرمز قبل فتحه، فلا يطّلع أحد على مكتبته وتقدمه. الرمز يُحفظ مشفراً بصيغة بصمة لا نصاً صريحاً، وتغييره أو إزالته من تعديل الملف في الإعدادات."],
    [["وضع الاطفال", "اطفال"], "وضع الأطفال في ملف شخصي يعرض كتب الأطفال فقط ويخفي البودكاست وتفاعل الكبار، وتوصياتي وبحثي داخل هذا الملف يلتزمان بذلك. يُفعَّل من تعديل الملف في الإعدادات."],
    [["اوفلاين", "دون اتصال", "تنزيل", "تحميل الكتاب"], "القراءة دون اتصال: نزّل الكتاب وأنت متصل فيُحفظ مشفراً على جهازك، وتقرؤه لاحقاً بلا إنترنت. عند عودة الاتصال يتحقق التطبيق من بقاء اشتراكك، وإن انتهى تُحذف النسخة المحلية. الكتب غير الإلكترونية لا تظهر في التطبيق أصلاً، فهو للقراءة فقط."],
    [["تصوير الشاشه", "سكرين", "نسخ النص", "حمايه الكتاب", "سرقه"], "حماية الكتب: داخل القارئ يمنع النظام تصوير الشاشة وتسجيلها ونسخ النص للكتب الإلكترونية، والنسخ المنزلة مشفرة على الجهاز. هذه حماية بالطرق النظامية قدر المستطاع، ولا توجد حماية مطلقة ضد كاميرا خارجية مثلاً."],
    [["اجهزه", "حد الاجهزه", "جهاز جديد"], "حد الأجهزة: اشتراكك يعمل على عدد محدد من الأجهزة تحدده باقتك. إن بلغت الحد وسجّلت على جهاز جديد سيُرفض حتى تسجّل الخروج من جهاز قديم أو تلغيه من إعدادات أجهزتي. هذا يحمي حسابك من المشاركة العشوائية."],
    [["مزامنه", "جهاز اخر", "هاتف اخر"], "المزامنة: تقدم قراءتك ومفضلتك وبحثك وإعداداتك محفوظة سحابياً لكل ملف شخصي، فتسجّل على هاتف آخر وتجد كل شيء كما تركته، وباسم ملفك نفسه."],
    [["اشعارات", "تنبيه"], "الإشعارات تصلك عند صدور كتاب جديد أو رسالة من الدار، ويمكنك إيقافها من إعدادات النظام أو التطبيق. لا نرسل إشعارات عن إكسسوارات، فالتطبيق للقراءة والبودكاست."],
    [["تحديث التطبيق", "تحديث"], "تحديث التطبيق يصلك داخل التطبيق نفسه: عند صدور نسخة أحدث يظهر تنبيه التحديث فينزّلها ويثبّتها فوق نسختك دون فقدان مكتبتك أو ملفاتك."],
    [["فحص", "play protect", "امان التطبيق", "فيروس"], "لفحص التطبيق افتح بطاقة الأمان أول تشغيل أو من الإعدادات، وسيستدعي زر الفحص أداة Google Play Protect الرسمية في نظام هاتفك لتفحص بنفسك وتطمئن."],
    [["بصمه", "قفل التطبيق"], "قفل البصمة يطلب بصمتك أو رمز هاتفك عند فتح التطبيق، فيحمي مكتبتك إن أمسك أحد هاتفك. يُفعَّل من الإعدادات ← الأمان."],
    [["بودكاست"], "البودكاست داخل التطبيق: اشترك في برنامج لتصلك حلقاته الجديدة، وتقدم استماعك محفوظ ومزامن لملفك، ويمكن تنزيل الحلقات مشفرة للاستماع دون اتصال. قل لي اسم برنامج وسأبحث عنه وأنقلك إليه مباشرة."],
    [["علامه مرجعيه", "ملاحظات", "تظليل"], "داخل القارئ تستطيع وضع علامات وملاحظات وتظليل، وتُحفظ لملفك الشخصي وتتزامن بين أجهزتك، فلا يراها ملف آخر."],
    [["بحث داخل الكتاب", "ابحث في الكتاب"], "البحث داخل الكتاب من أدوات القارئ يجد الكلمة في النص وينقلك لموضعها، وبحث التطبيق الشامل عندي يبحث في الكتب والمؤلفين والبودكاست والحلقات معاً."],
    [["اشتراك", "باقه"], "الاشتراك يتم من متجر الدار بحساب موثّق، والتطبيق للقراءة فقط بلا شراء داخله. باقتك تحدد مدة القراءة وحد الأجهزة، وتجديدها يتراكم فوق ما تبقى من مدتك فلا تخسر أياماً."],
    [["حذف حسابي", "حذف الحساب"], "حذف الحساب من الإعدادات يمسح بيانات حسابك وملفاتك الشخصية وتقدمك نهائياً. إن أردت فقط إخفاء ملف إضافي احذفه وحده من الملفات الشخصية دون مساس بالحساب."]
  ];
  function explain(text) {
    var q = norm(text);
    function has() { for (var i = 0; i < arguments.length; i++) if (q.indexOf(norm(arguments[i])) > -1) return true; return false; }
    var c = ctx(), n = name();
    if (has("من انا", "اسمي ايه", "ما اسمي", "وش اسمي", "تعرفني", "تعرف اسمي")) {
      return n
        ? "أعرفك" + (c.profileCount > 1 ? " في هذا الملف باسم «" + n + "»" : " باسم «" + n + "»") + "، وأتابع ذوقك وسلوك قراءتك داخل ملفك هذا فقط لأرشّح لك ما يناسبك. لا أطّلع على معلومات حساسة ولا أشارك بياناتك مع ملف آخر."
        : "أنت في ملفك الرئيسي، وسأناديك باسمك المسجل. إن أنشأت ملفاً إضافياً باسم آخر سأناديك به عند التبديل إليه وأحفظ ذاكرة مستقلة له.";
    }
    if (has("كم ملف", "ملفاتي الشخصيه", "عندي كم")) {
      var names = (c.profileNames || []).filter(Boolean);
      return "عندك " + (c.profileCount || 1) + " ملف شخصي" + (names.length ? ": " + names.join("، ") : "") + ". أنت الآن في «" + (n || "الرئيسي") + "» ومساحتك هنا محمية ومستقلة؛ مكتبتك وتقدمك وذاكرتي معك لا تظهر في أي ملف آخر.";
    }
    if (has("بياناتي امنه", "معلوماتي", "خصوصيتي", "امان بياناتي", "هل بياناتي")) {
      return "بياناتك آمنة يا " + (n || "صديقي") + ": حسابك موثّق، وكل ملف شخصي معزول بمكتبته وتقدمه وذاكرته، والكتب المنزلة مشفرة على جهازك، والقارئ يمنع تصوير الشاشة ونسخ النص. أنا لا أرى كلمة مرورك ولا بيانات دفعك ولا أي معلومة حساسة، وأعمل فقط بما يخص القراءة داخل ملفك الحالي.";
    }
    if (has("اشرح", "ما هي", "ما هو", "كيف تعمل", "كيف يعمل", "يعني ايه", "وش يعني", "تقنيه", "خاصيه", "ميزه")) {
      for (var i = 0; i < TECH.length; i++) {
        for (var j = 0; j < TECH[i][0].length; j++) {
          if (q.indexOf(norm(TECH[i][0][j])) > -1) return TECH[i][1];
        }
      }
      return "اسألني عن أي تقنية في التطبيق وسأشرحها لك ببساطة: الملفات الشخصية، PIN، وضع الأطفال، القراءة دون اتصال، حماية الكتب، حد الأجهزة، المزامنة، الإشعارات، التحديث، فحص Play Protect، البصمة، البودكاست، العلامات، أو الاشتراك.";
    }
    for (var k = 0; k < TECH.length; k++) {
      for (var m = 0; m < TECH[k][0].length; m++) {
        if (q.indexOf(norm(TECH[k][0][m])) > -1 && has("كيف", "اشرح", "يعني", "ما ", "وش", "ايه")) return TECH[k][1];
      }
    }
    return null;
  }
  function contextForAi() {
    var c = ctx();
    var parts = ["الملف الشخصي الحالي: " + (name() || "الرئيسي")];
    if (c.profileCount > 1) parts.push("عدد ملفات الحساب: " + c.profileCount + " (المساعد ينادي المستخدم باسم ملفه الحالي فقط)");
    if (c.isKids) parts.push("وضع الأطفال مفعّل: محتوى أطفال فقط");
    if (c.favoritesCount) parts.push("كتب مفضلة: " + c.favoritesCount);
    if (c.readingCount) parts.push("كتب بدأ قراءتها: " + c.readingCount);
    if (c.recentSearches && c.recentSearches.length) parts.push("بحثه الأخير: " + c.recentSearches.slice(0, 5).join("، "));
    if (c.stats && c.stats.readingMinutes) parts.push("دقائق قراءته: " + c.stats.readingMinutes + "، سلسلة أيامه: " + (c.stats.streakDays || 0));
    parts.push("لا معلومات حساسة متاحة للمساعد؛ طمئن المستخدم على أمان بياناته عند الحاجة واشرح أي تقنية داخل التطبيق ببساطة.");
    return parts.join("؛ ");
  }
  function memoryKey() { return "saad_assistant_memory_v1_" + (ctx().profileId || "main"); }
  function loadMemory() {
    try {
      var rows = JSON.parse(localStorage.getItem(memoryKey()) || "[]");
      return Array.isArray(rows) ? rows.filter(function (r) { return r && r.text; }).slice(-40) : [];
    } catch (e) { return []; }
  }
  function saveMemory(messages) {
    try {
      var rows = (messages || []).slice(-40).map(function (m) { return { role: m.role, text: String(m.text || "").slice(0, 600), at: m.at || null }; });
      localStorage.setItem(memoryKey(), JSON.stringify(rows));
    } catch (e) {}
  }
  function tasteScore(book, booksById) {
    var c = ctx(), score = 0;
    var favCats = {}, favAuthors = {};
    (c.favoriteIds || []).forEach(function (id) {
      var b = booksById && booksById[id];
      if (b) { if (b.category) favCats[norm(b.category)] = 1; if (b.authorName) favAuthors[norm(b.authorName)] = 1; }
    });
    if (book.category && favCats[norm(book.category)]) score += 8;
    if (book.authorName && favAuthors[norm(book.authorName)]) score += 10;
    (c.recentSearches || []).slice(0, 5).forEach(function (s) {
      var hay = norm([book.title, book.authorName, book.category, book.branch].join(" "));
      norm(s).split(" ").forEach(function (w) { if (w.length > 2 && hay.indexOf(w) > -1) score += 3; });
    });
    if (c.isKids && !(book.isKids === true || book.isKidsFriendly === true || norm(book.category).indexOf("اطفال") > -1 || norm(book.branch).indexOf("اطفال") > -1)) score -= 100;
    return score;
  }
  function continueReading(books) {
    var c = ctx(), prog = c.readingProgress || {};
    var best = null;
    (books || []).forEach(function (book) {
      var raw = prog[book.id];
      if (raw == null) return;
      var pct = typeof raw === "number" ? raw : Number(raw.percent != null ? raw.percent : raw.progress);
      if (!isFinite(pct)) pct = 0;
      if (pct > 1) pct = pct / 100;
      if (pct <= 0 || pct >= 0.98) return;
      var at = (raw && raw.updatedAt) || 0;
      if (!best || at > best.at || (at === best.at && pct > best.pct)) best = { book: book, pct: pct, at: at };
    });
    return best ? { book: best.book, percent: Math.round(best.pct * 100) } : null;
  }
  window.SaadProfileBrain = {
    continueReading: continueReading,
    ctx: ctx, name: name, greeting: greeting, explain: explain,
    contextForAi: contextForAi, loadMemory: loadMemory, saveMemory: saveMemory,
    tasteScore: tasteScore
  };
})();
