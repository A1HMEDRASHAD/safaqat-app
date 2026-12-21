import { auth } from "./firebase-config.js";

import { qrSvg } from "./qr-local.js";
const API="https://api.safaqatkitabiya.com";
const sess=()=>localStorage.getItem("sfq_totp_session")||sessionStorage.getItem("sfq_totp_session")||"";
async function token(){try{return auth.currentUser?await auth.currentUser.getIdToken():null}catch{return null}}
async function call(path,body){const t=await token();if(!t)throw new Error("سجل الدخول أولاً");const r=await fetch(API+path,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+t,"Content-Type":"application/json","X-Totp-Session":sess()},body:body?JSON.stringify(body):undefined});const d=await r.json().catch(()=>({}));if(!r.ok||d.ok===false)throw new Error(d.message||"تعذر الاتصال");return d}
function el(html){const d=document.createElement("div");d.innerHTML=html;return d.firstElementChild}
const css=`position:fixed;inset:0;z-index:99999;background:rgba(20,10,12,.72);display:flex;align-items:center;justify-content:center;padding:16px`;
const card=`background:var(--surface,#fff);color:var(--text,#211417);border-radius:22px;padding:24px;max-width:460px;width:100%;max-height:92dvh;overflow:auto;box-shadow:0 24px 60px rgba(0,0,0,.35);font-family:inherit`;
const btn=`background:#A3243A;color:#fff;border:0;border-radius:999px;padding:12px 20px;font-weight:700;cursor:pointer;width:100%;margin-top:8px`;
const ghost=`${btn};background:transparent;color:inherit;border:1.5px solid #d8c8cc`;
const inp=`width:100%;box-sizing:border-box;padding:13px;border-radius:14px;border:1.5px solid #d8c8cc;text-align:center;font-size:20px;letter-spacing:4px;margin:12px 0`;
const row=`display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 4px;border-bottom:1px solid #f0e2e5;text-align:start`;
function overlay(inner){document.querySelectorAll("[data-totp-overlay]").forEach(x=>x.remove());const o=el(`<div data-totp-overlay="1" style="${css}"><div style="${card}" role="dialog" aria-modal="true">${inner}</div></div>`);document.body.appendChild(o);return o}
const escT=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function busyBtn(b,on){if(!b)return;b.disabled=!!on;b.style.opacity=on?".6":"";}
function saveSession(d,remember){if(!d.session)return;if(remember){localStorage.setItem("sfq_totp_session",d.session);sessionStorage.removeItem("sfq_totp_session");}else{sessionStorage.setItem("sfq_totp_session",d.session);localStorage.removeItem("sfq_totp_session");}}
const b64uToBuf=s=>{s=s.replace(/-/g,"+").replace(/_/g,"/");while(s.length%4)s+="=";const bin=atob(s);const b=new Uint8Array(bin.length);for(let i=0;i<bin.length;i++)b[i]=bin.charCodeAt(i);return b.buffer;};
const bufToB64u=b=>{const u=new Uint8Array(b);let bin="";u.forEach(x=>bin+=String.fromCharCode(x));return btoa(bin).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");};
async function passkeyRegister(){
  if(!window.PublicKeyCredential)throw new Error("مفاتيح المرور غير مدعومة على هذا الجهاز/المتصفح.");
  const o=await call("/totp/passkey/register/options",{});
  const cred=await navigator.credentials.create({publicKey:{challenge:b64uToBuf(o.challenge),rp:{name:"Safaqat Kitabiya",id:location.hostname},user:{id:b64uToBuf(o.userId),name:o.userName,displayName:o.userName},pubKeyCredParams:[{type:"public-key",alg:-7},{type:"public-key",alg:-257}],authenticatorSelection:{residentKey:"preferred",userVerification:"preferred"},attestation:"none",timeout:120000,excludeCredentials:(o.exclude||[]).map(id=>({type:"public-key",id:b64uToBuf(id)}))}});
  return call("/totp/passkey/register/verify",{clientDataJSON:bufToB64u(cred.response.clientDataJSON),attestationObject:bufToB64u(cred.response.attestationObject)});
}
async function passkeyAuth(remember){
  if(!window.PublicKeyCredential)throw new Error("مفاتيح المرور غير مدعومة هنا.");
  const o=await call("/totp/passkey/auth/options",{});
  const mine=o.allow.filter(c=>c.rpId===location.hostname);
  if(!mine.length)throw new Error("مفتاح المرور مسجل على نطاق آخر؛ استخدم رمز المصادقة.");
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
 return apps.map(([n,u])=>`<a href="${u}" target="_blank" rel="noopener" style="display:block;padding:10px 12px;border:1.5px solid #d8c8cc;border-radius:999px;text-align:center;color:inherit;text-decoration:none;font-weight:700">${n}</a>`).join("");}
function codesView(o,codes,title){codes=Array.isArray(codes)?codes:[];
  o.firstElementChild.innerHTML=`<h2>${title}</h2><p>احفظ أكواد الاستعادة في مكان آمن، لن تظهر مجدداً:</p><pre dir="ltr" style="background:#f7eef0;padding:14px;border-radius:12px">${codes.join("\n")}</pre><button id="tdl" style="${btn}">تنزيل الأكواد ملفاً</button><button id="tx" style="${ghost}">حفظتها</button>`;
  o.querySelector("#tdl").onclick=()=>downloadCodes(codes);o.querySelector("#tx").onclick=()=>o.remove();
}
async function gate(){
  if(!auth.currentUser)return true;
  let s;try{s=await call("/totp/status")}catch{return false}
  if(!s.enabled||s.verified)return true;
  const o=overlay(`<h2>التحقق بخطوتين</h2><p>أدخل رمز تطبيق المصادقة أو كوداً احتياطياً أو رمز البريد.</p><input id="tc" inputmode="numeric" autocomplete="one-time-code" style="${inp}" placeholder="••••••"><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="trem"> تذكّر هذا الجهاز 30 يوماً (جهاز موثوق)</label><p id="te" style="color:#B42318"></p><button id="tv" style="${btn}">تحقق</button>${s.passkeys?`<button id="tpk" style="${ghost}">التحقق بمفتاح مرور / بصمة</button>`:""}<button id="tem" style="${ghost}">أرسل رمزاً إلى بريدي</button>`);
  const rem=()=>o.querySelector("#trem").checked;
  o.querySelector("#tv").onclick=async e=>{busyBtn(e.currentTarget,true);try{const d=await call("/totp/verify",{code:o.querySelector("#tc").value,remember:rem()});saveSession(d,rem());o.remove()}catch(err){o.querySelector("#te").textContent=err.message;busyBtn(e.currentTarget,false)}};
  o.querySelector("#tem").onclick=async e=>{busyBtn(e.currentTarget,true);try{const d=await call("/totp/email/send",{});o.querySelector("#te").style.color="#166534";o.querySelector("#te").textContent=d.message;}catch(err){o.querySelector("#te").textContent=err.message}finally{busyBtn(e.currentTarget,false)}};
  const pk=o.querySelector("#tpk");if(pk)pk.onclick=async e=>{busyBtn(e.currentTarget,true);try{const d=await passkeyAuth(rem());saveSession(d,rem());o.remove()}catch(err){o.querySelector("#te").textContent=err.message;busyBtn(e.currentTarget,false)}};
  return true;
}
async function panel(){
  const role=localStorage.getItem("saad_profile_role");if(role&&role!=="owner")return;
  if(!auth.currentUser){const o=overlay(`<h2>الإعدادات والأمان</h2><p>سجل الدخول أولاً.</p><button id="tx" style="${ghost}">إغلاق</button>`);o.querySelector("#tx").onclick=()=>o.remove();return}
  const s=await call("/totp/status").catch(e=>({error:e.message}));
  if(s.error){const o=overlay(`<h2>الإعدادات والأمان</h2><p>${escT(s.error)}</p><button id="tx" style="${ghost}">إغلاق</button>`);o.querySelector("#tx").onclick=()=>o.remove();return}
  const email=auth.currentUser.email||s.email||"";
  const isGoogle=(auth.currentUser.providerData||[]).some(p=>p.providerId==="google.com");
  const o=overlay(`<h2 style="margin-top:0">الإعدادات والأمان</h2>
   <div style="${row}"><div><b>البريد الإلكتروني</b><div dir="ltr" style="opacity:.75">${escT(email)}</div></div><button id="se-mail" style="${ghost};width:auto;margin:0">تغيير</button></div>
   <div style="${row}"><div><b>كلمة المرور</b><div style="opacity:.75">${isGoogle?"حساب Google: تُدار كلمة المرور عند Google":"رابط إعادة تعيين إلى بريدك"}</div></div><button id="se-pass" style="${ghost};width:auto;margin:0">${isGoogle?"إدارة عند Google":"إعادة تعيين"}</button></div>
   <div style="${row}"><div><b>تطبيق المصادقة</b><div style="opacity:.75">${s.totpEnabled?"مفعّل":"غير مفعّل"}</div></div><button id="se-totp" style="${ghost};width:auto;margin:0">${s.totpEnabled?"إدارة":"ربط"}</button></div>
   <div style="${row}"><div><b>مفتاح مرور / بصمة</b><div style="opacity:.75">${s.passkeys?s.passkeys+" مفتاح مسجل":"غير مسجل"}</div></div><button id="se-pk" style="${ghost};width:auto;margin:0">إضافة</button></div>
   <div style="${row}"><div><b>رمز البريد الاحتياطي</b><div style="opacity:.75">عند فقدان تطبيق المصادقة</div></div><button id="se-em" style="${ghost};width:auto;margin:0">إرسال رمز</button></div>
   <div style="${row}"><div><b>البصمة وقفل التطبيق</b><div style="opacity:.75">من إعدادات SAAD على جهازك</div></div></div>
   <div style="${row}"><div><b>أكواد الاستعادة</b><div style="opacity:.75">متبقي ${s.backupRemaining||0}</div></div><button id="se-rec" ${s.enabled?"":"disabled"} style="${ghost};width:auto;margin:0;${s.enabled?"":"opacity:.45;cursor:not-allowed"}">${s.enabled?"تجديد وتنزيل":"يُفعَّل بعد المصادقة"}</button></div>
   <p id="te" style="color:#B42318"></p><button id="tx" style="${ghost}">إغلاق</button>`);
  const err=m=>{o.querySelector("#te").textContent=m;};
  o.querySelector("#tx").onclick=()=>o.remove();
  o.querySelector("#se-pass").onclick=async()=>{
    if(isGoogle){window.open("https://myaccount.google.com/signinoptions/password","_blank","noopener");return;}
    try{const m=await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js");await m.sendPasswordResetEmail(auth,email);err("أُرسل رابط إعادة تعيين كلمة المرور إلى بريدك.");o.querySelector("#te").style.color="#166534";}catch(e){err(e.message);}
  };
  o.querySelector("#se-mail").onclick=()=>{
    o.firstElementChild.innerHTML=`<h2>تغيير البريد الإلكتروني</h2><p>سنرسل رابط تأكيد إلى البريد الجديد.</p><input id="tmail" type="email" dir="ltr" style="${inp};letter-spacing:0;font-size:16px" placeholder="name@example.com"><p id="te" style="color:#B42318"></p><button id="tv" style="${btn}">إرسال رابط التأكيد</button><button id="tx" style="${ghost}">إلغاء</button>`;
    o.querySelector("#tx").onclick=()=>o.remove();
    o.querySelector("#tv").onclick=async e=>{const ne=o.querySelector("#tmail").value.trim();if(!ne){o.querySelector("#te").textContent="اكتب البريد الجديد أولاً.";return;}busyBtn(e.currentTarget,true);
      try{const m=await import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js");
        if(m.verifyBeforeUpdateEmail)await m.verifyBeforeUpdateEmail(auth.currentUser,ne);else await m.updateEmail(auth.currentUser,ne);
        o.querySelector("#te").style.color="#166534";o.querySelector("#te").textContent="أُرسل رابط تأكيد إلى البريد الجديد؛ أكّده ليتم التغيير.";
      }catch(err){o.querySelector("#te").textContent="تعذر تغيير البريد: "+err.message+" (قد يلزم تسجيل دخول حديث)";}finally{busyBtn(e.currentTarget,false)}
    };
  };
  o.querySelector("#se-pk").onclick=async()=>{try{const d=await passkeyRegister();saveSession(d,false);err("سُجّل مفتاح المرور.");o.querySelector("#te").style.color="#166534";}catch(e){err(e.message);}};
  o.querySelector("#se-em").onclick=async()=>{try{const d=await call("/totp/email/send",{});err(d.message);o.querySelector("#te").style.color="#166534";}catch(e){err(e.message);}};
  const askCode=async(title,fn)=>{
    o.firstElementChild.innerHTML=`<h2>${title}</h2><input id="tc" style="${inp}" placeholder="رمز أو كود احتياطي"><p id="te" style="color:#B42318"></p><button id="tv" style="${btn}">تأكيد</button><button id="tx" style="${ghost}">إلغاء</button>`;
    o.querySelector("#tx").onclick=()=>o.remove();
    o.querySelector("#tv").onclick=async()=>{try{await fn(o.querySelector("#tc").value);}catch(e){o.querySelector("#te").textContent=e.message;}};
  };
  o.querySelector("#se-rec").onclick=()=>askCode("أكواد استعادة جديدة",async code=>{const c=await call("/totp/backup/regenerate",{code});codesView(o,c.backupCodes,"أكواد استعادة جديدة");});
  o.querySelector("#se-totp").onclick=async()=>{
    if(s.totpEnabled){askCode("تعطيل تطبيق المصادقة",async code=>{await call("/totp/disable",{code});localStorage.removeItem("sfq_totp_session");sessionStorage.removeItem("sfq_totp_session");codesView(o,[],"عُطّلت المصادقة الثنائية");});return;}
    const d=await call("/totp/enroll/start",{}).catch(e=>({error:e.message}));
    if(d.error){err(d.error);return;}
    if(!d.otpauth||!d.secretFormatted){err("تعذر بدء ربط المصادقة، حاول مجدداً.");return;}
    o.firstElementChild.innerHTML=`<h2>اربط تطبيق المصادقة</h2><p>اضغط فتح التطبيق، أو امسح الرمز، أو انسخ المفتاح والصقه في تطبيق المصادقة:</p><div style="text-align:center">${qrSvg(d.otpauth)}</div><p dir="ltr" style="word-break:break-all;background:#f7eef0;padding:12px;border-radius:12px;font-weight:700;text-align:center">${d.secretFormatted}</p><button id="tcopy" style="${btn}">نسخ المفتاح</button><a href="${d.otpauth}" style="display:block;text-align:center;background:#A3243A;color:#fff;border-radius:999px;padding:12px 20px;font-weight:700;text-decoration:none;margin-top:8px">فتح في تطبيق المصادقة على هذا الجهاز</a><p style="margin:14px 0 8px;font-weight:700">ليس عندك تطبيق مصادقة؟ اختر المناسب لجهازك:</p><div style="display:grid;gap:8px">${authenticatorApps()}</div><input id="tc" inputmode="numeric" autocomplete="one-time-code" style="${inp}" placeholder="رمز 6 أرقام"><p id="te" style="color:#B42318"></p><button id="tv" style="${btn}">تأكيد وتفعيل</button><button id="tx2" style="${ghost}">إلغاء</button>`;
    o.querySelector("#tcopy").onclick=async e=>{const ok=await copyText((d.secret||d.secretFormatted||"").replace(/\s+/g,""));e.currentTarget.textContent=ok?"تم نسخ المفتاح ✓":"تعذر النسخ — انسخه يدوياً";};
    o.querySelector("#tx2").onclick=()=>o.remove();
    o.querySelector("#tv").onclick=async()=>{try{const c=await call("/totp/enroll/confirm",{code:o.querySelector("#tc").value});saveSession(c,false);codesView(o,c.backupCodes,"تم التفعيل");}catch(e){o.querySelector("#te").textContent=e.message}};
  };
}
function boot(){
  window.SaadSecurityPanel=panel;
  document.addEventListener("click",e=>{const t=e.target.closest&&e.target.closest("[data-open-security]");if(t){e.preventDefault();panel();}});
  let last="",retryAt=0;setInterval(async()=>{const uid=auth.currentUser?.uid||"";if(!uid){last="";document.querySelectorAll("[data-totp-overlay]").forEach(x=>x.remove());return;}if(uid!==last||(retryAt&&Date.now()>retryAt)){last=uid;retryAt=0;const ok=await gate();if(!ok)retryAt=Date.now()+30000;}},2500);
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot);else boot();
