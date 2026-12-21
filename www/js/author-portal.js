/* ============================================================================
 * منصة «ص» — بوابة المؤلف «أعمالي» (#my-works)
 * إحصائيات الأعمال الحية + نشر وإدارة مقتطفات «نبض الكتّاب» + التفاعل مع القرّاء
 * ========================================================================== */

import {
  db,
  PUBLIC_SITE_URL,
  doc,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  serverTimestamp
} from "./firebase-config.js";
import {
  Store,
  normalizeArabic,
  getBookCoverUrl,
  getAuthorAvatarUrl,
  fetchBookReviewsAndComments,
  loadInitialCoreData,
  getUserDisplayName,
  getUserAvatarUrl,
  isStrictlyVerifiedAuthor,
  verifiedBadgeHtml
} from "./core-sync.js";
import { haptic, ShareBridge } from "./native-bridge.js";

/* ============================================================================
 * 1. الحالة المحلية لبوابة المؤلف
 * ========================================================================== */

const portalState = {
  activeTab: "overview", // overview | snippets | interactions
  selectedAuthorId: "",
  interactionsFilterBook: "all",
  interactionsType: "all", // all | reviews | comments
  interactionsCache: new Map() // authorKey -> { items, fetchedAt }
};

function formatArabicDate(ms) {
  if (!ms) return "";
  try {
    return new Intl.DateTimeFormat((window.SaadI18n&&window.SaadI18n.locale?window.SaadI18n.locale():"ar-EG"), {
      day: "numeric",
      month: "long",
      year: "numeric"
    }).format(new Date(ms));
  } catch (_) {
    return "";
  }
}

function formatNumberArabic(num) {
  const n = Number(num || 0);
  try {
    return new Intl.NumberFormat((window.SaadI18n&&window.SaadI18n.locale?window.SaadI18n.locale():"ar-EG")).format(n);
  } catch (_) {
    return String(n);
  }
}

/* ============================================================================
 * 2. تحديد ملف الكاتب النشط وأعماله ومقتطفاته
 * ========================================================================== */

function resolveActiveAuthorProfile() {
  const isStaffElevated = Boolean(Store.roles.isAdmin || Store.roles.isDeveloper);

  if (isStaffElevated && portalState.selectedAuthorId) {
    const picked = Store.authors.find((a) => a.id === portalState.selectedAuthorId);
    if (picked) return picked;
  }

  if (Store.roles.authorProfile) {
    return Store.roles.authorProfile;
  }

  const email = Store.user?.email?.toLowerCase().trim() || "";
  if (email) {
    const byEmail = Store.authors.find((a) => a.linkedEmail && a.linkedEmail === email);
    if (byEmail) return byEmail;
  }

  if (isStaffElevated && Store.authors.length > 0) {
    return Store.authors[0];
  }

  if (Store.roles.isAuthor && Store.user) {
    return {
      id: `author_${Store.user.uid}`,
      name: getUserDisplayName(),
      linkedEmail: email,
      bio: "",
      avatarUrl: getUserAvatarUrl(),
      followersCount: 0,
      verified: false,
      isVerified: false,
      hasLinkedEmail: false,
      isVirtual: true
    };
  }

  return null;
}

function getBooksForAuthor(author) {
  if (!author) return [];
  const normName = normalizeArabic(author.name);
  const email = String(author.linkedEmail || "").toLowerCase().trim();

  return Store.books
    .filter((b) => {
      if (author.id && b.authorId === author.id) return true;
      if (normName && normalizeArabic(b.authorName) === normName) return true;
      return false;
    })
    .sort((a, b) => Number(b.readsCount || 0) - Number(a.readsCount || 0) || b.createdMs - a.createdMs);
}

function getSnippetsForAuthor(author) {
  if (!author) return [];
  const normName = normalizeArabic(author.name);
  const email = String(author.linkedEmail || "").toLowerCase().trim();

  return (Store.snippets || [])
    .filter((s) => {
      if (author.id && s.authorId === author.id) return true;
      if (email && String(s.authorEmail || "").toLowerCase().trim() === email) return true;
      if (normName && normalizeArabic(s.authorName) === normName) return true;
      return false;
    })
    .sort((a, b) => Number(b.createdMs || 0) - Number(a.createdMs || 0));
}

async function loadAuthorInteractions(author, authorBooks, { force = false } = {}) {
  const cacheKey = `${author.id}__${authorBooks.map((b) => b.id).join(",")}`;
  const cached = portalState.interactionsCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.fetchedAt < 2 * 60 * 1000) {
    return cached.items;
  }

  const allItems = [];
  const chunks = await Promise.all(
    authorBooks.map(async (book) => {
      const data = await fetchBookReviewsAndComments(book.id).catch(() => ({
        reviews: [],
        comments: []
      }));
      return { book, ...data };
    })
  );

  for (const { book, reviews, comments } of chunks) {
    for (const r of reviews) {
      allItems.push({
        id: r.id,
        kind: "review",
        collectionName: "reviews",
        bookId: book.id,
        bookTitle: book.title,
        userName: r.userName || "قارئ",
        rating: Number(r.rating || 0),
        text: String(r.comment || "").trim(),
        likesCount: Number(r.likesCount || 0),
        authorReply: String(r.authorReply || "").trim(),
        authorReplyBy: String(r.authorReplyBy || "").trim(),
        createdMs: Number(r.createdMs || 0)
      });
    }

    for (const c of comments) {
      allItems.push({
        id: c.id,
        kind: "comment",
        collectionName: "comments",
        bookId: book.id,
        bookTitle: book.title,
        userName: c.userName || "قارئ",
        rating: 0,
        text: String(c.text || "").trim(),
        likesCount: Number(c.likesCount || 0),
        authorReply: String(c.authorReply || "").trim(),
        authorReplyBy: String(c.authorReplyBy || "").trim(),
        createdMs: Number(c.createdMs || 0)
      });
    }
  }

  allItems.sort((a, b) => b.createdMs - a.createdMs);
  portalState.interactionsCache.set(cacheKey, { items: allItems, fetchedAt: Date.now() });
  return allItems;
}

/* ============================================================================
 * 3. نوافذ إنشاء/تعديل المقتطفات والرد الرسمي على القرّاء
 * ========================================================================== */

function openSnippetComposerSheet({ author, authorBooks, existingSnippet = null, ctx, onSaved }) {
  const isEdit = Boolean(existingSnippet);
  const currentBookId = existingSnippet?.bookId || "";

  const slot = ctx.openSheet({
    title: isEdit ? "تعديل المقتطف" : "نشر مقتطف في نبض الكتّاب",
    icon: "quote",
    bodyHtml: `
      <form id="form-author-snippet" style="display:flex;flex-direction:column;gap:12px;">
        <div class="field-group">
          <label class="field-label" for="snip-book">العمل المرتبط (اختياري)</label>
          <select id="snip-book" class="field-select">
            <option value="">تحديث عام من الكاتب</option>
            ${authorBooks
              .map(
                (b) =>
                  `<option value="${ctx.escapeHtml(b.id)}" ${currentBookId === b.id ? "selected" : ""}>${ctx.escapeHtml(b.title)}</option>`
              )
              .join("")}
          </select>
        </div>

        <div class="field-group">
          <label class="field-label" for="snip-content">نص المقتطف أو التحديث *</label>
          <textarea
            id="snip-content"
            class="field-textarea"
            style="min-height:132px;"
            maxlength="900"
            placeholder="شارك قرّاءك اقتباساً من عملك، كواليس الكتابة، أو خبراً جديداً..."
            required
          >${ctx.escapeHtml(existingSnippet?.content || existingSnippet?.text || "")}</textarea>
          <small id="snip-counter" style="font-size:0.75rem;color:var(--text-muted);text-align:left;"></small>
        </div>

        <button type="submit" class="btn btn-primary btn-block" id="btn-submit-snippet">
          <i data-lucide="send"></i>
          <span>${isEdit ? "حفظ التعديلات" : "نشر المقتطف الآن"}</span>
        </button>
      </form>
    `
  });

  if (!slot) return;

  const textarea = slot.querySelector("#snip-content");
  const counterEl = slot.querySelector("#snip-counter");
  const updateCounter = () => {
    const len = textarea.value.length;
    counterEl.textContent = `${len} / 900 حرف`;
  };
  textarea?.addEventListener("input", updateCounter);
  updateCounter();

  slot.querySelector("#form-author-snippet")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const content = textarea.value.trim();
    if (content.length < 4) {
      ctx.showToast("يرجى كتابة نص مناسب للمقتطف.", "warning");
      return;
    }

    const bookId = slot.querySelector("#snip-book").value;
    const bookObj = authorBooks.find((b) => b.id === bookId);
    const submitBtn = slot.querySelector("#btn-submit-snippet");
    submitBtn.disabled = true;

    try {
      if (isEdit) {
        // setDoc+merge: ينشئ المستند إن غاب (مقتطفات قديمة بلا مستند) بدل فشل updateDoc
        await setDoc(doc(db, "author_snippets", existingSnippet.id), {
          authorId: existingSnippet.authorId || author.id,
          authorName: existingSnippet.authorName || author.name,
          userId: existingSnippet.userId || Store.user?.uid || "",
          hiddenByAdmin: existingSnippet.hiddenByAdmin === true,
          content,
          text: content,
          bookId: bookObj?.id || "",
          bookTitle: bookObj?.title || "",
          updatedAt: serverTimestamp()
        }, { merge: true });
        const idx = Store.snippets.findIndex((s) => s.id === existingSnippet.id);
        if (idx !== -1) {
          Store.snippets[idx] = {
            ...Store.snippets[idx],
            content,
            text: content,
            bookId: bookObj?.id || "",
            bookTitle: bookObj?.title || ""
          };
        }
        ctx.showToast("تم تحديث المقتطف بنجاح.", "success");
      } else {
        const docPayload = {
          authorId: author.id,
          authorName: author.name,
          userId: Store.user?.uid || "",
          bookId: bookObj?.id || "",
          bookTitle: bookObj?.title || "",
          content,
          text: content,
          hiddenByAdmin: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        };
        const ref = await addDoc(collection(db, "author_snippets"), docPayload);
        Store.snippets.unshift({
          id: ref.id,
          ...docPayload,
          createdMs: Date.now()
        });
        ctx.showToast("تم نشر مقتطفك في نبض الكتّاب بنجاح.", "success");
      }

      haptic("success");
      ctx.closeSheet();
      onSaved?.();
    } catch (err) {
      ctx.showToast(err?.message || "تعذر حفظ المقتطف حالياً.", "danger");
      submitBtn.disabled = false;
    }
  });
}

function openAuthorReplySheet({ item, author, ctx, onSaved }) {
  const hasPrev = Boolean(item.authorReply);
  const slot = ctx.openSheet({
    title: hasPrev ? "تعديل ردّ المؤلف" : "الرد بشارة مؤلف موثّق",
    icon: "message-square-reply",
    bodyHtml: `
      <div style="padding:12px 14px;border-radius:var(--radius-sm);background:var(--bg-paper);border:1px solid var(--border-hairline);display:flex;flex-direction:column;gap:4px;">
        <strong style="font-size:0.84rem;">${ctx.escapeHtml(item.userName)} • ${ctx.escapeHtml(item.bookTitle)}</strong>
        <p class="dir-auto" style="font-size:0.86rem;color:var(--text-secondary);line-height:1.65;">
          ${ctx.escapeHtml(item.text || `قيّم الكتاب بـ ${item.rating} نجوم`)}
        </p>
      </div>

      <form id="form-author-reply" style="display:flex;flex-direction:column;gap:12px;">
        <div class="field-group">
          <label class="field-label" for="input-author-reply">ردّك الرسمي على القارئ</label>
          <textarea
            id="input-author-reply"
            class="field-textarea"
            style="min-height:110px;"
            placeholder="اكتب ردّك هنا ليظهر للقرّاء بشارة المؤلف الموثّق..."
            required
          >${ctx.escapeHtml(item.authorReply || "")}</textarea>
        </div>
        <button type="submit" class="btn btn-primary btn-block" id="btn-submit-author-reply">
          <i data-lucide="send"></i>
          <span>${hasPrev ? "تحديث الرد" : "نشر الرد"}</span>
        </button>
      </form>
    `
  });

  slot?.querySelector("#form-author-reply")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const replyText = slot.querySelector("#input-author-reply").value.trim();
    if (!replyText) return;
    const btn = slot.querySelector("#btn-submit-author-reply");
    btn.disabled = true;

    try {
      await updateDoc(doc(db, item.collectionName, item.id), {
        authorReply: replyText,
        authorReplyBy: author.name,
        authorReplyId: author.id,
        authorReplyAt: serverTimestamp()
      });

      item.authorReply = replyText;
      item.authorReplyBy = author.name;
      haptic("success");
      ctx.closeSheet();
      ctx.showToast("تم نشر ردّك الرسمي بنجاح.", "success");
      onSaved?.();
    } catch (_) {
      // خطة بديلة في حال قيود الصلاحية على وثيقة المراجعة: إضافة تعليق رسمي موثّق على نفس الكتاب
      try {
        await addDoc(collection(db, "comments"), {
          bookId: item.bookId,
          userId: Store.user.uid,
          userName: author.name,
          userAvatar: getAuthorAvatarUrl(author) || getUserAvatarUrl(),
          isVerifiedAuthor: isStrictlyVerifiedAuthor(author),
          verifiedAuthorId: isStrictlyVerifiedAuthor(author) ? author.id : "",
          replyToUser: item.userName,
          text: `@${item.userName}: ${replyText}`,
          likesCount: 0,
          likedBy: [],
          createdAt: serverTimestamp()
        });
        haptic("success");
        ctx.closeSheet();
        ctx.showToast("تم نشر ردّك في نقاش الكتاب بشارة مؤلف موثّق.", "success");
        onSaved?.(true);
      } catch (err2) {
        ctx.showToast(err2?.message || "تعذر إرسال الرد حالياً.", "danger");
        btn.disabled = false;
      }
    }
  });
}

/* ============================================================================
 * 4. الشاشة الرئيسية لبوابة المؤلف «أعمالي» (#my-works)
 * ========================================================================== */

export async function renderAuthorPortal(container, ctx) {
  // التحقق من تسجيل الدخول
  if (!Store.user) {
    ctx.setContextualDock([
      { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => ctx.goBack("settings") }
    ]);
    container.innerHTML = `
      <div class="empty-state-card glass-surface" style="margin-top:16px;">
        <div class="empty-state-icon"><i data-lucide="feather"></i></div>
        <h2 class="empty-state-title">بوابة المؤلف «أعمالي»</h2>
        <p class="empty-state-desc">سجّل دخولك بحسابك المرتبط لدى دار صفقات كتابية للوصول إلى إحصائيات أعمالك ومقتطفاتك.</p>
        <button type="button" class="btn btn-primary" id="btn-portal-login">
          <i data-lucide="log-in"></i>
          <span>تسجيل الدخول</span>
        </button>
      </div>
    `;
    ctx.refreshIcons(container);
    container.querySelector("#btn-portal-login")?.addEventListener("click", () => {
      ctx.promptLogin("سجّل دخولك ببريدك المعتمد كمؤلف لفتح بوابة «أعمالي».");
    });
    return;
  }

  const canAccess = Boolean(Store.roles.isAuthor || Store.roles.isAdmin || Store.roles.isDeveloper);
  if (!canAccess) {
    ctx.setContextualDock([
      { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => ctx.goBack("settings") }
    ]);
    container.innerHTML = `
      <div class="empty-state-card glass-surface" style="margin-top:16px;">
        <div class="empty-state-icon"><i data-lucide="shield-alert"></i></div>
        <h2 class="empty-state-title">هذه البوابة مخصّصة لمؤلفي الدار</h2>
        <p class="empty-state-desc">إذا كنت أحد كتّاب دار صفقات كتابية، تأكد من ربط بريدك الإلكتروني بملفك من إدارة الدار لتظهر لك بوابة «أعمالي» تلقائياً.</p>
        <button type="button" class="btn btn-primary" id="btn-portal-go-home">
          <i data-lucide="compass"></i>
          <span>العودة إلى اكتشف</span>
        </button>
      </div>
    `;
    ctx.refreshIcons(container);
    container.querySelector("#btn-portal-go-home")?.addEventListener("click", () => ctx.navigate("discover"));
    return;
  }

  const author = resolveActiveAuthorProfile();
  if (!author) {
    ctx.setContextualDock([
      { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => ctx.goBack("settings") }
    ]);
    container.innerHTML = `
      <div class="empty-state-card glass-surface" style="margin-top:16px;">
        <div class="empty-state-icon"><i data-lucide="feather"></i></div>
        <h2 class="empty-state-title">لم يُربط ملف مؤلف بعد</h2>
        <p class="empty-state-desc">أضف ملف كاتب في لوحة التحكم واربطه ببريدك لتظهر أعمالك وإحصائياتك هنا.</p>
      </div>
    `;
    ctx.refreshIcons(container);
    return;
  }

  const isStaffElevated = Boolean(Store.roles.isAdmin || Store.roles.isDeveloper);
  const authorBooks = getBooksForAuthor(author);
  const authorSnippets = getSnippetsForAuthor(author);
  const avatar = getAuthorAvatarUrl(author);

  const totalReads = authorBooks.reduce((s, b) => s + Number(b.readsCount || 0), 0);
  const totalViews = authorBooks.reduce((s, b) => s + Number(b.viewsCount || 0), 0);
  const totalFavs = authorBooks.reduce((s, b) => s + Number(b.favoritesCount || 0), 0);
  const ratedBooks = authorBooks.filter((b) => Number(b.ratingAvg || 0) > 0);
  const avgRating =
    ratedBooks.length > 0
      ? (ratedBooks.reduce((s, b) => s + Number(b.ratingAvg || 0), 0) / ratedBooks.length).toFixed(1)
      : "—";

  const refreshPortal = () => renderAuthorPortal(container, ctx);

  ctx.setContextualDock([
    { id: "back", icon: "arrow-right", label: "رجوع", onClick: () => ctx.goBack("settings") },
    {
      id: "new_snippet",
      icon: "pen-line",
      label: "مقتطف جديد",
      showLabel: true,
      tone: "primary",
      onClick: () =>
        openSnippetComposerSheet({
          author,
          authorBooks,
          ctx,
          onSaved: () => {
            portalState.activeTab = "snippets";
            refreshPortal();
          }
        })
    },
    {
      id: "public_profile",
      icon: "external-link",
      label: "صفحتي",
      onClick: () => ctx.navigate(`author/${encodeURIComponent(author.id)}`)
    }
  ]);

  container.innerHTML = `
    <div class="page-stack">
      <!-- ترويسة بوابة المؤلف -->
      <section class="glass-card" style="padding:18px;display:flex;flex-direction:column;gap:14px;">
        <div style="display:flex;align-items:center;gap:14px;">
          <div class="author-avatar-overlap" style="margin-top:0;width:62px;height:62px;font-size:1.3rem;">
            ${avatar ? `<img src="${ctx.escapeHtml(avatar)}" alt="" />` : `<span>${ctx.escapeHtml(String(author.name || "؟").charAt(0))}</span>`}
          </div>
          <div style="flex:1;min-width:0;">
            <span class="stat-pill" style="margin-bottom:4px;">
              <i data-lucide="feather" style="width:13px;height:13px;"></i>
              <span>بوابة المؤلف «أعمالي»</span>
            </span>
            <h1 style="font-size:1.22rem;display:flex;align-items:center;gap:6px;">
              <span class="dir-auto">${ctx.escapeHtml(author.name)}</span>
              ${isStrictlyVerifiedAuthor(author) ? verifiedBadgeHtml() : ""}
            </h1>
            <small style="color:var(--text-muted);font-size:0.8rem;">
              ${authorBooks.length} إصدار • ${formatNumberArabic(author.followersCount)} متابع • متوسط التقييم ${avgRating}
            </small>
          </div>
          <button type="button" class="icon-btn" id="btn-portal-refresh" aria-label="تحديث البيانات" title="تحديث">
            <i data-lucide="refresh-cw"></i>
          </button>
        </div>

        ${
          isStaffElevated && Store.authors.length > 1
            ? `
          <div class="field-group">
            <label class="field-label" for="sel-portal-author-switch">عرض بوابة المؤلف (للمطور والإدارة)</label>
            <select id="sel-portal-author-switch" class="field-select">
              ${Store.authors
                .map(
                  (a) =>
                    `<option value="${ctx.escapeHtml(a.id)}" ${a.id === author.id ? "selected" : ""}>${ctx.escapeHtml(a.name)}</option>`
                )
                .join("")}
            </select>
          </div>
        `
            : ""
        }
      </section>

      <!-- مؤشرات الأداء الحية -->
      <section class="kpi-stats-grid">
        <div class="kpi-stat-card">
          <div class="kpi-stat-head"><span>القراءات</span><i data-lucide="book-open"></i></div>
          <div class="kpi-stat-value">${formatNumberArabic(totalReads)}</div>
        </div>
        <div class="kpi-stat-card">
          <div class="kpi-stat-head"><span>المشاهدات</span><i data-lucide="eye"></i></div>
          <div class="kpi-stat-value">${formatNumberArabic(totalViews)}</div>
        </div>
        <div class="kpi-stat-card">
          <div class="kpi-stat-head"><span>المفضلة</span><i data-lucide="heart"></i></div>
          <div class="kpi-stat-value">${formatNumberArabic(totalFavs)}</div>
        </div>
        <div class="kpi-stat-card">
          <div class="kpi-stat-head"><span>المتابعون</span><i data-lucide="users"></i></div>
          <div class="kpi-stat-value">${formatNumberArabic(author.followersCount)}</div>
        </div>
      </section>

      <!-- تبويبات بوابة المؤلف -->
      <div class="chips-scroll" role="tablist">
        <button type="button" class="filter-chip ${portalState.activeTab === "overview" ? "active" : ""}" data-portal-tab="overview">
          <i data-lucide="bar-chart-3"></i>
          <span>أعمالي (${authorBooks.length})</span>
        </button>
        <button type="button" class="filter-chip ${portalState.activeTab === "snippets" ? "active" : ""}" data-portal-tab="snippets">
          <i data-lucide="quote"></i>
          <span>نبض الكتّاب (${authorSnippets.length})</span>
        </button>
        <button type="button" class="filter-chip ${portalState.activeTab === "interactions" ? "active" : ""}" data-portal-tab="interactions">
          <i data-lucide="message-circle"></i>
          <span>آراء وتعليقات القرّاء</span>
        </button>
      </div>

      <div id="author-portal-tab-body"></div>
    </div>
  `;

  ctx.refreshIcons(container);

  container.querySelector("#btn-portal-refresh")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    portalState.interactionsCache.clear();
    try {
      await loadInitialCoreData();
      ctx.showToast("تم تحديث إحصائياتك بنجاح.", "success", 1800);
      refreshPortal();
    } catch (err) {
      btn.disabled = false;
      ctx.showToast(err?.message || "تعذر تحديث الإحصائيات حالياً.", "danger");
    }
  });

  container.querySelector("#sel-portal-author-switch")?.addEventListener("change", (e) => {
    portalState.selectedAuthorId = e.target.value;
    portalState.interactionsFilterBook = "all";
    refreshPortal();
  });

  container.querySelectorAll("[data-portal-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      haptic("light");
      portalState.activeTab = btn.getAttribute("data-portal-tab");
      refreshPortal();
    });
  });

  const bodySlot = container.querySelector("#author-portal-tab-body");

  if (portalState.activeTab === "overview") {
    renderPortalWorksTab(bodySlot, author, authorBooks, ctx);
  } else if (portalState.activeTab === "snippets") {
    renderPortalSnippetsTab(bodySlot, author, authorBooks, authorSnippets, ctx, refreshPortal);
  } else if (portalState.activeTab === "interactions") {
    await renderPortalInteractionsTab(bodySlot, author, authorBooks, ctx, refreshPortal);
  }
}

function renderPortalWorksTab(slot, author, authorBooks, ctx) {
  if (authorBooks.length === 0) {
    slot.innerHTML = `
      <div class="empty-state-card glass-surface">
        <div class="empty-state-icon"><i data-lucide="book-open"></i></div>
        <h3 class="empty-state-title">لا توجد أعمال مرتبطة بملفك حالياً</h3>
        <p class="empty-state-desc">بمجرد نشر إصدارك في دار صفقات كتابية وربطه بملفك ستظهر جميع إحصائياته الحية هنا.</p>
      </div>
    `;
    ctx.refreshIcons(slot);
    return;
  }

  slot.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:10px;">
      ${authorBooks
        .map((book) => {
          const cover = getBookCoverUrl(book);
          return `
            <article class="author-work-row" data-portal-book="${ctx.escapeHtml(book.id)}">
              <div class="offline-item-thumb">
                ${cover ? `<img src="${ctx.escapeHtml(cover)}" alt="" />` : `<i data-lucide="book-open"></i>`}
              </div>
              <div class="offline-item-body">
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <strong class="dir-auto">${ctx.escapeHtml(book.title)}</strong>
                  <span class="stat-pill ${book.published !== false ? "" : "neutral"}" style="padding:2px 8px;font-size:0.7rem;">
                    ${book.published !== false ? "منشور" : "مخفي"}
                  </span>
                </div>
                <small>${ctx.escapeHtml(book.category || "إصدار")} • ${book.isFree ? "مجاني" : `معاينة ${book.previewPercent}%`}</small>
                <div class="author-work-metrics">
                  <span><i data-lucide="book-open"></i>${formatNumberArabic(book.readsCount)} قراءة</span>
                  <span><i data-lucide="eye"></i>${formatNumberArabic(book.viewsCount)} مشاهدة</span>
                  <span><i data-lucide="heart"></i>${formatNumberArabic(book.favoritesCount)}</span>
                  <span><i data-lucide="star"></i>${book.ratingAvg > 0 ? `${Number(book.ratingAvg).toFixed(1)} (${book.ratingCount})` : "—"}</span>
                </div>
              </div>
              <button type="button" class="icon-btn" data-share-author-book="${ctx.escapeHtml(book.id)}" aria-label="مشاركة الكتاب">
                <i data-lucide="share-2"></i>
              </button>
            </article>
          `;
        })
        .join("")}
    </div>
  `;
  ctx.refreshIcons(slot);

  slot.querySelectorAll("[data-portal-book]").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.closest("[data-share-author-book]")) return;
      ctx.navigate(`book/${encodeURIComponent(row.getAttribute("data-portal-book"))}`);
    });
  });

  slot.querySelectorAll("[data-share-author-book]").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const id = btn.getAttribute("data-share-author-book");
      const b = authorBooks.find((x) => x.id === id);
      if (!b) return;
      const res = await ShareBridge.shareLink({
        title: b.title,
        text: `اقرأ «${b.title}» للكاتب ${author.name} عبر دار صفقات كتابية وتطبيق SAAD:`,
        url: `${PUBLIC_SITE_URL}/?p=book&id=${encodeURIComponent(b.id)}`
      });
      if (res.method === "clipboard") ctx.showToast("تم نسخ رابط الكتاب.", "success");
    });
  });
}

function renderPortalSnippetsTab(slot, author, authorBooks, authorSnippets, ctx, refreshPortal) {
  slot.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:12px;">
      <button type="button" class="btn btn-primary btn-block" id="btn-portal-write-snippet">
        <i data-lucide="pen-line"></i>
        <span>انشر مقتطفاً أو تحديثاً جديداً لقرّائك</span>
      </button>

      ${
        authorSnippets.length === 0
          ? `
        <div class="empty-state-card glass-surface">
          <div class="empty-state-icon"><i data-lucide="quote"></i></div>
          <h3 class="empty-state-title">لم تنشر مقتطفات بعد</h3>
          <p class="empty-state-desc">تظهر مقتطفاتك مباشرة في شريط «نبض الكتّاب» بالصفحة الرئيسية وفي صفحة المؤلف الخاصة بك.</p>
        </div>
      `
          : authorSnippets
              .map(
                (s) => `
          <article class="glass-card" style="padding:16px;display:flex;flex-direction:column;gap:10px;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <span class="stat-pill">${ctx.escapeHtml(s.bookTitle || "تحديث عام")}</span>
              <small style="color:var(--text-muted);font-size:0.78rem;">${ctx.escapeHtml(formatArabicDate(s.createdMs))}</small>
            </div>
            <p class="dir-auto" style="white-space:pre-line;line-height:1.85;font-size:0.93rem;">
              ${ctx.escapeHtml(s.content || s.text || "")}
            </p>
            <div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;">
              <button type="button" class="btn btn-sm btn-ghost" data-edit-snip="${ctx.escapeHtml(s.id)}">
                <i data-lucide="pencil"></i>
                <span>تعديل</span>
              </button>
              <button type="button" class="btn btn-sm btn-danger-soft" data-del-snip="${ctx.escapeHtml(s.id)}">
                <i data-lucide="trash-2"></i>
                <span>حذف</span>
              </button>
            </div>
          </article>
        `
              )
              .join("")
      }
    </div>
  `;
  ctx.refreshIcons(slot);

  slot.querySelector("#btn-portal-write-snippet")?.addEventListener("click", () => {
    openSnippetComposerSheet({ author, authorBooks, ctx, onSaved: refreshPortal });
  });

  slot.querySelectorAll("[data-edit-snip]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = authorSnippets.find((x) => x.id === btn.getAttribute("data-edit-snip"));
      if (target) {
        openSnippetComposerSheet({
          author,
          authorBooks,
          existingSnippet: target,
          ctx,
          onSaved: refreshPortal
        });
      }
    });
  });

  slot.querySelectorAll("[data-del-snip]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const sid = btn.getAttribute("data-del-snip");
      const ok = await ctx.confirmAction({
        title: "حذف المقتطف",
        message: "هل أنت متأكد من حذف هذا المقتطف نهائياً من نبض الكتّاب وصفحتك؟",
        confirmLabel: "نعم، احذف",
        cancelLabel: "إلغاء",
        danger: true,
        icon: "trash-2"
      });
      if (!ok) return;

      try {
        await deleteDoc(doc(db, "author_snippets", sid));
        Store.snippets = Store.snippets.filter((x) => x.id !== sid);
        ctx.showToast("تم حذف المقتطف.", "default");
        refreshPortal();
      } catch (_) {
        ctx.showToast("تعذر حذف المقتطف حالياً.", "danger");
      }
    });
  });
}

async function renderPortalInteractionsTab(slot, author, authorBooks, ctx, refreshPortal) {
  if (authorBooks.length === 0) {
    slot.innerHTML = `
      <div class="empty-state-card glass-surface">
        <div class="empty-state-icon"><i data-lucide="message-circle"></i></div>
        <h3 class="empty-state-title">لا توجد تفاعلات بعد</h3>
        <p class="empty-state-desc">ستظهر هنا جميع مراجعات وتعليقات القرّاء على كتبك بمجرد نشرها.</p>
      </div>
    `;
    ctx.refreshIcons(slot);
    return;
  }

  slot.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:10px;">
      <div class="skeleton" style="height:86px;width:100%;"></div>
      <div class="skeleton" style="height:86px;width:100%;"></div>
    </div>
  `;

  const allItems = await loadAuthorInteractions(author, authorBooks);
  if (!slot.isConnected) return;

  const filtered = allItems.filter((item) => {
    if (portalState.interactionsFilterBook !== "all" && item.bookId !== portalState.interactionsFilterBook) {
      return false;
    }
    if (portalState.interactionsType === "reviews" && item.kind !== "review") return false;
    if (portalState.interactionsType === "comments" && item.kind !== "comment") return false;
    return true;
  });

  slot.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:12px;">
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
        <select id="sel-inter-book" class="field-select" style="flex:1;min-width:170px;">
          <option value="all">جميع الأعمال (${allItems.length})</option>
          ${authorBooks
            .map(
              (b) =>
                `<option value="${ctx.escapeHtml(b.id)}" ${portalState.interactionsFilterBook === b.id ? "selected" : ""}>${ctx.escapeHtml(b.title)}</option>`
            )
            .join("")}
        </select>
        <div style="display:flex;gap:6px;">
          <button type="button" class="filter-chip chip-compact ${portalState.interactionsType === "all" ? "active" : ""}" data-itype="all">الكل</button>
          <button type="button" class="filter-chip chip-compact ${portalState.interactionsType === "reviews" ? "active" : ""}" data-itype="reviews">تقييمات</button>
          <button type="button" class="filter-chip chip-compact ${portalState.interactionsType === "comments" ? "active" : ""}" data-itype="comments">تعليقات</button>
        </div>
      </div>

      ${
        filtered.length === 0
          ? `
        <div class="empty-state-card glass-surface">
          <div class="empty-state-icon"><i data-lucide="message-square-off"></i></div>
          <h3 class="empty-state-title">لا توجد آراء أو تعليقات مطابقة</h3>
          <p class="empty-state-desc">ستظهر هنا مراجعات وتعليقات القرّاء لتتمكن من قراءتها والرد عليها.</p>
        </div>
      `
          : filtered
              .map(
                (item, idx) => `
          <article class="interaction-card">
            <div class="interaction-head">
              <div style="display:flex;flex-direction:column;gap:2px;">
                <strong>${ctx.escapeHtml(item.userName)}</strong>
                <small style="color:var(--crimson-deep);font-weight:700;">${ctx.escapeHtml(item.bookTitle)}</small>
              </div>
              <small style="color:var(--text-muted);">${ctx.escapeHtml(formatArabicDate(item.createdMs))}</small>
            </div>

            ${
              item.kind === "review" && item.rating > 0
                ? `
              <div class="stars-row-static">
                ${Array.from({ length: 5 })
                  .map((_, i) => `<i data-lucide="star" class="${i < item.rating ? "lit" : ""}"></i>`)
                  .join("")}
              </div>
            `
                : ""
            }

            ${item.text ? `<p class="interaction-text dir-auto">${ctx.escapeHtml(item.text)}</p>` : ""}

            ${
              item.authorReply
                ? `
              <div class="author-reply-box">
                <span class="author-reply-label">
                  ${isStrictlyVerifiedAuthor(author) ? verifiedBadgeHtml() : `<i data-lucide="corner-down-left"></i>`}
                  <span>ردّ ${ctx.escapeHtml(item.authorReplyBy || author.name)}</span>
                </span>
                <p class="dir-auto" style="font-size:0.86rem;line-height:1.7;">${ctx.escapeHtml(item.authorReply)}</p>
              </div>
            `
                : ""
            }

            <div class="interaction-actions">
              <button type="button" class="btn btn-sm btn-soft" data-reply-idx="${idx}">
                <i data-lucide="reply"></i>
                <span>${item.authorReply ? "تعديل الرد" : "رد على القارئ"}</span>
              </button>
              <button type="button" class="btn btn-sm btn-ghost" data-open-inter-book="${ctx.escapeHtml(item.bookId)}">
                <span>صفحة الكتاب</span>
              </button>
            </div>
          </article>
        `
              )
              .join("")
      }
    </div>
  `;
  ctx.refreshIcons(slot);

  slot.querySelector("#sel-inter-book")?.addEventListener("change", (e) => {
    portalState.interactionsFilterBook = e.target.value;
    renderPortalInteractionsTab(slot, author, authorBooks, ctx, refreshPortal);
  });

  slot.querySelectorAll("[data-itype]").forEach((btn) => {
    btn.addEventListener("click", () => {
      portalState.interactionsType = btn.getAttribute("data-itype");
      renderPortalInteractionsTab(slot, author, authorBooks, ctx, refreshPortal);
    });
  });

  slot.querySelectorAll("[data-reply-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = filtered[Number(btn.getAttribute("data-reply-idx"))];
      if (!target) return;
      openAuthorReplySheet({
        item: target,
        author,
        ctx,
        onSaved: (forceReload = false) => {
          if (forceReload) portalState.interactionsCache.clear();
          renderPortalInteractionsTab(slot, author, authorBooks, ctx, refreshPortal);
        }
      });
    });
  });

  slot.querySelectorAll("[data-open-inter-book]").forEach((btn) => {
    btn.addEventListener("click", () => {
      ctx.navigate(`book/${encodeURIComponent(btn.getAttribute("data-open-inter-book"))}`);
    });
  });
}

export const AuthorPortal = {
  renderAuthorPortal
};
