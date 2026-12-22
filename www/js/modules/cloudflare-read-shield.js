/* Ext-01: improves existing R2 snapshot shield: conditional ETag reads + counters.
   Catalog already cache-first local + Cloudflare; Firestore never serves catalog. */
const ETAG_KEY="saad_catalog_etags_v1";
const state={catalogSource:"local_cache",manifestVersion:null,cloudflareHitsCount:0,notModifiedCount:0,firestoreFallbackCount:0,lastCheckMs:0};
function etags(){try{return JSON.parse(localStorage.getItem(ETAG_KEY)||"{}")||{}}catch(_){return{}}}
function saveEtag(path,tag){try{const m=etags();if(tag)m[path]=tag;else delete m[path];localStorage.setItem(ETAG_KEY,JSON.stringify(m))}catch(_){}}
export async function shieldFetchJson(url,path){
  const headers={Accept:"application/json"};const tag=etags()[path];
  if(tag)headers["If-None-Match"]=tag;
  const r=await fetch(url,{headers});
  state.lastCheckMs=Date.now();
  if(r.status===304){state.notModifiedCount++;state.catalogSource="local_cache";state.manifestVersion=tag;publish();return{notModified:true,data:null}}
  if(!r.ok){const e=new Error("HTTP "+r.status);e.status=r.status;throw e}
  saveEtag(path,r.headers.get("ETag")||"");
  state.cloudflareHitsCount++;state.catalogSource="cloudflare_edge";state.manifestVersion=r.headers.get("ETag")||null;publish();
  return{notModified:false,data:await r.json()};
}
export function shieldHealth(){return{...state,rssBaseUrl:"https://api.safaqatkitabiya.com/rss/podcast.xml"}}
function publish(){if(typeof window!=="undefined")window.__SAAD_READ_SHIELD__=shieldHealth()}
publish();
