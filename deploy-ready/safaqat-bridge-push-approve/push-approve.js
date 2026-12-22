/* موافقة الجهاز الموثوق على دخول جهاز جديد (Push Approve) — جاهز للدمج في
 * safaqat-bridge/_worker.js داخل handleTotpRoute، دون مساس بالجسر الحي حتى
 * يُنشر بأمر أحمد. التخزين داخل سجل TOTP المشفر نفسه (R2 الخاص):
 * rec.pushTokens[] و rec.approveRequests[] — لا تخزين جديد ولا بيانات عامة.
 *
 * خطوات الدمج:
 * 1) totpSessionToken(env,uid,hours,trusted): أضف tr:!!trusted إلى payload،
 *    ومرّر body.remember عند إصدار جلسة /totp/verify و passkey auth.
 * 2) أضف totpSessionInfo() بجانب totpSessionValid() تعيد {uid,exp,tr} أو null.
 * 3) أضف sendFcmToToken() بجانب sendFcmToTopic() (نفس الجسم، message.token
 *    بدل message.topic، و data من sanitizeFcmData).
 * 4) الصق كتلة المسارات أدناه داخل handleTotpRoute قبل آخر return 404،
 *    حيث rec و save و body و user و env و projectId و corsHeaders في النطاق.
 */

// --- 1) جلسة موثوقة مميزة -------------------------------------------------
// async function totpSessionToken(env,uid,hours=12,trusted=false){ ...payload
//   JSON.stringify({uid,exp:Date.now()+hours*3600*1000,tr:!!trusted})... }
// async function totpSessionInfo(env,uid,token){ نفس تحقق totpSessionValid
//   لكن تعيد data عند النجاح و null عند الفشل. }

// --- 2) إرسال FCM لتوكن جهاز واحد ------------------------------------------
// async function sendFcmToToken(env,projectId,token,payload){ مثل
//   sendFcmToTopic تماماً مع message:{token,notification,data:
//   sanitizeFcmData(payload.data),android:{priority:"HIGH",notification:
//   {channel_id:"saad_general_updates"}}} }

// --- 3) المسارات (تُلصق داخل handleTotpRoute) -------------------------------
/*
  const approveNow = Date.now();
  const pruneApprovals = () => {
    rec.approveRequests = (rec.approveRequests || []).filter(
      (r) => r.expiresAt > approveNow && r.status !== "consumed");
  };
  const requireTrusted = async () => {
    const info = await totpSessionInfo(env, user.uid, request.headers.get("X-Totp-Session") || "");
    return info && info.tr ? info : null;
  };

  // تسجيل جهاز موثوق لاستقبال طلبات الموافقة (يتطلب جلسة موثوقة 30 يوماً)
  if (pathname === "/totp/push-approve/register" && request.method === "POST") {
    if (!rec?.enabled) return jsonResponse({ ok: false, message: "المصادقة غير مفعلة." }, 400, corsHeaders);
    if (!await requireTrusted()) return jsonResponse({ ok: false, code: "TRUSTED_REQUIRED", message: "يلزم جهاز موثوق مسجل." }, 403, corsHeaders);
    const fcmToken = String(body.fcmToken || "").trim().slice(0, 512);
    if (fcmToken.length < 20) return jsonResponse({ ok: false, message: "توكن إشعارات غير صالح." }, 400, corsHeaders);
    rec.pushTokens = (rec.pushTokens || []).filter((t) => t.token !== fcmToken);
    rec.pushTokens.push({ token: fcmToken, label: String(body.deviceLabel || "").slice(0, 120), at: approveNow });
    rec.pushTokens = rec.pushTokens.slice(-5);
    await save(rec);
    return jsonResponse({ ok: true, devices: rec.pushTokens.length }, 200, { ...corsHeaders, "Cache-Control": "no-store" });
  }

  // جهاز جديد يطلب الموافقة (بعد كلمة المرور/Google، قبل رمز 2FA)
  if (pathname === "/totp/push-approve/request" && request.method === "POST") {
    if (!rec?.enabled && !(rec?.passkeys || []).length)
      return jsonResponse({ ok: false, message: "المصادقة غير مفعلة." }, 400, corsHeaders);
    if (!(rec.pushTokens || []).length)
      return jsonResponse({ ok: false, code: "NO_TRUSTED_DEVICE", message: "لا يوجد جهاز موثوق مسجل بعد؛ أدخل الرمز وفعّل تذكّر الجهاز." }, 409, corsHeaders);
    pruneApprovals();
    const last = Math.max(0, ...(rec.approveRequests || []).map((r) => r.createdAt || 0));
    if (approveNow - last < 30000)
      return jsonResponse({ ok: false, code: "RATE_LIMITED", message: "انتظر قليلاً قبل طلب موافقة جديد." }, 429, corsHeaders);
    const req = {
      id: crypto.randomUUID(), status: "pending",
      deviceLabel: String(body.deviceLabel || "جهاز جديد").slice(0, 120),
      remember: !!body.remember, createdAt: approveNow, expiresAt: approveNow + 120000
    };
    rec.approveRequests = [...(rec.approveRequests || []).slice(-2), req];
    await save(rec);
    for (const t of rec.pushTokens) {
      await sendFcmToToken(env, projectId, t.token, {
        title: "طلب دخول جديد إلى حسابك",
        body: `${req.deviceLabel} يطلب الدخول. وافق فقط إن كنت أنت.`,
        data: { type: "login_approve", requestId: req.id }
      }).catch(() => null);
    }
    return jsonResponse({ ok: true, id: req.id, expiresAt: req.expiresAt }, 200, { ...corsHeaders, "Cache-Control": "no-store" });
  }

  // الجهاز الجديد يستعلم عن النتيجة؛ الموافقة تُستهلك مرة واحدة فقط
  if (pathname === "/totp/push-approve/status" && request.method === "POST") {
    pruneApprovals();
    const req = (rec.approveRequests || []).find((r) => r.id === String(body.id || ""));
    if (!req) return jsonResponse({ ok: true, status: "expired" }, 200, { ...corsHeaders, "Cache-Control": "no-store" });
    if (req.status === "approved") {
      req.status = "consumed"; await save(rec);
      return jsonResponse({ ok: true, status: "approved", verified: true,
        session: await totpSessionToken(env, user.uid, req.remember ? 24 * 30 : 12, req.remember),
        trustedDays: req.remember ? 30 : 0 }, 200, { ...corsHeaders, "Cache-Control": "no-store" });
    }
    return jsonResponse({ ok: true, status: req.status }, 200, { ...corsHeaders, "Cache-Control": "no-store" });
  }

  // الجهاز الموثوق يرى الطلبات المعلقة ويرد عليها
  if (pathname === "/totp/push-approve/pending") {
    if (!await requireTrusted()) return jsonResponse({ ok: false, code: "TRUSTED_REQUIRED", message: "يلزم جهاز موثوق." }, 403, corsHeaders);
    pruneApprovals();
    return jsonResponse({ ok: true, requests: (rec.approveRequests || [])
      .filter((r) => r.status === "pending")
      .map((r) => ({ id: r.id, deviceLabel: r.deviceLabel, createdAt: r.createdAt, expiresAt: r.expiresAt })) },
      200, { ...corsHeaders, "Cache-Control": "no-store" });
  }
  if (pathname === "/totp/push-approve/respond" && request.method === "POST") {
    if (!await requireTrusted()) return jsonResponse({ ok: false, code: "TRUSTED_REQUIRED", message: "يلزم جهاز موثوق." }, 403, corsHeaders);
    pruneApprovals();
    const req = (rec.approveRequests || []).find((r) => r.id === String(body.id || "") && r.status === "pending");
    if (!req) return jsonResponse({ ok: false, message: "الطلب منتهٍ أو عولج سابقاً." }, 410, corsHeaders);
    req.status = body.approve ? "approved" : "denied";
    req.respondedAt = approveNow;
    await save(rec);
    return jsonResponse({ ok: true, status: req.status }, 200, { ...corsHeaders, "Cache-Control": "no-store" });
  }
*/
