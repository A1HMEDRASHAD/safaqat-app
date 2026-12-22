/* Ext-01 + إصلاح 2026-12-22: الكتالوج أولاً.
   الخلل: كان يُرسل If-None-Match بلا جسم مخزّن، فعند 304 يرجع data=null
   وتختفي الكتب في التشغيل التالي، كما أن ترويسة If-None-Match غير المدرجة
   في CORS كانت تحجب الطلب أصلاً من المتصفح.
   الآن: الجسم يُخزّن (Cache API) ويُعاد عند 304 أو عند فشل الشبكة،
   ولا يُرسل If-None-Match إلا مع جسم مخزّن فعلاً. */
const ETAG_KEY="saad_catalog_etags_v1";
const CACHE_NAME="saad-catalog-shield-v1";
const state={catalogSource:"local_cache",manifestVersion:null,cloudflareHitsCount:0,notModifiedCount:0,firestoreFallbackCount:0,lastCheckMs:0};
function etags(){try{return JSON.parse(localStorage.getItem(ETAG_KEY)||"{}")||{}}catch(_){return{}}}
function saveEtag(path,tag){try{const m=etags();if(tag)m[path]=tag;else delete m[path];localStorage.setItem(ETAG_KEY,JSON.stringify(m))}catch(_){}}
async function cachedBody(url){
  try{
    if(typeof caches==="undefined")return null;
    const c=await caches.open(CACHE_NAME);
    const hit=await c.match(url);
    return hit?await hit.json():null;
  }catch(_){return null}
}
async function storeBody(url,response){
  try{
    if(typeof caches==="undefined")return;
    const c=await caches.open(CACHE_NAME);
    await c.put(url,response);
  }catch(_){}
}
export async function shieldFetchJson(url,path){
  const cached=await cachedBody(url);
  const headers={Accept:"application/json"};
  const tag=cached?etags()[path]:"";
  if(tag)headers["If-None-Match"]=tag;
  let r;
  try{
    r=await fetch(url,{headers});
  }catch(e){
    if(cached){state.catalogSource="local_cache";publish();return{notModified:true,data:cached}}
    throw e;
  }
  state.lastCheckMs=Date.now();
  if(r.status===304){
    state.notModifiedCount++;state.catalogSource="local_cache";state.manifestVersion=tag;publish();
    if(cached)return{notModified:true,data:cached};
    saveEtag(path,"");
    return shieldFetchJson(url,path);
  }
  if(!r.ok){
    if(cached){state.catalogSource="local_cache";publish();return{notModified:true,data:cached}}
    const e=new Error("HTTP "+r.status);e.status=r.status;throw e;
  }
  const clone=r.clone();
  const data=await r.json();
  saveEtag(path,r.headers.get("ETag")||"");
  await storeBody(url,clone);
  state.cloudflareHitsCount++;state.catalogSource="cloudflare_edge";state.manifestVersion=r.headers.get("ETag")||null;publish();
  return{notModified:false,data};
}
export function shieldHealth(){return{...state,rssBaseUrl:"https://api.safaqatkitabiya.com/rss/podcast.xml"}}
function publish(){if(typeof window!=="undefined")window.__SAAD_READ_SHIELD__=shieldHealth()}
publish();
