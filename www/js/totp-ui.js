import { auth, reauthenticateAccountOwner, logoutUser } from "./firebase-config.js";

import { qrSvg } from "./qr-local.js";
import { Biometrics, isNativeApp, NotificationsBridge } from "./native-bridge.js";
import { Store, updatePreferences } from "./core-sync.js";
import {
  isBiometricLockEnabled,
  setUnifiedBiometricLock,
  requireFatefulActionGate
} from "./fateful-gate.js";
const API="https://api.safaqatkitabiya.com";
const sess=()=>localStorage.getItem("sfq_totp_session")||sessionStorage.getItem("sfq_totp_session")||"";
async function token(){try{return auth.currentUser?await auth.currentUser.getIdToken():null}catch{return null}}
async function call(path,body){const t=await token();if(!t)throw new Error("سجل الدخول أولاً");const r=await fetch(API+path,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+t,"Content-Type":"application/json","X-Totp-Session":sess()},body:body?JSON.stringify(body):undefined});const d=await r.json().catch(()=>({}));if(!r.ok||d.ok===false)throw new Error(d.message||"تعذر الاتصال");return d}
function el(html){const d=document.createElement("div");d.innerHTML=html;return d.firstElementChild}
const css=`position:fixed;inset:0;z-index:99999;color:var(--sfq-ink,#211417);overflow-y:auto;-webkit-overflow-scrolling:touch;background:radial-gradient(120% 70% at 50% -10%,rgba(196,50,75,.20),transparent 60%),radial-gradient(90% 55% at 85% 110%,rgba(163,36,58,.14),transparent 65%),var(--sfq-bg,#FBF7F2)`;
const card=`max-width:560px;width:100%;margin:0 auto;box-sizing:border-box;padding:calc(28px + var(--safe-top,0px)) 20px calc(36px + var(--safe-bottom,0px));font-family:var(--sfq-font-ui,inherit)`;
const btn=`display:block;background:linear-gradient(135deg,#D94F67,#A3243A 55%,#7E1428);color:#FFF8F4;border:0;border-radius:999px;padding:16px 22px;font:inherit;font-weight:800;font-size:16.5px;cursor:pointer;width:100%;box-sizing:border-box;margin-top:14px;text-align:center;white-space:normal;overflow-wrap:break-word;box-shadow:0 12px 28px rgba(163,36,58,.35),inset 0 1px 0 rgba(255,255,255,.35);transition:transform .15s ease,opacity .15s ease`;
const ghost=`${btn};background:var(--glass-bg,rgba(255,255,255,.55));backdrop-filter:blur(16px) saturate(1.4);-webkit-backdrop-filter:blur(16px) saturate(1.4);color:var(--sfq-ink,#211417);border:1px solid var(--glass-border,rgba(163,36,58,.25));box-shadow:0 6px 18px rgba(33,20,23,.08);font-weight:700`;
const inp=`width:100%;box-sizing:border-box;padding:18px 14px;border-radius:20px;border:1.5px solid var(--glass-border,rgba(163,36,58,.30));background:var(--glass-bg,rgba(255,255,255,.65));backdrop-filter:blur(16px) saturate(1.4);-webkit-backdrop-filter:blur(16px) saturate(1.4);color:var(--sfq-ink,#211417);text-align:center;font:inherit;font-size:26px;font-weight:800;letter-spacing:10px;margin:16px 0;box-shadow:inset 0 2px 10px rgba(33,20,23,.06);outline:none`;
const sec=(title,desc,action)=>`<section class="glass-card" style="background:var(--glass-bg,rgba(255,255,255,.55));backdrop-filter:blur(20px) saturate(1.45);-webkit-backdrop-filter:blur(20px) saturate(1.45);border:1px solid var(--glass-border,rgba(163,36,58,.22));border-radius:26px;padding:20px;margin:0 0 14px;text-align:start;box-shadow:0 14px 34px rgba(33,20,23,.10),inset 0 1px 0 rgba(255,255,255,.45)"><h3 style="margin:0 0 6px;font-size:18px;line-height:1.5;color:var(--sfq-ink,#211417);font-family:var(--sfq-font-heading,inherit)">${title}</h3><div style="color:var(--sfq-text-secondary,#5E4A4F);line-height:1.75;font-size:15px">${desc}</div>${action}</section>`;
const shieldSvg=`<svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="#FFF8F4" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 2.6v5.2c0 4.6-3 8-7 9.7-4-1.7-7-5.1-7-9.7V5.6L12 3z"/><path d="m9 11.6 2.1 2.1L15.4 9.4"/></svg>`;
const hero=(title,sub)=>`<div style="text-align:center;margin:6px 0 22px"><div style="width:88px;height:88px;margin:0 auto 16px;border-radius:50%;display:grid;place-items:center;background:radial-gradient(circle at 32% 26%,#EC6B7E,#A3243A 58%,#7E1428);box-shadow:0 18px 40px rgba(163,36,58,.42),0 0 0 10px rgba(196,50,75,.10),inset 0 2px 6px rgba(255,255,255,.45)">${shieldSvg}</div><h2 style="margin:0 0 8px;font-size:29px;line-height:1.35;color:var(--sfq-ink,#211417);font-family:var(--sfq-font-heading,inherit)">${title}</h2>${sub?`<p style="margin:0 auto;max-width:420px;color:var(--sfq-text-secondary,#5E4A4F);line-height:1.85;font-size:15.5px">${sub}</p>`:""}</div>`;
const glassWrap=(inner)=>`<section class="glass-card" style="background:var(--glass-bg,rgba(255,255,255,.55));backdrop-filter:blur(22px) saturate(1.5);-webkit-backdrop-filter:blur(22px) saturate(1.5);border:1px solid var(--glass-border,rgba(163,36,58,.22));border-radius:30px;padding:24px 20px;box-shadow:0 22px 50px rgba(33,20,23,.14),inset 0 1px 0 rgba(255,255,255,.5)">${inner}</section>`;
function overlay(inner){document.querySelectorAll("[data-totp-overlay]").forEach(x=>x.remove());const o=el(`<div data-totp-overlay="1" style="${css}"><div style="${card}" role="dialog" aria-modal="true">${inner}</div></div>`);document.body.appendChild(o);return o}
let pageContainer=null;
function mountPage(inner){const o=el(`<div data-security-page="1" style="color:var(--sfq-ink,#211417)"><div style="${card}">${inner}</div></div>`);pageContainer.innerHTML="";pageContainer.appendChild(o);window.scrollTo({top:0});const origRemove=o.remove.bind(o);o.remove=()=>{if(location.hash.replace(/^#\/?/,"")==="security")history.back();else origRemove();};return o}
const escT=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function busyBtn(b,on){if(!b)return;b.disabled=!!on;b.style.opacity=on?".6":"";}
/* جهاز موثوق: الجلسة تُحفظ دائماً في localStorage لتبقى بعد إغلاق التطبيق
 * (sessionStorage تُمسح في WebView عند قتل العملية فكان الرمز يُطلب كل ساعة).
 * المدة يفرضها الخادم: remember=30 يوماً، وبدونه 12 ساعة. */
function saveSession(d,remember){if(!d.session)return;try{localStorage.setItem("sfq_totp_session",d.session);localStorage.setItem("sfq_totp_trusted",JSON.stringify({uid:auth.currentUser?.uid||"",trusted:!!remember,until:Date.now()+(remember?30*24:12)*3600*1000}));}catch{}try{sessionStorage.removeItem("sfq_totp_session");}catch{}}
function clearSession(){try{localStorage.removeItem("sfq_totp_session");localStorage.removeItem("sfq_totp_trusted");}catch{}try{sessionStorage.removeItem("sfq_totp_session");}catch{}}
function trustedInfo(){try{const t=JSON.parse(localStorage.getItem("sfq_totp_trusted")||"null");if(!t||t.uid!==(auth.currentUser?.uid||"")||!sess())return null;return t;}catch{return null}}
/* الوضع الافتراضي (أحمد 2026-12-22): دخول سهل بلا أي تحقق إضافي.
 * التحقق بخطوتين والبصمة اختياريان لمن فعّلهما بنفسه فقط، ويُلغيان بحرية.
 * نحفظ آخر حالة معروفة لكل حساب: إن لم يفعّل المستخدم التحقق قط، أو لا
 * نعرف أنه فعّله، فلا بوابة ولا حجب عند تعذر الاتصال بالخادم. */
function known2fa(){try{return localStorage.getItem("saad_2fa_known_"+(auth.currentUser?.uid||""))==="1"}catch{return false}}
function setKnown2fa(on){try{const k="saad_2fa_known_"+(auth.currentUser?.uid||"");if(on)localStorage.setItem(k,"1");else localStorage.removeItem(k);}catch{}}
const deviceLabel=()=>{const ua=navigator.userAgent||"";const m=ua.match(/\(([^)]+)\)/);return (isNativeApp()?"تطبيق SAAD على أندرويد":"متصفح")+(m?` — ${m[1].slice(0,60)}`:"");};
/* تسجيل هذا الجهاز الموثوق لاستقبال طلبات موافقة الدخول بإشعار دفع */
async function registerTrustedDevice(){
  const t=trustedInfo();if(!t?.trusted||t.until<=Date.now()||!isNativeApp())return false;
  try{const fcmToken=await NotificationsBridge.getPushToken();if(!fcmToken)return false;
    await call("/totp/push-approve/register",{fcmToken,deviceLabel:deviceLabel()});return true;}catch{return false}
}
/* شاشة الموافقة على الجهاز الموثوق */
let approvalOpen=false;
async function showApproval(req){
  if(approvalOpen||!req?.id)return;approvalOpen=true;
  const o=overlay(`${hero("طلب دخول جديد","جهاز جديد يطلب الدخول إلى حسابك")}${glassWrap(`<p style="line-height:1.9;text-align:center;margin:0"><b style="font-size:17px">${escT(req.deviceLabel||"جهاز غير معروف")}</b><br><span style="opacity:.75">${escT(req.createdAt?new Date(req.createdAt).toLocaleString("ar-EG"):"")}</span></p><p style="line-height:1.85;text-align:center;color:var(--sfq-text-secondary,#5E4A4F)">وافق فقط إن كنت أنت من يحاول الدخول الآن.<br>إن لم تكن أنت، ارفض فوراً.</p><p id="te" style="color:#B42318;text-align:center"></p><button id="tap-yes" style="${btn}">موافقة على الدخول</button><button id="tap-no" style="${ghost}">رفض</button>`)}`);
  const respond=async(approve,e)=>{const b=e.currentTarget;busyBtn(b,true);
    try{await call("/totp/push-approve/respond",{id:req.id,approve});approvalOpen=false;o.remove();}
    catch(err){o.querySelector("#te").textContent=err.message;busyBtn(b,false);}};
  o.querySelector("#tap-yes").onclick=e=>respond(true,e);
  o.querySelector("#tap-no").onclick=e=>respond(false,e);
}
async function checkPendingApprovals(){
  const t=trustedInfo();if(!t?.trusted||t.until<=Date.now())return;
  try{const d=await call("/totp/push-approve/pending");const req=(d.requests||[])[0];if(req)showApproval(req);}catch{}
}
const b64uToBuf=s=>{s=s.replace(/-/g,"+").replace(/_/g,"/");while(s.length%4)s+="=";const bin=atob(s);const b=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)b[i]=bin.charCodeAt(i);return b.buffer;};
const bufToB64u=b=>{const u=new Uint8Array(b);let bin="";u.forEach(x=>bin+=String.fromCharCode(x));return btoa(bin).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");};
async function passkeyRegister(){
  if(!window.PublicKeyCredential)throw new Error("السمات الحيوية غير مدعومة على هذا الجهاز/المتصفح.");
  const o=await call("/totp/passkey/register/options",{});
  const cred=await navigator.credentials.create({publicKey:{challenge:b64uToBuf(o.challenge),rp:{name:"Safaqat Kitabiya",id:location.hostname},user:{id:b64uToBuf(o.userId),name:o.userName,displayName:o.userName},pubKeyCredParams:[{type:"public-key",alg:-7},{type:"public-key",alg:-257}],authenticatorSelection:{residentKey:"preferred",userVerification:"preferred"},attestation:"none",timeout:120000,excludeCredentials:(o.exclude||[]).map(id=>({type:"public-key",id:b64uToBuf(id)}))}});
  return call("/totp/passkey/register/verify",{clientDataJSON:bufToB64u(cred.response.clientDataJSON),attestationObject:bufToB64u(cred.response.attestationObject)});
}
async function passkeyAuth(remember){
  if(!window.PublicKeyCredential)throw new Error("السمات الحيوية غير مدعومة هنا.");
  const o=await call("/totp/passkey/auth/options",{});
  const mine=o.allow.filter(c=>c.rpId===location.hostname);
  if(!mine.length)throw new Error("السمات الحيوية مسجلة على نطاق آخر؛ استخدم رمز المصادقة.");
  const cred=await navigator.credentials.get({publicKey:{challenge:b64uToBuf(o.challenge),rpId:location.hostname,allowCredentials:mine.map(c=>({type:"public-key",id:b64uToBuf(c.id)})),userVerification:"preferred",timeout:120000}});
  return call("/totp/passkey/auth/verify",{id:bufToB64u(cred.rawId),clientDataJSON:bufToB64u(cred.response.clientDataJSON),authenticatorData:bufToB64u(cred.response.authenticatorData),signature:bufToB64u(cred.response.signature),remember});
}
function downloadCodes(codes){
  const text="أكواد استعادة دار صفقات كتابية\nاحفظها في مكان آمن، كل كود يستخدم مرة واحدة:\n\n"+codes.join("\n")+"\n";
  const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([text],{type:"text/plain;charset=utf-8"}));a.download="safaqat-recovery-codes.txt";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),4000);
}
async function copyText(t){try{await navigator.clipboard.writeText(t);return true}catch{const a=document.createElement("textarea");a.value=t;a.style.position="fixed";a.style.opacity="0";document.body.appendChild(a);a.select();let ok=false;try{ok=document.execCommand("copy")}catch{}a.remove();return ok}}
function authenticatorApps(){const ua=navigator.userAgent||"";const ios=/iPhone|iPad|iPod/i.test(ua);const android=/Android/i.test(ua);const samsung=/SM-|Galaxy|Samsung/i.test(ua);
 const apps=[];
 if(samsung)apps.push(["Samsung Pass — Galaxy Store","https://galaxystore.samsung.com/detail/com.samsung.android.samsungpass"]);
 if(android)apps.push(["Google Authenticator — Google Play","https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2"],["Microsoft Authenticator — Google Play","https://play.google.com/store/apps/details?id=com.azure.authenticator"]);
 if(ios)apps.push(["Google Authenticator — App Store","https://apps.apple.com/app/google-authenticator/id388497605"],["Microsoft Authenticator — App Store","https://apps.apple.com/app/microsoft-authenticator/id983156458"],["Apple Passwords — App Store","https://apps.apple.com/app/passwords/id6473799789"]);
 if(!apps.length)apps.push(["Google Authenticator — Google Play","https://play.google.com/store/apps/details?id=com.google.android.apps.authenticator2"],["Google Authenticator — App Store","https://apps.apple.com/app/google-authenticator/id388497605"],["Microsoft Authenticator","https://www.microsoft.com/security/mobile-authenticator-app"]);
 return apps.map(([n,u])=>`<a href="${u}" target="_blank" rel="noopener" style="display:block;padding:10px 12px;border:1.5px solid var(--sfq-text-muted,#7A6268);background:var(--sfq-surface,#fff);border-radius:16px;text-align:center;color:var(--sfq-ink,#211417);text-decoration:none;font-weight:700">${n}</a>`).join("");}
function codesView(o,codes,title){codes=Array.isArray(codes)?codes:[];
  o.firstElementChild.innerHTML=`${hero(escT(title),"احفظ أكواد الاستعادة في مكان آمن، لن تظهر مجدداً")}${glassWrap(`<pre dir="ltr" style="background:var(--sfq-bg-alt,#F4ECE4);color:var(--sfq-ink,#211417);padding:18px;border-radius:18px;text-align:center;font-size:16px;line-height:2;letter-spacing:1px;margin:0">${codes.map(escT).join("\n")}</pre><button id="tdl" style="${btn}">تنزيل الأكواد ملفاً</button><button id="tx" style="${ghost}">حفظتها</button>`)}`;
  o.querySelector("#tdl").onclick=()=>downloadCodes(codes);o.querySelector("#tx").onclick=()=>panel();
}
async function gate(){
  if(!auth.currentUser)return true;
  let s;try{s=await call("/totp/status");setKnown2fa(!!s.enabled)}catch{if(!known2fa())return true;const o=overlay(`${hero("التحقق بخطوتين","تعذر التحقق من حالة الحماية، فلا يمكن فتح الحساب الآن.")}${glassWrap(`<button id="tr" style="${btn};margin-top:0">حاول مجدداً</button><button id="tlo" style="${ghost}">تسجيل الخروج</button>`)}`);o.querySelector("#tr").onclick=()=>gate();o.querySelector("#tlo").onclick=async()=>{clearSession();await logoutUser().catch(()=>{});o.remove();};return false}
  if(!s.enabled||s.verified)return true;
  const o=overlay(`${hero("التحقق بخطوتين","أدخل رمز تطبيق المصادقة أو كوداً احتياطياً أو رمز البريد.")}${glassWrap(`<input id="tc" inputmode="numeric" autocomplete="one-time-code" style="${inp}" placeholder="••••••"><label style="display:flex;gap:12px;align-items:center;background:rgba(196,50,75,.07);border:1px solid rgba(196,50,75,.20);border-radius:18px;padding:14px;cursor:pointer"><input type="checkbox" id="trem" checked style="width:24px;height:24px;flex:0 0 auto;accent-color:#A3243A"> <span><b>تذكّر هذا الجهاز 30 يوماً (جهاز موثوق)</b><br><small style="opacity:.75">لن نطلب الرمز مجدداً على هذا الجهاز طوال هذه المدة. ألغِ التحديد إن كان جهازاً مشتركاً.</small></span></label><p id="te" style="color:#B42318;text-align:center;min-height:1.2em"></p><button id="tv" style="${btn}">تحقق ومتابعة</button>${s.passkeys?`<button id="tpk" style="${ghost}">التحقق بالسمات الحيوية</button>`:""}<button id="tpa" style="${ghost}">اطلب موافقة جهازي الموثوق</button><button id="tem" style="${ghost}">أرسل رمزاً إلى بريدي</button><button id="tlo" style="${ghost}">تسجيل الخروج</button>`)}`);o.querySelector("#tlo").onclick=async()=>{clearSession();await logoutUser().catch(()=>{});o.remove();};
  const rem=()=>o.querySelector("#trem").checked;
  o.querySelector("#tv").onclick=async e=>{const b=e.currentTarget;busyBtn(b,true);try{const d=await call("/totp/verify",{code:o.querySelector("#tc").value,remember:rem()});saveSession(d,rem());registerTrustedDevice();o.remove()}catch(err){o.querySelector("#te").textContent=err.message;busyBtn(b,false)}};
  o.querySelector("#tem").onclick=async e=>{const b=e.currentTarget;busyBtn(b,true);try{const d=await call("/totp/email/send",{});o.querySelector("#te").style.color="#166534";o.querySelector("#te").textContent=d.message;}catch(err){o.querySelector("#te").textContent=err.message}finally{busyBtn(b,false)}};
  o.querySelector("#tpa").onclick=async e=>{const b=e.currentTarget;busyBtn(b,true);const msg=o.querySelector("#te");
    try{const d=await call("/totp/push-approve/request",{deviceLabel:deviceLabel(),remember:rem()});
      msg.style.color="#166534";msg.textContent="أُرسل الطلب إلى جهازك الموثوق؛ وافق من الإشعار هناك…";
      const deadline=Date.now()+120000;
      const poll=async()=>{if(!document.body.contains(o))return;
        try{const st=await call("/totp/push-approve/status",{id:d.id});
          if(st.status==="approved"&&st.session){saveSession(st,rem());o.remove();return;}
          if(st.status==="denied"){msg.style.color="#B42318";msg.textContent="رُفض الطلب من جهازك الموثوق.";busyBtn(b,false);return;}
          if(st.status==="expired"||Date.now()>deadline){msg.style.color="#B42318";msg.textContent="انتهت مهلة الموافقة؛ حاول مجدداً أو أدخل الرمز.";busyBtn(b,false);return;}
        }catch{}
        setTimeout(poll,3000);};
      setTimeout(poll,3000);
    }catch(err){msg.style.color="#B42318";msg.textContent=/404|غير موجود/.test(err.message)?"موافقة الجهاز الموثوق غير مفعّلة على الخادم بعد؛ أدخل الرمز.":err.message;busyBtn(b,false);}};
  const pk=o.querySelector("#tpk");if(pk)pk.onclick=async e=>{const b=e.currentTarget;busyBtn(b,true);try{const d=await passkeyAuth(rem());saveSession(d,rem());registerTrustedDevice();o.remove()}catch(err){o.querySelector("#te").textContent=err.message;busyBtn(b,false)}};
  return true;
}
const head=(title)=>`<div style="display:flex;align-items:center;gap:12px;margin-bottom:6px"><button id="tx" aria-label="رجوع" style="flex:0 0 auto;background:var(--sfq-surface,#fff);border:1.5px solid var(--sfq-text-muted,#7A6268);border-radius:999px;width:44px;height:44px;display:grid;place-items:center;cursor:pointer;color:var(--sfq-ink,#211417)"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg></button><h2 style="margin:0;font-size:26px;line-height:1.4;color:var(--sfq-ink,#211417);font-family:var(--sfq-font-heading,inherit)">${title}</h2></div>`;
async function panel(container){
  if(container)pageContainer=container;
  if(!pageContainer||location.hash.replace(/^#\/?/,"")!=="security"){location.hash="security";return;}
  let role="";try{role=localStorage.getItem("saad_profile_role")||"";}catch{}
  if(role&&role!=="owner")return;
  if(!auth.currentUser){const o=mountPage(`${head("الإعدادات والأمان")}<p>سجل الدخول أولاً.</p>`);o.querySelector("#tx").onclick=()=>o.remove();return}
  const s=await call("/totp/status").catch(e=>({error:e.message}));
  if(s.error){const o=mountPage(`${head("الإعدادات والأمان")}<p>${escT(s.error)}</p><button id="tr" style="${btn}">حاول مجدداً</button>`);o.querySelector("#tx").onclick=()=>o.remove();o.querySelector("#tr").onclick=()=>panel();return}
  const email=auth.currentUser.email||s.email||"";
  const isGoogle=(auth.currentUser.providerData||[]).some(p=>p.providerId==="google.com");
  const bioOn=await isBiometricLockEnabled({prefs:Store.prefs,hasCredential:(sc)=>Biometrics.hasCredential(sc)});
  const bioSup=await Biometrics.isSupported().catch(()=>false);
  const native=isNativeApp();
  const o=mountPage(`${head("الإعدادات والأمان")}
   <p style="color:var(--sfq-text-secondary,#5E4A4F);margin:4px 0 18px;line-height:1.7">الوضع الافتراضي: دخول سهل بحساب Google أو بريدك، بلا أي تحقق إضافي. الحماية الإضافية اختيارية تماماً: فعّلها إن أردت، وألغها متى شئت.</p>
   ${(s.enabled||bioOn)?sec("إلغاء كل التحقق الإضافي","يرجع حسابك للوضع الافتراضي السهل: لا رمز مصادقة ولا قفل بصمة عند الدخول.",`<button id="se-easy" style="${btn}">إلغاء التحقق بخطوتين والبصمة</button>`):sec("الوضع الافتراضي السهل","حسابك الآن بلا تحقق إضافي، وهذا هو الافتراضي. لا حاجة لأي إجراء.","")}
   ${sec("البريد الإلكتروني",`<span dir="ltr" style="overflow-wrap:anywhere">${escT(email)}</span>`,`<button id="se-mail" style="${ghost}">تغيير البريد الإلكتروني</button>`)}
   ${sec("كلمة المرور",isGoogle?"حساب Google: تُدار كلمة المرور عند Google":"رابط إعادة تعيين إلى بريدك",`<button id="se-pass" style="${ghost}">${isGoogle?"إدارة كلمة المرور عند Google":"إعادة تعيين كلمة المرور"}</button>`)}
   ${sec("تطبيق المصادقة",s.totpEnabled?"مفعّل":"غير مفعّل",`<button id="se-totp" style="${ghost}">${s.totpEnabled?"إدارة تطبيق المصادقة":"ربط تطبيق المصادقة"}</button>`)}
   ${s.enabled?(()=>{const t=trustedInfo();const trusted=t&&t.trusted&&t.until>Date.now();return sec("هذا الجهاز",trusted?`جهاز موثوق حتى ${new Date(t.until).toLocaleDateString("ar-EG")} — لن يُطلب رمز التحقق بخطوتين على هذا الجهاز قبل ذلك.`:"هذا الجهاز غير موثوق بعد؛ عند طلب الرمز القادم اترك «تذكّر هذا الجهاز» مفعّلاً ولن يُطلب مجدداً 30 يوماً.",trusted?`<button id="se-untrust" style="${ghost}">إلغاء ثقة هذا الجهاز</button>`:"");})():""}
   ${sec("السمات الحيوية وقفل التطبيق",`${bioOn?"مفعّل: بصمة الإصبع أو الوجه عند فتح التطبيق":bioSup?"غير مفعّل: فعّله ليطلب بصمتك أو وجهك عند فتح التطبيق":"غير مدعومة على هذا الجهاز"}${s.passkeys?`<div>${s.passkeys} مفتاح مرور مسجل للتحقق بخطوتين</div>`:""}`,`<button id="se-bio" ${bioSup?"":"disabled"} style="${bioOn?ghost:btn};${bioSup?"":"opacity:.45;cursor:not-allowed"}">${bioOn?"تعطيل السمات الحيوية":"تفعيل السمات الحيوية"}</button>`)}
   ${native?"":sec("مفتاح مرور للتحقق بخطوتين","يُسجَّل على هذا المتصفح",`<button id="se-pk" style="${ghost}">إضافة مفتاح مرور</button>`)}
   ${sec("رمز البريد الاحتياطي","لا يلزم بريد احتياطي؛ يُرسل الرمز إلى بريد حسابك نفسه عند فقدان تطبيق المصادقة",`<button id="se-em" style="${ghost}">إرسال رمز إلى بريدي</button>`)}
   ${sec("أكواد الاستعادة",`متبقي ${s.backupRemaining||0}`,`<button id="se-rec" ${s.enabled?"":"disabled"} style="${ghost};${s.enabled?"":"opacity:.45;cursor:not-allowed"}">${s.enabled?"تجديد وتنزيل أكواد الاستعادة":"يُفعَّل بعد المصادقة"}</button>`)}
   <p id="te" style="color:#B42318"></p>`);
  const err=(m,ok)=>{const e=o.querySelector("#te");e.textContent=m;e.style.color=ok?"#166534":"#B42318";};
  o.querySelector("#tx").onclick=()=>o.remove();
  const easy=o.querySelector("#se-easy");if(easy)easy.onclick=async e=>{const b=e.currentTarget;busyBtn(b,true);
    try{
      if(bioOn){const r=await setUnifiedBiometricLock(false,{updatePrefs:updatePreferences,userLabel:email||"قارئ ص"});if(!r.ok)throw new Error(r.message||"تعذر تعطيل البصمة");}
      if(s.totpEnabled||s.enabled){
        try{await call("/totp/disable",{code:"",confirmDisable:true});}
        catch(ex1){
          /* جسر قديم يشترط الرمز: اطلبه مرة أخيرة فقط، بلا بصمة فوقه */
          busyBtn(b,false);
          askCode("أدخل رمز المصادقة مرة أخيرة للإلغاء",async code=>{await call("/totp/disable",{code});clearSession();setKnown2fa(false);codesView(o,[],"رجع حسابك للوضع الافتراضي السهل");});
          return;
        }
      }
      clearSession();setKnown2fa(false);
      err("تم: حسابك الآن بالوضع الافتراضي السهل، بلا تحقق إضافي.",true);setTimeout(panel,800);
    }catch(ex){err(ex.message||String(ex));busyBtn(b,false);}
  };
  const untrust=o.querySelector("#se-untrust");if(untrust)untrust.onclick=()=>{clearSession();err("أُلغيت ثقة هذا الجهاز؛ سيُطلب رمز التحقق بخطوتين عند فتح الحساب.",true);setTimeout(()=>gate(),600);};
  o.querySelector("#se-bio").onclick=async e=>{
    const b=e.currentTarget;
    busyBtn(b,true);
    try{
      const res=await setUnifiedBiometricLock(!bioOn,{updatePrefs:updatePreferences,userLabel:email||"قارئ ص"});
      err(res.message,res.ok);
      if(res.ok)setTimeout(panel,700);
      else busyBtn(b,false);
    }catch(ex){err("لم يكتمل التحقق بالسمات الحيوية: "+(ex.message||ex));busyBtn(b,false);}
  };
  o.querySelector("#se-pass").onclick=async e=>{
    const b=e.currentTarget;busyBtn(b,true);
    try{
      const gateRes=await requireFatefulActionGate({
        action:"change_password",
        title:"تأكيد الهوية لتغيير كلمة المرور",
        reason:"تحقق من هويتك قبل إعادة تعيين أو إدارة كلمة المرور.",
        biometricEnabled:bioOn,
        user:auth.currentUser,
        reauthenticate:(opts)=>reauthenticateAccountOwner(opts)
      });
      if(!gateRes.ok){err(gateRes.message,false);return;}
      if(isGoogle){window.open("https://myaccount.google.com/signinoptions/password","_blank","noopener");return;}
      const m=await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js");
      await m.sendPasswordResetEmail(auth,email);
      err("أُرسل رابط إعادة تعيين كلمة المرور إلى بريدك.",true);
    }catch(ex){err(ex.message);}finally{busyBtn(b,false);}
  };
  o.querySelector("#se-mail").onclick=()=>{
    o.firstElementChild.innerHTML=`${head("تغيير البريد الإلكتروني")}<p>سنرسل رابط تأكيد إلى البريد الجديد، ولا يتغير بريدك حتى تؤكده من هناك.</p><input id="tmail" type="email" dir="ltr" style="${inp};letter-spacing:0;font-size:16px" placeholder="name@example.com"><p id="te" style="color:#B42318"></p><button id="tv" style="${btn}">إرسال رابط التأكيد</button>`;
    o.querySelector("#tx").onclick=()=>panel();
    o.querySelector("#tv").onclick=async e=>{const b=e.currentTarget;const ne=o.querySelector("#tmail").value.trim();if(!ne){o.querySelector("#te").textContent="اكتب البريد الجديد أولاً.";return;}busyBtn(b,true);
      try{
        const gateRes=await requireFatefulActionGate({
          action:"change_email",
          title:"تأكيد الهوية لتغيير البريد",
          reason:"تحقق من هويتك قبل إرسال رابط تغيير البريد الإلكتروني.",
          biometricEnabled:bioOn,
          user:auth.currentUser,
          reauthenticate:(opts)=>reauthenticateAccountOwner(opts)
        });
        if(!gateRes.ok){o.querySelector("#te").style.color="#B42318";o.querySelector("#te").textContent=gateRes.message;return;}
        const m=await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js");
        await m.verifyBeforeUpdateEmail(auth.currentUser,ne);
        o.querySelector("#te").style.color="#166534";o.querySelector("#te").textContent="أُرسل رابط تأكيد إلى البريد الجديد؛ أكّده ليتم التغيير.";
      }catch(ex){o.querySelector("#te").textContent=ex.code==="auth/requires-recent-login"?"يلزم تسجيل الدخول من جديد ثم إعادة المحاولة.":"تعذر تغيير البريد: "+ex.message;}finally{busyBtn(b,false)}
    };
  };
  const pk=o.querySelector("#se-pk");if(pk)pk.onclick=async()=>{try{const d=await passkeyRegister();saveSession(d,false);err("سُجّل مفتاح المرور.",true);setTimeout(panel,700);}catch(e){err(e.message);}};
  o.querySelector("#se-em").onclick=async e=>{
    const b=e.currentTarget;
    busyBtn(b,true);
    try{
      const d=await call("/totp/email/send",{});
      o.firstElementChild.innerHTML=`${head("رمز البريد الاحتياطي")}<p>${escT(d.message||"أُرسل الرمز إلى بريد حسابك.")}</p><p style="opacity:.75">أدخل الرمز هنا للتأكد أنه وصلك ويعمل:</p><input id="tc" inputmode="numeric" autocomplete="one-time-code" style="${inp}" placeholder="••••••"><p id="te" style="color:#B42318"></p><button id="tv" style="${btn}">تحقق من الرمز</button>`;
      o.querySelector("#tx").onclick=()=>panel();
      o.querySelector("#tv").onclick=async ev=>{const vb=ev.currentTarget;busyBtn(vb,true);try{const v=await call("/totp/verify",{code:o.querySelector("#tc").value});saveSession(v,false);o.querySelector("#te").style.color="#166534";o.querySelector("#te").textContent="الرمز صحيح ويعمل.";}catch(ex){o.querySelector("#te").textContent=ex.message;}finally{busyBtn(vb,false);}};
    }catch(ex){err(ex.message);busyBtn(b,false);}
  };
  const askCode=async(title,fn)=>{
    o.firstElementChild.innerHTML=`${head(title)}<input id="tc" style="${inp}" placeholder="رمز أو كود احتياطي"><p id="te" style="color:#B42318"></p><button id="tv" style="${btn}">تأكيد</button>`;
    o.querySelector("#tx").onclick=()=>panel();
    o.querySelector("#tv").onclick=async ev=>{const vb=ev.currentTarget;busyBtn(vb,true);try{await fn(o.querySelector("#tc").value);}catch(e){o.querySelector("#te").textContent=e.message;busyBtn(vb,false);}};
  };
  o.querySelector("#se-rec").onclick=async e=>{
    const rb=e.currentTarget;
    if(bioOn){
      busyBtn(rb,true);
      const gateRes=await requireFatefulActionGate({
        action:"regenerate_recovery_codes",
        title:"تأكيد الهوية لتجديد الأكواد",
        reason:"تحقق ببصمتك أو وجهك قبل تجديد أكواد الاستعادة.",
        biometricEnabled:true,
        user:auth.currentUser
      });
      busyBtn(rb,false);
      if(!gateRes.ok){err(gateRes.message,false);return;}
    }
    askCode("أكواد استعادة جديدة",async code=>{const c=await call("/totp/backup/regenerate",{code});codesView(o,c.backupCodes,"أكواد استعادة جديدة");});
  };
  o.querySelector("#se-totp").onclick=async e=>{
    const tb=e.currentTarget;
    if(s.totpEnabled){
      if(bioOn){
        busyBtn(tb,true);
        const gateRes=await requireFatefulActionGate({
          action:"disable_totp",
          title:"تأكيد الهوية لتعطيل المصادقة",
          reason:"تحقق ببصمتك أو وجهك قبل تعطيل تطبيق المصادقة.",
          biometricEnabled:true,
          user:auth.currentUser
        });
        busyBtn(tb,false);
        if(!gateRes.ok){err(gateRes.message,false);return;}
      }
      askCode("تعطيل تطبيق المصادقة",async code=>{await call("/totp/disable",{code});clearSession();setKnown2fa(false);codesView(o,[],"عُطّلت المصادقة الثنائية");});return;
    }
    busyBtn(tb,true);
    const d=await call("/totp/enroll/start",{}).catch(ex=>({error:ex.message}));
    busyBtn(tb,false);
    if(d.error){err(d.error);return;}
    if(!d.otpauth||!d.secretFormatted){err("تعذر بدء ربط المصادقة، حاول مجدداً.");return;}
    o.firstElementChild.innerHTML=`${head("اربط تطبيق المصادقة")}<p>اضغط فتح التطبيق، أو امسح الرمز، أو انسخ المفتاح والصقه في تطبيق المصادقة:</p><div style="text-align:center">${qrSvg(d.otpauth)}</div><p dir="ltr" style="word-break:break-all;background:var(--sfq-bg-alt,#F4ECE4);color:var(--sfq-ink,#211417);padding:12px;border-radius:12px;font-weight:700;text-align:center">${escT(d.secretFormatted)}</p><button id="tcopy" style="${btn}">نسخ المفتاح</button><a href="${escT(d.otpauth)}" style="display:block;text-align:center;background:#A3243A;color:#fff;border-radius:999px;padding:12px 20px;font-weight:700;text-decoration:none;margin-top:8px">فتح في تطبيق المصادقة على هذا الجهاز</a><p style="margin:14px 0 8px;font-weight:700">ليس عندك تطبيق مصادقة؟ اختر المناسب لجهازك:</p><div style="display:grid;gap:8px">${authenticatorApps()}</div><input id="tc" inputmode="numeric" autocomplete="one-time-code" style="${inp}" placeholder="رمز 6 أرقام"><p id="te" style="color:#B42318"></p><button id="tv" style="${btn}">تأكيد وتفعيل</button>`;
    o.querySelector("#tx").onclick=()=>panel();
    o.querySelector("#tcopy").onclick=async ev=>{const cb=ev.currentTarget;const ok=await copyText((d.secret||d.secretFormatted||"").replace(/\s+/g,""));cb.textContent=ok?"تم نسخ المفتاح":"تعذر النسخ — انسخه يدوياً";};
    o.querySelector("#tv").onclick=async ev=>{const vb=ev.currentTarget;busyBtn(vb,true);try{const c=await call("/totp/enroll/confirm",{code:o.querySelector("#tc").value});saveSession(c,false);codesView(o,c.backupCodes,"تم التفعيل");}catch(ex){o.querySelector("#te").textContent=ex.message;busyBtn(vb,false);}};
  };
}
/* لا اقتراح بصمة ولا إلحاح: الحماية اختيارية من صفحة الأمان فقط. */
async function suggestBiometrics(){}
function boot(){
  window.SaadSecurityPanel=()=>{location.hash="security";};
  window.SaadSecurityPage=(container)=>panel(container);
  document.addEventListener("click",e=>{const t=e.target.closest&&e.target.closest("[data-open-security]");if(t){e.preventDefault();location.hash="security";}});
  window.addEventListener("saad:login-approve",()=>checkPendingApprovals());
  let last="",retryAt=0;setInterval(async()=>{const uid=auth.currentUser?.uid||"";if(!uid){last="";document.querySelectorAll("[data-totp-overlay]").forEach(x=>x.remove());pageContainer=null;return;}if(uid!==last||(retryAt&&Date.now()>retryAt)){last=uid;retryAt=0;const ok=await gate();if(!ok)retryAt=Date.now()+30000;else{suggestBiometrics();registerTrustedDevice();checkPendingApprovals();}}},2500);
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot);else boot();
