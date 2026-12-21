import { auth } from "./firebase-config.js";
const API="https://api.safaqatkitabiya.com";
async function token(){try{return auth.currentUser?await auth.currentUser.getIdToken():null}catch{return null}}
async function call(path,body){const t=await token();if(!t)throw new Error("سجل الدخول أولاً");const r=await fetch(API+path,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+t,"Content-Type":"application/json","X-Totp-Session":sessionStorage.getItem("sfq_totp_session")||""},body:body?JSON.stringify(body):undefined});const d=await r.json().catch(()=>({}));if(!r.ok||d.ok===false)throw new Error(d.message||"تعذر الاتصال");return d}
function el(html){const d=document.createElement("div");d.innerHTML=html;return d.firstElementChild}
const css=`position:fixed;inset:0;z-index:99999;background:rgba(20,10,12,.72);display:flex;align-items:center;justify-content:center;padding:16px`;
const card=`background:var(--surface,#fff);color:var(--text,#211417);border-radius:22px;padding:24px;max-width:430px;width:100%;box-shadow:0 24px 60px rgba(0,0,0,.35);font-family:inherit`;
const btn=`background:#A3243A;color:#fff;border:0;border-radius:999px;padding:12px 20px;font-weight:700;cursor:pointer;width:100%`;
const inp=`width:100%;box-sizing:border-box;padding:13px;border-radius:14px;border:1.5px solid #d8c8cc;text-align:center;font-size:20px;letter-spacing:4px;margin:12px 0`;
function overlay(inner){const o=el(`<div style="${css}"><div style="${card}" role="dialog" aria-modal="true">${inner}</div></div>`);document.body.appendChild(o);return o}
async function gate(){
  if(!auth.currentUser)return;
  let s;try{s=await call("/totp/status")}catch{return}
  if(!s.enabled||s.verified)return;
  const o=overlay(`<h2>التحقق بخطوتين</h2><p>أدخل رمز تطبيق المصادقة أو كوداً احتياطياً.</p><input id="tc" inputmode="numeric" autocomplete="one-time-code" style="${inp}" placeholder="••••••"><p id="te" style="color:#B42318"></p><button id="tv" style="${btn}">تحقق</button>`);
  o.querySelector("#tv").onclick=async()=>{try{const d=await call("/totp/verify",{code:o.querySelector("#tc").value});sessionStorage.setItem("sfq_totp_session",d.session);o.remove()}catch(e){o.querySelector("#te").textContent=e.message}};
}
async function panel(){
  if(!auth.currentUser){alert("سجل الدخول أولاً لتأمين حسابك بالمصادقة الثنائية.");return}
  const s=await call("/totp/status").catch(e=>({error:e.message}));
  if(s.error){alert(s.error);return}
  if(!s.enabled){
    const o=overlay(`<h2>تطبيق المصادقة</h2><p>اربط أي تطبيق: Google Authenticator أو Microsoft Authenticator أو Authy أو 1Password وغيرها.</p><button id="ts" style="${btn}">بدء الربط</button><button id="tx" style="${btn};background:transparent;color:inherit">إغلاق</button>`);
    o.querySelector("#tx").onclick=()=>o.remove();
    o.querySelector("#ts").onclick=async()=>{
      const d=await call("/totp/enroll/start",{});
      o.firstElementChild.innerHTML=`<h2>أضف الحساب في تطبيق المصادقة</h2><p>اختر «إدخال مفتاح الإعداد» والصق المفتاح، أو افتح الرابط على نفس الجهاز:</p><p dir="ltr" style="word-break:break-all;background:#f7eef0;padding:12px;border-radius:12px;font-weight:700">${d.secretFormatted}</p><p><a href="${d.otpauth}">فتح في تطبيق المصادقة</a></p><input id="tc" inputmode="numeric" style="${inp}" placeholder="رمز 6 أرقام"><p id="te" style="color:#B42318"></p><button id="tv" style="${btn}">تأكيد وتفعيل</button>`;
      o.querySelector("#tv").onclick=async()=>{try{const c=await call("/totp/enroll/confirm",{code:o.querySelector("#tc").value});sessionStorage.setItem("sfq_totp_session",c.session);o.firstElementChild.innerHTML=`<h2>تم التفعيل</h2><p>احفظ أكواد الاستعادة في مكان آمن، لن تظهر مجدداً:</p><pre dir="ltr" style="background:#f7eef0;padding:14px;border-radius:12px">${c.backupCodes.join("\n")}</pre><button id="tx" style="${btn}">حفظتها</button>`;o.querySelector("#tx").onclick=()=>o.remove()}catch(e){o.querySelector("#te").textContent=e.message}};
    };
  }else{
    const o=overlay(`<h2>المصادقة الثنائية مفعلة</h2><p>أكواد احتياطية متبقية: ${s.backupRemaining}</p><input id="tc" style="${inp}" placeholder="رمز أو كود احتياطي"><p id="te" style="color:#B42318"></p><button id="tr" style="${btn}">أكواد استعادة جديدة</button><button id="td" style="${btn};background:#fff;color:#B42318;border:1.5px solid #B42318;margin-top:8px">تعطيل المصادقة</button><button id="tx" style="${btn};background:transparent;color:inherit">إغلاق</button>`);
    o.querySelector("#tx").onclick=()=>o.remove();
    o.querySelector("#td").onclick=async()=>{try{await call("/totp/disable",{code:o.querySelector("#tc").value});sessionStorage.removeItem("sfq_totp_session");o.remove();alert("عُطّلت المصادقة الثنائية.")}catch(e){o.querySelector("#te").textContent=e.message}};
    o.querySelector("#tr").onclick=async()=>{try{const c=await call("/totp/backup/regenerate",{code:o.querySelector("#tc").value});o.firstElementChild.innerHTML=`<h2>أكواد استعادة جديدة</h2><pre dir="ltr" style="background:#f7eef0;padding:14px;border-radius:12px">${c.backupCodes.join("\n")}</pre><button id="tx" style="${btn}">حفظتها</button>`;o.querySelector("#tx").onclick=()=>o.remove()}catch(e){o.querySelector("#te").textContent=e.message}};
  }
}
function boot(){
  const b=el(`<button aria-label="المصادقة الثنائية" title="تأمين الحساب بالمصادقة الثنائية" style="position:fixed;inset-inline-end:14px;bottom:92px;z-index:9990;width:46px;height:46px;border-radius:50%;border:0;background:#A3243A;color:#fff;font-size:20px;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.25)"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 3l7 3v5c0 5-3.5 8-7 10-3.5-2-7-5-7-10V6z"/><path d="M9 12l2 2 4-4"/></svg></button>`);
  b.onclick=panel;document.body.appendChild(b);
  let last="";setInterval(()=>{const uid=auth.currentUser?.uid||"";if(uid&&uid!==last){last=uid;gate()}if(!uid)last=""},2500);
}
if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",boot);else boot();
