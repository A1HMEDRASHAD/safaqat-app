/* ============================================================================
 * عروض الروابط العميقة: باكج الكتب وباقات الاشتراك داخل تطبيق صاد
 * - الباكج: كتبه من كتالوج التطبيق نفسه، وكل كتاب يفتح صفحته، والشراء
 *   الورقي من متجر الدار (التطبيق للقراءة فقط، بلا شراء داخلي).
 * - الباقات: تُقرأ من مجموعة packages العامة، والاشتراك من موقع الدار.
 * ========================================================================== */

import { db, doc, getDoc, getDocs, collection, PUBLIC_SITE_URL } from "./firebase-config.js";
import { Store, getVisibleBooks } from "./core-sync.js";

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
  container.querySelectorAll("[data-open-author]").forEach((el) => {
    el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      ctx.navigate(`author/${encodeURIComponent(el.getAttribute("data-open-author"))}`);
    });
  });
}

function emptyState(ctx, icon, title, text) {
  return `
    <div class="empty-state-card glass-surface">
      <div class="empty-state-icon"><i data-lucide="${icon}"></i></div>
      <h2 class="empty-state-title">${ctx.escapeHtml(title)}</h2>
      <p class="empty-state-text">${ctx.escapeHtml(text)}</p>
      <button type="button" class="btn btn-primary" data-deeplink-back>
        <i data-lucide="arrow-right"></i>
        <span>رجوع للاكتشاف</span>
      </button>
    </div>`;
}

function bindBack(container, ctx) {
  container.querySelector("[data-deeplink-back]")?.addEventListener("click", () =>
    ctx.goBack("discover")
  );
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
  let storeUrl = `${PUBLIC_SITE_URL}/?p=offers`;

  if (!rawId) {
    // قائمة الباكجات المخزّنة النشطة
    let bundles = [];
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
    } catch (_) {}
    if (!bundles.length) {
      container.innerHTML = emptyState(ctx, "gift", "لا باكجات متاحة حالياً", "ترقّب عروض وباكجات الدار قريباً.");
      bindBack(container, ctx);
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
    storeUrl = `${PUBLIC_SITE_URL}/?p=bundle&ids=${bookIds.map(encodeURIComponent).join(",")}`;
  } else {
    storeUrl = `${PUBLIC_SITE_URL}/?p=bundle&id=${encodeURIComponent(rawId)}`;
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
    <p style="opacity:.85;">${books.length} كتب في هذا الباكج — افتح أي كتاب لقراءته أو معاينته، واطلب النسخ الورقية من متجر الدار.</p>
    <div class="books-grid">${books.map((b) => ctx.renderBookCardHtml(b)).join("")}</div>
    <a class="btn btn-primary btn-block" href="${esc(storeUrl)}" target="_blank" rel="noopener" style="margin-top:14px;">
      <i data-lucide="shopping-bag"></i>
      <span>اطلب الباكج من متجر الدار</span>
    </a>`;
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
  try {
    const snap = await getDocs(collection(db, "packages"));
    packages = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .filter((p) => p.active !== false && p.hidden !== true)
      .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
  } catch (_) {}

  const currentId = Store.subscription?.packageId || "";
  const highlighted = packages.find((p) => p.id === packageId) || null;
  const ordered = highlighted
    ? [highlighted, ...packages.filter((p) => p.id !== highlighted.id)]
    : packages;

  if (!ordered.length) {
    container.innerHTML = `
      ${emptyState(ctx, "crown", "باقات الاشتراك", "شوف باقات اشتراك صاد واشترك من موقع الدار.")}
      <a class="btn btn-primary btn-block" href="${PUBLIC_SITE_URL}/?p=subscriptions" target="_blank" rel="noopener" style="margin-top:12px;">
        <i data-lucide="crown"></i>
        <span>باقات الاشتراك في موقع الدار</span>
      </a>`;
    bindBack(container, ctx);
    ctx.refreshIcons(container);
    return;
  }

  container.innerHTML = `
    <div class="section-title-group">
      <i data-lucide="crown" class="section-title-icon"></i>
      <h2 class="section-title">باقات اشتراك صاد</h2>
    </div>
    ${Store.isVip ? `<p style="opacity:.9;">اشتراكك مفعّل حالياً${Store.subscription?.packageName ? ` — باقة «${esc(Store.subscription.packageName)}»` : ""}.</p>` : ""}
    <div style="display:flex;flex-direction:column;gap:12px;">
      ${ordered
        .map((pkg) => {
          const isCurrent = currentId && currentId === pkg.id;
          const isHighlighted = highlighted && highlighted.id === pkg.id;
          const price = Number(pkg.price || 0);
          const features = Array.isArray(pkg.features) ? pkg.features : [];
          return `
          <article class="glass-surface" style="padding:16px;border-radius:18px;${isHighlighted ? "outline:2px solid var(--brand-500,#c62828);" : ""}">
            <h3 style="display:flex;align-items:center;gap:8px;margin:0 0 6px;">
              <i data-lucide="crown"></i>
              <span>${esc(pkg.name || "باقة اشتراك")}</span>
              ${isCurrent ? `<span class="book-badge-top book-badge-vip" style="position:static;">باقتك الحالية</span>` : ""}
              ${pkg.isPopular ? `<span class="book-badge-top book-badge-free" style="position:static;">الأكثر اختياراً</span>` : ""}
            </h3>
            ${pkg.promoTagline ? `<p style="margin:0 0 8px;opacity:.9;">${esc(pkg.promoTagline)}</p>` : ""}
            <p style="margin:0 0 8px;">
              ${price > 0 ? `<strong>${esc(price)}</strong> ${esc(pkg.currency || "ج.م")} / ` : ""}${esc(pkg.durationDays || 30)} يوماً
              • حتى ${esc(pkg.maxDevices || 5)} أجهزة
              ${Number(pkg.trialDays) > 0 ? `• تجربة مجانية ${esc(pkg.trialDays)} يوماً` : ""}
              ${Number(pkg.maxDownloads) > 0 ? `• تنزيل دون اتصال حتى ${esc(pkg.maxDownloads)} كتاباً` : ""}
            </p>
            ${features.length ? `<ul style="margin:0 0 10px;padding-inline-start:18px;line-height:1.9;">${features.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : ""}
            <a class="btn ${isHighlighted || pkg.isPopular ? "btn-primary" : "btn-ghost"} btn-block" href="${PUBLIC_SITE_URL}/?p=subscriptions" target="_blank" rel="noopener">
              <i data-lucide="crown"></i>
              <span>${isCurrent ? "تجديد باقتي من موقع الدار" : "اشترك في هذه الباقة من موقع الدار"}</span>
            </a>
          </article>`;
        })
        .join("")}
    </div>`;
  ctx.refreshIcons(container);
}
