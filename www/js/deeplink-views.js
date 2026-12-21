/* ============================================================================
 * عروض الروابط العميقة: باكج الكتب وباقات الاشتراك داخل تطبيق SAAD
 * - الباكج: كتبه من كتالوج التطبيق نفسه، وكل كتاب يفتح صفحته للقراءة.
 * - الباقات: تُقرأ من مجموعة packages العامة (عرض مزايا فقط بلا أسعار
 *   ولا روابط شراء خارجية توافقاً مع سياسات متاجر التطبيقات).
 * ========================================================================== */

import { db, doc, getDoc, getDocs, collection } from "./firebase-config.js";
import { Store, getVisibleBooks, toggleFavoriteBook } from "./core-sync.js";

function bundleBookIdsFromDoc(data) {
  const raw = data?.bookIds || data?.books || data?.items || data?.book_ids || [];
  if (!Array.isArray(raw)) return [];
  const ids = [];
  for (const entry of raw) {
    const id = typeof entry === "string" ? entry : entry?.bookId || entry?.id || "";
    if (id && !ids.includes(String(id))) ids.push(String(id));
  }
  return ids;
}

function bindBookCards(container, ctx) {
  container.querySelectorAll("[data-open-book]").forEach((el) => {
    el.addEventListener("click", (ev) => {
      if (ev.target.closest("[data-toggle-fav],[data-open-author]")) return;
      ctx.navigate(`book/${encodeURIComponent(el.getAttribute("data-open-book"))}`);
    });
  });
  container.querySelectorAll("[data-toggle-fav]").forEach((el) => {
    el.addEventListener("click", async (ev) => {
      ev.stopPropagation();
      if (el.disabled) return;
      el.disabled = true;
      try {
        const added = await toggleFavoriteBook(el.getAttribute("data-toggle-fav"));
        el.classList.toggle("active", added);
        el.setAttribute("aria-pressed", String(added));
        ctx.showToast(added ? "أُضيف إلى المفضلة." : "أُزيل من المفضلة.", "success", 2000);
      } catch (err) {
        ctx.showToast(err?.message || "تعذر تحديث المفضلة حالياً.", "danger");
      } finally {
        el.disabled = false;
      }
    });
  });
  container.querySelectorAll("[data-open-author]").forEach((el) => {
    el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      ctx.navigate(`author/${encodeURIComponent(el.getAttribute("data-open-author"))}`);
    });
  });
}

function emptyState(ctx, icon, title, text, retry = false) {
  return `
    <div class="empty-state-card glass-surface">
      <div class="empty-state-icon"><i data-lucide="${icon}"></i></div>
      <h2 class="empty-state-title">${ctx.escapeHtml(title)}</h2>
      <p class="empty-state-text">${ctx.escapeHtml(text)}</p>
      ${retry ? `<button type="button" class="btn btn-primary" data-deeplink-retry>
        <i data-lucide="refresh-cw"></i>
        <span>إعادة المحاولة</span>
      </button>` : ""}
      <button type="button" class="btn btn-primary" data-deeplink-back>
        <i data-lucide="arrow-right"></i>
        <span>رجوع للاكتشاف</span>
      </button>
    </div>`;
}

function bindBack(container, ctx, retryFn = null) {
  container.querySelector("[data-deeplink-back]")?.addEventListener("click", () =>
    ctx.goBack("discover")
  );
  if (retryFn) {
    container.querySelector("[data-deeplink-retry]")?.addEventListener("click", () => retryFn());
  }
}

/** صفحة باكج: id إما معرّفات كتب مفصولة بفاصلة (تلقائي) أو معرّف باكج مخزّن،
 * وبلا معرّف تعرض الباكجات المخزّنة النشطة. */
export async function renderBundleView(container, ctx, id = "") {
  const esc = ctx.escapeHtml;
  ctx.setContextualDock([
    { id: "discover", icon: "compass", label: "اكتشف", onClick: () => ctx.navigate("discover") },
    { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => ctx.goBack("discover") }
  ]);

  const rawId = String(id || "").trim();
  let title = "باكج كتب";
  let description = "";
  let bookIds = [];

  if (!rawId) {
    // قائمة الباكجات المخزّنة النشطة
    let bundles = [];
    let bundlesLoadFailed = false;
    try {
      const snap = await getDocs(collection(db, "bundles"));
      bundles = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .filter(
          (b) =>
            b.active !== false &&
            b.published !== false &&
            b.hidden !== true &&
            (!b.status || ["active", "published", "live"].includes(String(b.status).toLowerCase()))
        );
    } catch (_) { bundlesLoadFailed = true; }
    if (!bundles.length) {
      container.innerHTML = bundlesLoadFailed
        ? emptyState(ctx, "wifi-off", "تعذر تحميل الباكجات", "تحقق من اتصالك ثم أعد المحاولة.", true)
        : emptyState(ctx, "gift", "لا باكجات متاحة حالياً", "ترقّب عروض وباكجات الدار قريباً.");
      bindBack(container, ctx, () => renderBundleView(container, ctx, id));
      ctx.refreshIcons(container);
      return;
    }
    container.innerHTML = `
      <div class="section-title-group">
        <i data-lucide="gift" class="section-title-icon"></i>
        <h2 class="section-title">عروض وباكجات الدار</h2>
      </div>
      <div style="display:flex;flex-direction:column;gap:12px;">
        ${bundles
          .map(
            (b) => `
          <button type="button" class="btn btn-ghost btn-block" data-open-bundle="${esc(b.id)}" style="justify-content:space-between;">
            <span>${esc(b.title || b.name || "باكج كتب")}</span>
            <i data-lucide="arrow-left"></i>
          </button>`
          )
          .join("")}
      </div>`;
    container.querySelectorAll("[data-open-bundle]").forEach((el) =>
      el.addEventListener("click", () =>
        ctx.navigate(`bundle/${encodeURIComponent(el.getAttribute("data-open-bundle"))}`)
      )
    );
    ctx.refreshIcons(container);
    return;
  }

  if (rawId.includes(",")) {
    bookIds = rawId.split(",").map((x) => x.trim()).filter(Boolean);
  } else {
    try {
      const snap = await getDoc(doc(db, "bundles", rawId));
      if (snap.exists()) {
        const data = snap.data();
        title = String(data.title || data.name || title);
        description = String(data.description || data.summary || "");
        bookIds = bundleBookIdsFromDoc(data);
      }
    } catch (_) {}
    // معرّف لا يطابق باكجاً مخزّناً قد يكون كتاباً واحداً أُرسل خطأً
    if (!bookIds.length && Store.books.some((b) => b.id === rawId)) bookIds = [rawId];
  }

  const visible = getVisibleBooks();
  const byId = new Map(visible.map((b) => [String(b.id), b]));
  const books = bookIds.map((bid) => byId.get(String(bid))).filter(Boolean);

  if (!books.length) {
    container.innerHTML = emptyState(
      ctx,
      "gift",
      "هذا الباكج غير متاح حالياً",
      "ممكن يكون اتشال أو رابطه اتغيّر. شوف عروض الدار من المتجر."
    );
    bindBack(container, ctx);
    ctx.refreshIcons(container);
    return;
  }

  if (rawId.includes(",")) {
    title = `باكج: ${books.map((b) => b.title).join(" + ")}`;
  }

  container.innerHTML = `
    <div class="section-title-group">
      <i data-lucide="gift" class="section-title-icon"></i>
      <h2 class="section-title">${esc(title)}</h2>
    </div>
    ${description ? `<p style="line-height:1.8;">${esc(description)}</p>` : ""}
    <p style="opacity:.85;">${books.length} كتب في هذا الباكج — افتح أي كتاب لقراءته أو معاينته داخل التطبيق.</p>
    <div class="books-grid">${books.map((b) => ctx.renderBookCardHtml(b)).join("")}</div>
`;
  bindBookCards(container, ctx);
  ctx.refreshIcons(container);
}

/** صفحة باقات الاشتراك: packageId اختياري لإبراز باقة بعينها وصلت برابط عميق.
 * الشراء/الاشتراك من موقع الدار فقط (التطبيق للقراءة). */
export async function renderPackagesView(container, ctx, packageId = "") {
  const esc = ctx.escapeHtml;
  ctx.setContextualDock([
    { id: "discover", icon: "compass", label: "اكتشف", onClick: () => ctx.navigate("discover") },
    { id: "back", icon: "arrow-right", label: "رجوع", showLabel: true, onClick: () => ctx.goBack("discover") }
  ]);

  let packages = [];
  let packagesLoadFailed = false;
  try {
    const snap = await getDocs(collection(db, "packages"));
    packages = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((p) => p.active !== false && p.hidden !== true)
      .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
  } catch (_) { packagesLoadFailed = true; }

  const currentId = Store.subscription?.packageId || "";
  const highlighted = packages.find((p) => p.id === packageId) || null;
  const ordered = highlighted
    ? [highlighted, ...packages.filter((p) => p.id !== highlighted.id)]
    : packages;

  if (!ordered.length) {
    container.innerHTML = packagesLoadFailed
      ? emptyState(ctx, "wifi-off", "تعذر تحميل الباقات", "تحقق من اتصالك ثم أعد المحاولة.", true)
      : emptyState(
          ctx,
          "crown",
          "مزايا عضوية SAAD",
          "تُدار عضويتك وتفعيل القراءة الكاملة من خلال حسابك في دار صفقات كتابية."
        );
    bindBack(container, ctx, () => renderPackagesView(container, ctx, packageId));
    ctx.refreshIcons(container);
    return;
  }

  container.innerHTML = `
    <div class="section-title-group">
      <i data-lucide="crown" class="section-title-icon"></i>
      <h2 class="section-title">مزايا باقات SAAD</h2>
    </div>
    <p style="font-size:0.86rem;color:var(--text-secondary);line-height:1.75;margin:0 0 12px;">
      تُدار العضوية من خلال حسابك لدى دار صفقات كتابية، ويقتصر التطبيق على القراءة والاستماع فقط دون أي مشتريات داخله.
    </p>
    ${Store.isVip ? `<p style="color:var(--sfq-brand,#C4324B);font-weight:600;margin:0 0 12px;">اشتراكك مفعّل حالياً${Store.subscription?.packageName ? ` — باقة «${esc(Store.subscription.packageName)}»` : ""}.</p>` : ""}
    <div style="display:flex;flex-direction:column;gap:12px;">
      ${ordered
        .map((pkg) => {
          const isCurrent = currentId && currentId === pkg.id;
          const isHighlighted = highlighted && highlighted.id === pkg.id;
          const features = Array.isArray(pkg.features) ? pkg.features : [];
          return `
          <article class="sfq-surface-card" style="padding:16px;border-radius:var(--sfq-radius-card,10px);${isHighlighted ? "outline:2px solid var(--sfq-brand,#C4324B);" : ""}">
            <h3 style="display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:0 0 6px;">
              <i data-lucide="crown"></i>
              <span>${esc(pkg.name || "باقة عضوية")}</span>
              ${isCurrent ? `<span class="book-badge-top book-badge-vip" style="position:static;">باقتك الحالية</span>` : ""}
              ${pkg.isPopular ? `<span class="book-badge-top book-badge-free" style="position:static;">الأكثر اختياراً</span>` : ""}
            </h3>
            ${pkg.description ? `<p style="margin:0 0 8px;color:var(--text-secondary);">${esc(pkg.description)}</p>` : ""}
            ${pkg.promoTagline ? `<p style="margin:0 0 8px;color:var(--text-secondary);">${esc(pkg.promoTagline)}</p>` : ""}
            <p style="margin:0 0 8px;font-size:0.9rem;color:var(--text-secondary);">
              المدة: <span class="sfq-num">${esc(pkg.durationDays || 30)}</span> يوماً
              • حتى <span class="sfq-num">${esc(pkg.maxDevices || 5)}</span> أجهزة
              • حتى <span class="sfq-num">${esc(pkg.maxProfiles || 5)}</span> ملفات
              ${Number(pkg.trialDays) > 0 ? `• تجربة <span class="sfq-num">${esc(pkg.trialDays)}</span> يوماً` : ""}
              ${Number(pkg.graceDays) > 0 ? `• سماح <span class="sfq-num">${esc(pkg.graceDays)}</span> أيام` : ""}
              ${Number(pkg.maxDownloads) > 0 ? `• حفظ دون اتصال حتى <span class="sfq-num">${esc(pkg.maxDownloads)}</span> كتاباً` : ""}
            </p>
            ${features.length ? `<ul style="margin:0;padding-inline-start:18px;line-height:1.9;">${features.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}
          </article>`;
        })
        .join("")}
    </div>`;
  ctx.refreshIcons(container);
}
