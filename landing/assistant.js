/* مساعد صفقات كتابية + عبارات متداولة — محرك معرفة محلي فوق الكتالوج العام،
   وقابل للترقية لنموذج حقيقي عبر جسر الدار (POST /ai/chat) عند وضع مفتاح في الخادم.
   لا يصل لأي بيانات حساسة: مصدره الكتالوج العام فقط. */
(function () {
  "use strict";
  if (window.__safaqatAssistant) return; window.__safaqatAssistant = true;
  const CFG = window.SAFAQAT_ASSISTANT || {};
  const MODE = CFG.mode || (location.hostname.startsWith("app.") ? "landing" : "store");
  const API = "https://api.safaqatkitabiya.com";
  const STORE = "https://safaqatkitabiya.com";
  const QUOTES = [
    ["على قدر أهل العزم تأتي العزائم","المتنبي"],["خير جليس في الزمان كتاب","المتنبي"],
    ["أعز مكان في الدنى سرج سابح وخير جليس في الزمان كتاب","المتنبي"],
    ["العلم في الصغر كالنقش على الحجر","مثل عربي"],["من جدّ وجد ومن زرع حصد","مثل عربي"],
    ["أنا أعرف أنني لا أعرف شيئاً","سقراط"],["اعرف نفسك","سقراط"],
    ["نحن ما نكرر فعله، فالتميز إذن ليس فعلاً بل عادة","أرسطو"],
    ["الإنسان حيوان اجتماعي","أرسطو"],["من لا يقرأ التاريخ يبقى طفلاً","شيشرون"],
    ["القراءة للعقل كالرياضة للجسد","جوزيف أديسون"],["كتاب بلا قارئ كجسد بلا روح","مثل"],
    ["إذا أردت أن تعرف أمة فانظر إلى كتبها","مثل"],["الوقت كالسيف إن لم تقطعه قطعك","مثل عربي"],
    ["لا تؤجل عمل اليوم إلى الغد","مثل عربي"],["الصبر مفتاح الفرج","مثل عربي"],
    ["إنما الأمم الأخلاق ما بقيت","أحمد شوقي"],["العلم يبني بيوتاً لا عماد لها","أحمد شوقي"],
    ["قفا نبك من ذكرى حبيب ومنزل","امرؤ القيس"],["ألا ليت الشباب يعود يوماً","أبو العتاهية"],
    ["دع الأيام تفعل ما تشاء وطب نفساً إذا حكم القضاء","الشافعي"],
    ["العلم صيد والكتابة قيده","الشافعي"],["من طلب العلا سهر الليالي","مثل عربي"],
    ["الحكمة ضالة المؤمن","حديث شريف"],["خير الكلام ما قل ودل","مثل عربي"],
    ["الكتاب صديق لا يخون","مثل"],["اقرأ كتاباً تعش حياة أخرى","مثل"],
    ["الجهل ظلام والعلم نور","مثل"],["من حفر حفرة لأخيه وقع فيها","مثل عربي"],
    ["الصديق وقت الضيق","مثل عربي"],["لا تحسبن العلم ينفع وحده","حافظ إبراهيم"],
    ["الأم مدرسة إذا أعددتها أعددت شعباً طيب الأعراق","حافظ إبراهيم"],
    ["وإنما أولادنا بيننا أكبادنا تمشي على الأرض","حطان بن المعلى"],
    ["سئمت تكاليف الحياة ومن يعش ثمانين حولاً لا أبا لك يسأم","زهير بن أبي سلمى"],
    ["ومن يك ذا فضل فيبخل بفضله على قومه يستغن عنه ويذمم","زهير بن أبي سلمى"],
    ["على هذه الأرض ما يستحق الحياة","محمود درويش"],["أحن إلى خبز أمي وقهوة أمي","محمود درويش"],
    ["إن الله لا يغير ما بقوم حتى يغيروا ما بأنفسهم","قرآن كريم"],
    ["وقل رب زدني علماً","قرآن كريم"],["اقرأ باسم ربك الذي خلق","قرآن كريم"]
  ].map(([text, author]) => ({ text, author, kind: "مقولة" }));
  let pool = QUOTES.slice(), qi = 0;
  // تجديد يومي بلا تكرار كثيف: خلط حتمي ببذرة اليوم، ومرور على الكل قبل أي إعادة
  function dailyShuffle(arr){ const seed=[...new Date().toISOString().slice(0,10)].reduce((a,c)=>a*31+c.charCodeAt(0),7);
    const a=arr.slice(); let x=seed; const rnd=()=> (x=(x*1103515245+12345)%2147483648)/2147483648;
    for(let i=a.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a; }
  pool = dailyShuffle(pool); qi = Math.floor(Date.now()/120000) % pool.length;
  const norm = s => String(s || "").toLowerCase().replace(/[إأآ]/g,"ا").replace(/ة/g,"ه").replace(/ى/g,"ي").replace(/[ً-ٰٟ]/g,"").replace(/[^؀-ۿa-z0-9 ]/g," ").replace(/\s+/g," ").trim();
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

  const css = document.createElement("style");
  css.textContent = `
  .sq-bubble{position:fixed;bottom:88px;inset-inline-start:16px;z-index:99990;width:58px;height:58px;border-radius:50%;border:0;cursor:pointer;background:linear-gradient(145deg,#c8102e,#7a0a1e);color:#fff;font-size:26px;box-shadow:0 10px 28px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center}
  .sq-bubble small{position:absolute;bottom:-6px;background:#111;color:#fff;font-size:10px;padding:2px 8px;border-radius:99px}
  .sq-page{position:fixed;inset:0;z-index:99991;background:rgba(10,8,10,.96);color:#fff;display:none;flex-direction:column;font-family:inherit}
  .sq-page.open{display:flex}.sq-head{padding:16px;display:flex;gap:10px;align-items:center;border-bottom:1px solid #ffffff22}
  .sq-head b{font-size:19px}.sq-head span{opacity:.75;font-size:12px;display:block}
  .sq-x{margin-inline-start:auto;background:#ffffff18;color:#fff;border:0;border-radius:50%;width:40px;height:40px;font-size:18px;cursor:pointer}
  .sq-msgs{flex:1;overflow:auto;padding:16px;display:flex;flex-direction:column;gap:10px;max-width:820px;width:100%;margin:auto;box-sizing:border-box}
  .sq-m{max-width:88%;padding:12px 15px;border-radius:20px;line-height:1.8;white-space:pre-wrap}
  .sq-me{align-self:flex-start;background:#c8102e}.sq-bot{align-self:flex-end;background:#ffffff16;border:1px solid #ffffff22}
  .sq-m a{color:#ffb3c0}.sq-chips{display:flex;gap:8px;flex-wrap:wrap;padding:0 16px 8px;max-width:820px;margin:auto;width:100%;box-sizing:border-box}
  .sq-chip{background:#ffffff14;color:#fff;border:1px solid #ffffff2a;border-radius:99px;padding:8px 13px;cursor:pointer}
  .sq-form{display:flex;gap:8px;padding:14px;max-width:820px;margin:auto;width:100%;box-sizing:border-box}
  .sq-form input{flex:1;border-radius:99px;border:1px solid #ffffff33;background:#ffffff12;color:#fff;padding:14px 18px;font-size:16px}
  .sq-form button{background:#c8102e;color:#fff;border:0;border-radius:99px;padding:0 22px;cursor:pointer;font-size:16px}
  .sq-quote{margin:14px auto;max-width:860px;width:calc(100% - 28px);box-sizing:border-box;background:linear-gradient(135deg,rgba(200,16,46,.14),rgba(255,255,255,.06));border:1px solid rgba(200,16,46,.35);border-radius:24px;padding:18px 22px;text-align:center;transition:opacity .6s}
  .sq-quote p{font-size:clamp(18px,3.4vw,26px);line-height:1.9;margin:0;font-weight:700}
  .sq-quote footer{opacity:.75;margin-top:8px;font-size:13px}
  .sq-quote .sq-kind{background:#c8102e;color:#fff;border-radius:99px;padding:2px 10px;font-size:11px}`;
  document.head.appendChild(css);

  /* ---------- العبارات المتداولة كل دقيقتين ---------- */
  let quoteEl = null;
  function showQuote() {
    if (!quoteEl) return;
    const q = pool[qi % pool.length];
    quoteEl.style.opacity = 0;
    setTimeout(() => {
      quoteEl.innerHTML = `<span class="sq-kind">${esc(q.kind || "مقولة")}</span><p>«${esc(q.text)}»</p><footer>— ${esc(q.author)}${q.verified ? " ✓ كاتب موثّق في الدار" : ""}</footer>`;
      quoteEl.style.opacity = 1;
    }, 350);
  }
  function mountQuote() {
    const page = new URLSearchParams(location.search).get("p") || "home";
    const wanted = MODE === "app" || MODE === "landing" || page === "home" || page === "catalog";
    if (!wanted) { quoteEl?.remove(); quoteEl = null; return; }
    if (quoteEl && document.body.contains(quoteEl)) return;
    quoteEl = document.createElement("section");
    quoteEl.className = "sq-quote"; quoteEl.setAttribute("aria-live", "polite");
    const host = document.querySelector("#store-view, main, #app, .app-shell, body");
    if (host === document.body) document.body.prepend(quoteEl);
    else host.prepend(quoteEl);
    showQuote();
  }
  fetch(API + "/catalog/quotes.json").then(r => r.ok ? r.json() : null).then(d => {
    const extra = (d?.quotes || []).filter(q => q.text && q.author);
    if (extra.length) pool = dailyShuffle(extra.concat(QUOTES));
  }).catch(() => {});
  setInterval(() => { qi++; showQuote(); }, 120000);
  new MutationObserver(() => mountQuote()).observe(document.documentElement, { childList: true, subtree: true });

  /* ---------- المساعد ---------- */
  let catalog = null;
  async function loadCatalog() {
    if (catalog) return catalog;
    try { const r = await fetch(API + "/catalog/books.json"); const d = await r.json(); catalog = d.books || []; }
    catch { catalog = []; }
    return catalog;
  }
  const PAGES = [
    [/الرئيسي|الرئيسية|البيت/, "home", "الصفحة الرئيسية"], [/المكتب|الكتالوج|كل الكتب|الكتب/, "catalog", "المكتبة"],
    [/المؤلفين|الكتّاب|الكتاب(?! )/, "authors", "صفحة المؤلفين"], [/الاشتراك|vip|الباقات/, "subscriptions", "صفحة الاشتراكات"],
    [/حساب|السلة|طلباتي/, "account", "حسابك"], [/العروض/, "offers", "العروض"], [/الفعاليات|المناسبات/, "events", "الفعاليات"],
    [/التعاقدات|العقود/, "contracts", "التعاقدات"], [/التوزيع/, "distribution", "التوزيع"]
  ];
  function go(url, label) {
    if (MODE === "store") location.href = url.startsWith("http") ? url : STORE + "/" + url;
    else location.href = url.startsWith("http") ? url : STORE + "/" + url;
    return `تمام، أوديك الآن إلى ${label}…`;
  }
  function score(book, words) {
    const hay = norm([book.title, book.authorName, book.category, book.branch, (book.tags || []).join(" "), book.description].join(" "));
    let s = 0;
    for (const w of words) { if (w.length < 2) continue; if (norm(book.title).includes(w)) s += 6; else if (norm(book.authorName).includes(w)) s += 5; else if (norm(book.branch).includes(w) || norm(book.category).includes(w)) s += 4; else if (hay.includes(w)) s += 1; }
    return s;
  }
  function ranked0(books,q){ const w=q.split(" ").filter(x=>x.length>2); const r=books.map(b=>[score(b,w),b]).sort((a,b)=>b[0]-a[0]); return r[0]?.[0]>0?r[0][1]:null; }
  const bookLine = b => `• «${b.title}» — ${b.authorName}${b.authorVerified ? " ✓" : ""} (${b.category}${b.branch ? " / " + b.branch : ""})${b.paperPrice ? " — " + b.paperPrice + " ج.م ورقي" : b.isFree ? " — مجاني" : ""}\n  ${b.url}`;
  async function answer(qRaw) {
    const q = norm(qRaw), books = await loadCatalog();
    const cats = [...new Set(books.map(b => b.category).filter(Boolean))];
    const nav = /وديني|ودني|خذني|افتح|روح|انتقل|دلني/.test(q);
    if (pendingAction && /^(نعم|ايوه|أيوه|تمام|اكد|أكد|موافق)/.test(q)) { const a = pendingAction; pendingAction = null; return a(); }
    if (pendingAction && /^(لا|الغ|إلغ)/.test(q)) { pendingAction = null; return "ألغيت الإجراء، لم يتغير شيء."; }
    if (/^اوافق|^أوافق|موافق على التنفيذ/.test(q)) {
      localStorage.setItem("sq_consent", new Date().toISOString());
      (async () => { try { const f = await fb(); const u = f?.auth?.currentUser;
        if (u) await f.addDoc(f.collection(f.db, "users", u.uid, "assistant_consents"), { granted: true, scope: "تنفيذ داخل الموقع بطلب المستخدم وموافقة كل إجراء", at: f.serverTimestamp() });
        await f?.addDoc(f.collection(f.db, "assistant_audit"), { type: "consent", uid: u?.uid || "guest", at: f.serverTimestamp() }).catch(()=>{});
      } catch {} })();
      return "سُجّل إذنك ✓ من الآن أنفّذ بطلبك، وكل إجراء يحتاج موافقتك قبل تنفيذه.";
    }
    if (/طلباتي|فواتيري|فاتورتي|طلبات|فواتير/.test(q)) return myData("orders");
    if (/اشتراكي|اشتراك vip|باقتي/.test(q)) return myData("sub");
    if (/اضف|ضيف|حط/.test(q) && /سلة|السلة/.test(q)) {
      const b = books.find(x => q.includes(norm(x.title))) || ranked0(books, q);
      if (!b) return "قل اسم الكتاب بالضبط وأضيفه لسلتك.";
      if (!localStorage.getItem("sq_consent")) return "قبل أول تنفيذ قل «أوافق» على إذن التنفيذ المسجل، ثم أعيد طلبك.";
      pendingAction = () => addToCart(b);
      return `أضيف «${b.title}» (${b.paperPrice || 0} ج.م ورقي) إلى سلتك؟ قل «نعم» للتأكيد أو «لا» للإلغاء.`;
    }
    // ذوق المستخدم محلياً فقط لتغذية التوصية
    try { const taste = JSON.parse(localStorage.getItem("sq_taste") || "{}");
      for (const c of cats) if (q.includes(norm(c))) taste[c] = (taste[c]||0)+1;
      localStorage.setItem("sq_taste", JSON.stringify(taste)); } catch {}
    // توجيه لصفحة
    if (nav) for (const [re, p, label] of PAGES) if (re.test(q)) return go(p === "home" ? "" : "?p=" + p, label);
    if (/التطبيق|صاد|تحميل/.test(q) && nav) return go("https://app.safaqatkitabiya.com/", "صفحة تطبيق صاد");
    // كتاب/مؤلف بالاسم
    const words = q.replace(/وديني|ودني|خذني|افتح|روح|انتقل|دلني|كتاب|للكتاب|صفحة|عن|ما|هو|هي|اريد|ابغى|عايز/g, " ").split(" ").filter(w => w.length > 1);
    const ranked = books.map(b => [score(b, words), b]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]);
    const exactTitle = books.find(b => q.includes(norm(b.title)) && norm(b.title).length > 2);
    if (exactTitle && nav) return go(exactTitle.url, `كتاب «${exactTitle.title}»`);
    if (/اشتراك|vip|باقة|الباقات|اقرا|القراءة/.test(q) && !ranked.length)
      return "اشتراك VIP يفتح لك مكتبة صاد الإلكترونية في التطبيق: تختار الباقة من صفحة الاشتراكات، تشتري بحساب موثّق البريد، ثم تقرأ في تطبيق صاد (الشراء من الموقع والقراءة في التطبيق).\n" + STORE + "/?p=subscriptions\nتحميل التطبيق: https://app.safaqatkitabiya.com/";
    if (/شراء|اشتري|ورقي|الدفع|كاش|عند الاستلام|سلة/.test(q) && !ranked.length)
      return "شراء النسخة الورقية: افتح الكتاب من المكتبة، أضفه للسلة، وأكمل الطلب بحساب موثّق البريد — الدفع عند الاستلام متاح، وتصلك فاتورة PDF على بريدك.\n" + STORE + "/?p=catalog";
    if (/حساب|تسجيل|دخول|بريد|توثيق/.test(q) && !ranked.length)
      return "الشراء والاشتراك يحتاجان حساباً ببريد موثّق. أنشئ حسابك من صفحة الحساب وفعّل بريدك، وستجد طلباتك واشتراكك هناك.\n" + STORE + "/?p=account";
    if (/مؤلف|كاتب|كتّاب/.test(q) && ranked.length) {
      const a = ranked[0][1];
      const works = books.filter(b => b.authorId === a.authorId);
      if (nav && a.authorUrl) return go(a.authorUrl, `صفحة ${a.authorName}`);
      return `${a.authorName}${a.authorVerified ? " (موثّق ✓)" : ""} له ${works.length} عمل منشور عندنا:\n` + works.slice(0, 6).map(bookLine).join("\n") + (a.authorUrl ? "\nصفحته: " + a.authorUrl : "");
    }
    if (/فئات|اقسام|تصنيف/.test(q))
      return `مكتبتنا ${books.length} كتاباً في ${cats.length} فئات:\n` + cats.map(c => `• ${c}: ${books.filter(b => b.category === c).length} كتاباً`).join("\n") + "\nقل لي «وديني للمكتبة» أو اسم فئة وأرشح لك منها.";
    if (/مجاني|مجانا/.test(q)) { const f = books.filter(b => b.isFree).slice(0, 6); return f.length ? "كتب مجانية عندنا:\n" + f.map(bookLine).join("\n") : "لا كتب مجانية ظاهرة الآن، جرّب اشتراك VIP."; }
    const MOODS=[[/حزين|زعلان|مكتئب|ضايق/,"الشعر والخواطر","خواطر تلامس القلب"],[/خايف|رعب|مرعب/,"الروايات","رعب"],[/حب|رومانس|عشق/,"الروايات","رومانسية"],[/غموض|تشويق|جريمة|بوليسي/,"الروايات","غموض وتشويق"],[/خيال|فانتازيا|سحر|عوالم/,"الروايات","فانتازيا"],[/اطفال|طفل|ابني|بنتي/,"أدب الأطفال",""],[/طور|نجاح|تحفيز|عادة/,"تطوير الذات والتنمية",""],[/شعر|قصيدة|ديوان/,"الشعر والخواطر","شعر"],[/تاريخ|حضارة/,"الفكر والثقافة",""],[/دين|روحاني|ايمان/,"الدين والروحانيات",""]];
    for (const [re,cat,br] of MOODS) if (re.test(q)) {
      let list = books.filter(b=>b.category===cat && (!br || norm(b.branch).includes(norm(br)) || norm(br).includes(norm(b.branch))));
      if (!list.length) list = books.filter(b=>b.category===cat);
      list = dailyShuffle(list).slice(0,5);
      if (list.length) return `من ${cat}${br?" / "+br:""} أرشح لك اليوم:\n`+list.map(bookLine).join("\n")+"\nقل «وديني» واسم أي كتاب وأنقلك إليه.";
    }
    if (/رشح|اقترح|انصح|مشابه|زي|مثل/.test(q) || ranked.length) {
      const top = ranked.slice(0, 5).map(([, b]) => b);
      if (top.length) return (nav && top[0] ? "" : "هذه أقرب ما وجدته لطلبك:\n") + top.map(bookLine).join("\n") + "\nقل «وديني» واسم أي كتاب وأنقلك إليه مباشرة.";
    }
    if (/سلام|مرحبا|هلا|اهلا/.test(q))
      return `أهلاً بك في دار صفقات كتابية. عندنا ${books.length} كتاباً في ${cats.length} فئات. اسألني عن كتاب أو كاتب أو فئة، أو قل «وديني» لأي صفحة وأنقلك.`;
    if (/من انت|وش انت|ايش انت/.test(q))
      return "أنا مساعد دار صفقات كتابية: أعرف كتالوج الدار وفئاتها وكتّابها والاشتراك والشراء، وأوجّهك فعلياً لأي كتاب أو صفحة. لا أصل لأي بيانات حساسة.";
    return `لم أجد مطابقة دقيقة. جرّب اسم كتاب أو كاتب أو فئة من: ${cats.join("، ")}. أو قل «وديني للمكتبة/الاشتراكات/المؤلفين».`;
  }

  /* ---------- حساب المستخدم: بياناته هو فقط، وإجراءات بتأكيد ---------- */
  let pendingAction = null;
  async function fb() {
    const client = await import(STORE + "/js/core/firebase-client.js").catch(() => null);
    if (!client) return null;
    const fs = await import("https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js");
    return { ...client, ...fs };
  }
  async function myData(kind) {
    const f = await fb(); const user = f?.auth?.currentUser;
    if (!user) return "سجّل دخولك أولاً من صفحة الحساب، وبعدها أعرض لك بياناتك أنت فقط.\n" + STORE + "/?p=account";
    try {
      if (kind === "orders") {
        const snap = await f.getDocs(f.query(f.collection(f.db, "orders"), f.where("userId", "==", user.uid)));
        const orders = snap.docs.map(d => ({ id: d.id, ...d.data() }))
          .sort((a,b) => (b.createdAt?.seconds||0) - (a.createdAt?.seconds||0));
        if (!orders.length) return "لا طلبات في حسابك بعد. قل «وديني للمكتبة» ونبدأ.";
        return `طلباتك وفواتيرك (${orders.length}):\n` + orders.slice(0,8).map(o =>
          `• فاتورة ${o.orderNumber || o.id.slice(0,12)} — ${o.status || "جديد"} — ${o.total ?? ""} — ${(o.items||[]).map(i=>i.title).join("، ")}${o.createdAt?.seconds ? " — " + new Date(o.createdAt.seconds*1000).toLocaleDateString("ar-EG") : ""}`).join("\n")
          + "\nالتفاصيل الكاملة والفاتورة PDF في حسابك: " + STORE + "/?p=account";
      }
      if (kind === "sub") {
        const snap = await f.getDoc(f.doc(f.db, "subscriptions", (user.email||"").toLowerCase()));
        if (!snap.exists()) return "لا اشتراك VIP نشط في حسابك. الباقات هنا:\n" + STORE + "/?p=subscriptions";
        const d = snap.data();
        return `اشتراكك: ${d.planName || d.packageName || "VIP"} — الحالة ${d.status || "نشط"}${d.expiresAt?.seconds ? " — ينتهي " + new Date(d.expiresAt.seconds*1000).toLocaleDateString("ar-EG") : ""}.`;
      }
    } catch (e) { return "تعذر قراءة بيانات حسابك الآن (" + (e.code || "خطأ") + "). جرّب من صفحة الحساب."; }
  }
  async function addToCart(book) {
    const f = await fb(); const user = f?.auth?.currentUser;
    const item = { type: "book", id: book.id, title: book.title, qty: 1, unitPrice: book.paperPrice || 0, image: book.cover || "" };
    if (user && f) await f.setDoc(f.doc(f.db, "users", user.uid, "cart", "book_" + book.id), item);
    else { const cart = JSON.parse(localStorage.getItem("safaqat_guest_cart_v2") || "[]"); cart.push({ cartKey: "book_" + book.id, ...item }); localStorage.setItem("safaqat_guest_cart_v2", JSON.stringify(cart)); }
    try { if (user && f) await f.addDoc(f.collection(f.db, "users", user.uid, "assistant_actions"), { action: "add_to_cart", bookId: book.id, title: book.title, consent: true, at: f.serverTimestamp() }); } catch {}
    return `أضفت «${book.title}» إلى سلتك ✓ أكمل من حسابك، والدفع لا يتم إلا بتأكيدك هناك.\n` + STORE + "/?p=account";
  }
  async function askModel(q) { // نموذج حقيقي إن فعّله الجسر بمفتاح خادمي
    try {
      const r = await fetch(API + "/ai/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message: q }) });
      if (!r.ok) return null;
      const d = await r.json();
      return d.reply || null;
    } catch { return null; }
  }


  /* ---------- الشخصية: مي افتراضياً، راوي بديل، تخصيص كامل ---------- */
  const AVATARS = {
    mai: `<svg viewBox="0 0 100 100" width="44" height="44"><circle cx="50" cy="50" r="48" fill="#f7e8e4"/><path d="M22 78 Q18 30 50 24 Q82 30 78 78 L68 78 Q72 44 50 40 Q28 44 32 78Z" fill="#4a2c2a"/><circle cx="50" cy="56" r="19" fill="#f2c9a4"/><circle cx="42" cy="55" r="7" fill="none" stroke="#7a0a1e" stroke-width="2.4"/><circle cx="58" cy="55" r="7" fill="none" stroke="#7a0a1e" stroke-width="2.4"/><path d="M49 55h2M35 53l-6-2M65 53l6-2" stroke="#7a0a1e" stroke-width="2.4"/><circle cx="42" cy="55" r="1.8" fill="#222"/><circle cx="58" cy="55" r="1.8" fill="#222"/><path d="M45 66 Q50 69 55 66" stroke="#b3543f" fill="none" stroke-width="2"/><path d="M28 92 Q50 82 72 92 L72 100 L28 100Z" fill="#c8102e"/><path d="M38 88 Q50 84 62 88 L62 97 Q50 93 38 97Z" fill="#fff"/></svg>`,
    rawi: `<svg viewBox="0 0 100 100" width="44" height="44"><circle cx="50" cy="50" r="48" fill="#e8eef7"/><path d="M30 44 Q32 24 52 24 Q72 26 70 44 Q60 34 50 35 Q38 34 30 44Z" fill="#222"/><circle cx="50" cy="56" r="19" fill="#e8b98d"/><circle cx="42" cy="55" r="7" fill="none" stroke="#123" stroke-width="2.4"/><circle cx="58" cy="55" r="7" fill="none" stroke="#123" stroke-width="2.4"/><path d="M49 55h2" stroke="#123" stroke-width="2.4"/><circle cx="42" cy="55" r="1.8" fill="#222"/><circle cx="58" cy="55" r="1.8" fill="#222"/><path d="M45 66 Q50 69 55 66" stroke="#8a4b2f" fill="none" stroke-width="2"/><path d="M28 92 Q50 82 72 92 L72 100 L28 100Z" fill="#17365d"/><path d="M38 88 Q50 84 62 88 L62 97 Q50 93 38 97Z" fill="#fff"/></svg>`
  };
  let persona = { name: "مي", avatar: "mai" };
  try { persona = { ...persona, ...JSON.parse(localStorage.getItem("sq_persona") || "{}") }; } catch {}
  function applyPersona() {
    bubble.innerHTML = AVATARS[persona.avatar] + `<small>${esc(persona.name)}</small>`;
    const t = page.querySelector(".sq-head b"); if (t) t.textContent = persona.name + " — مساعدتك الشخصية في صفقات كتابية";
    const av = page.querySelector(".sq-avatar"); if (av) av.innerHTML = AVATARS[persona.avatar];
  }
  const bubble = document.createElement("button");
  bubble.className = "sq-bubble"; bubble.innerHTML = "";
  bubble.setAttribute("aria-label", "مساعد صفقات كتابية");
  const page = document.createElement("div");
  page.className = "sq-page"; page.dir = "rtl";
  page.innerHTML = `<div class="sq-head"><span class="sq-avatar"></span><div><b>مي — مساعدتك الشخصية في صفقات كتابية</b><span>يعرف المكتبة والكتّاب والاشتراك، ويوجّهك فعلياً</span></div><button class="sq-chip" id="sq-settings">⚙ تخصيص</button><button class="sq-x" aria-label="إغلاق">✕</button></div>
    <div class="sq-msgs"></div>
    <div class="sq-chips">${["وديني للمكتبة","رشح لي رواية فانتازيا","كيف أشترك VIP؟","وش الفئات عندكم؟","كتب مجانية"].map(c => `<button class="sq-chip">${c}</button>`).join("")}</div>
    <form class="sq-form"><input placeholder="اسأل أو قل: وديني لكتاب…" autocomplete="off"><button>إرسال</button></form>`;
  document.body.append(bubble, page);
  const msgs = page.querySelector(".sq-msgs"), input = page.querySelector("input");
  function add(text, me) {
    const d = document.createElement("div"); d.className = "sq-m " + (me ? "sq-me" : "sq-bot");
    d.innerHTML = esc(text).replace(/(https?:\/\/[^\s]+)/g, '<a href="$1">$1</a>');
    msgs.appendChild(d); msgs.scrollTop = msgs.scrollHeight;
  }
  let greeted = false;
  applyPersona();
  page.querySelector("#sq-settings").onclick = () => {
    const choice = prompt("اختر مساعدك: اكتب «مي» أو «راوي» أو اسماً مخصصاً", persona.name);
    if (!choice) return;
    persona.name = choice.trim().slice(0,24);
    persona.avatar = /راوي/.test(persona.name) ? "rawi" : "mai";
    localStorage.setItem("sq_persona", JSON.stringify(persona)); applyPersona();
    add(`تمام، صرت ${persona.name} مساعدتك الشخصية هنا.`);
  };
  bubble.onclick = () => { page.classList.add("open"); if (!greeted) { greeted = true;
    add(`أهلاً، أنا ${persona.name} مساعدتك الشخصية في دار صفقات كتابية ✦ أعرف المكتبة والكتّاب والاشتراك، وأوجّهك وأنفّذ داخل الموقع بطلبك.`);
    if (!localStorage.getItem("sq_consent")) add("قبل أول تنفيذ أحتاج إذنك الصريح: سأنفّذ فقط ما تطلبه، وكل إجراء بموافقتك، وبياناتك لك وحدك ولا أصل لأي بيانات حساسة. قل «أوافق» للمتابعة، وسيُسجَّل إذنك في سجلاتنا وسجل حسابك إن كنت مسجلاً.");
  } input.focus(); };
  page.querySelector(".sq-x").onclick = () => page.classList.remove("open");
  let sentCount=0, nudged=false;
  async function send(q) { sentCount++;
    if (!q.trim()) return; add(q, true); input.value = "";
    const local = await answer(q);
    const navDone = local.startsWith("تمام، أوديك");
    add(local);
    if (!navDone) { const m = await askModel(q); if (m && m !== local) add(m); }
    if (sentCount>=8 && !nudged) { nudged=true; add("أنا هنا للمساعدة السريعة والإرشاد 🌿 جرّب تتصفح المكتبة أو قل «وديني» لأي كتاب، وسأبقى معك متى احتجتني."); }
  }
  page.querySelector(".sq-form").onsubmit = e => { e.preventDefault(); send(input.value); };
  page.querySelectorAll(".sq-chip").forEach(c => c.onclick = () => send(c.textContent));
  mountQuote();
})();
