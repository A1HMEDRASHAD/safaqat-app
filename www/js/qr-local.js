// مولّد QR محلي (وضع البايت، تصحيح M، إصدارات 1-10) — لا يغادر السر الجهاز أبداً.
const ECC_PER_BLOCK=[-1,10,16,26,18,24,16,18,22,22,26];
const NUM_BLOCKS=[-1,1,1,1,2,2,4,4,4,5,5];
function rawDataModules(ver){let r=(16*ver+128)*ver+64;if(ver>=2){const na=Math.floor(ver/7)+2;r-=(25*na-10)*na-55;if(ver>=7)r-=36;}return r;}
function dataCodewords(ver){return Math.floor(rawDataModules(ver)/8)-ECC_PER_BLOCK[ver]*NUM_BLOCKS[ver];}
function gfMul(x,y){let z=0;for(let i=7;i>=0;i--){z=(z<<1)^((z>>>7)*0x11D);if(((y>>>i)&1)!==0)z^=x;}return z;}
function reedDivisor(deg){const r=new Array(deg).fill(0);r[deg-1]=1;let root=1;for(let i=0;i<deg;i++){for(let j=0;j<r.length;j++){r[j]=gfMul(r[j],root);if(j+1<r.length)r[j]^=r[j+1];}root=gfMul(root,0x02);}return r;}
function reedRemainder(data,div){const r=new Array(div.length).fill(0);for(const b of data){const f=b^r.shift();r.push(0);div.forEach((c,i)=>{r[i]^=gfMul(c,f);});}return r;}
function alignmentPositions(ver){if(ver===1)return[];const na=Math.floor(ver/7)+2;const step=ver===32?26:Math.ceil((ver*4+4)/(na*2-2))*2;const r=[6];for(let pos=ver*4+10;r.length<na;pos-=step)r.splice(1,0,pos);return r;}
export function qrMatrix(text){
  const bytes=[...new TextEncoder().encode(text)];
  let ver=0;for(let v=1;v<=10;v++){const cap=dataCodewords(v)*8-(v<=9?16:24);if(bytes.length*8<=cap){ver=v;break;}}
  if(!ver)throw new Error("النص أطول من سعة QR المحلي");
  const bits=[];const push=(val,len)=>{for(let i=len-1;i>=0;i--)bits.push((val>>>i)&1);};
  push(0x4,4);push(bytes.length,ver<=9?8:16);bytes.forEach(b=>push(b,8));
  const cap=dataCodewords(ver)*8;push(0,Math.min(4,cap-bits.length));
  while(bits.length%8)bits.push(0);
  for(let pad=0xEC;bits.length<cap;pad^=0xEC^0x11)push(pad,8);
  const data=[];for(let i=0;i<bits.length;i+=8)data.push(parseInt(bits.slice(i,i+8).join(""),2));
  // تقسيم كتل + ECC + تشابك
  const nb=NUM_BLOCKS[ver],eccLen=ECC_PER_BLOCK[ver],raw=Math.floor(rawDataModules(ver)/8);
  const shortLen=Math.floor(raw/nb),longCount=raw%nb;
  const blocks=[];let k=0;const div=reedDivisor(eccLen);
  for(let i=0;i<nb;i++){const len=shortLen-eccLen+(i>=nb-longCount?1:0);const block=data.slice(k,k+len);k+=len;blocks.push({data:block,ecc:reedRemainder(block,div)});}
  const result=[];const maxLen=Math.max(...blocks.map(b=>b.data.length));
  for(let i=0;i<maxLen;i++)for(const b of blocks)if(i<b.data.length)result.push(b.data[i]);
  for(let i=0;i<eccLen;i++)for(const b of blocks)result.push(b.ecc[i]);
  // الرسم
  const size=ver*4+17;const mod=Array.from({length:size},()=>new Array(size).fill(null));
  const set=(x,y,v)=>{if(0<=x&&x<size&&0<=y&&y<size)mod[y][x]=v;};
  for(let i=0;i<size;i++){set(6,i,i%2===0);set(i,6,i%2===0);}
  const finder=(x,y)=>{for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){const d=Math.max(Math.abs(dx),Math.abs(dy));set(x+dx,y+dy,d!==2&&d!==4);}};
  finder(3,3);finder(size-4,3);finder(3,size-4);
  const align=alignmentPositions(ver);
  for(const y of align)for(const x of align){if((x===6&&y===6)||(x===6&&y===size-7)||(x===size-7&&y===6))continue;for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)set(x+dx,y+dy,Math.max(Math.abs(dx),Math.abs(dy))!==1);}
  // حجز مناطق التنسيق والإصدار
  for(let i=0;i<6;i++){set(8,i,false);set(i,8,false);}
  set(8,7,false);set(8,8,false);set(7,8,false);
  for(let i=0;i<8;i++){set(size-1-i,8,false);set(8,size-1-i,false);}
  set(8,size-8,true);
  if(ver>=7){for(let i=0;i<18;i++){const bit=((ver*0x1f25)>>>i)&1; /* placeholder يُستبدل أدناه */ set(size-11+i%3,Math.floor(i/3),!!bit);set(Math.floor(i/3),size-11+i%3,!!bit);}}
  // وضع البيانات متعرجاً
  const allBits=[];result.forEach(b=>{for(let i=7;i>=0;i--)allBits.push((b>>>i)&1);});
  let idx=0;
  for(let right=size-1;right>=1;right-=2){
    if(right===6)right=5;
    for(let vert=0;vert<size;vert++){
      for(let j=0;j<2;j++){
        const x=right-j;const upward=((right+1)&2)===0;const y=upward?size-1-vert:vert;
        if(mod[y][x]===null){let bit=idx<allBits.length?allBits[idx++]:0;if((x+y)%2===0)bit^=1;mod[y][x]=!!bit;}
      }
    }
  }
  // بتات التنسيق لقناع 0 ومستوى M: 0x5412
  const fmt=0x5412;
  const getBit=(x,i)=>((x>>>i)&1)!==0;
  for(let i=0;i<=5;i++)set(8,i,getBit(fmt,i));
  set(8,7,getBit(fmt,6));set(8,8,getBit(fmt,7));set(7,8,getBit(fmt,8));
  for(let i=9;i<15;i++)set(14-i,8,getBit(fmt,i));
  for(let i=0;i<8;i++)set(size-1-i,8,getBit(fmt,i));
  for(let i=8;i<15;i++)set(8,size-15+i,getBit(fmt,i));
  set(8,size-8,true);
  if(ver>=7){
    // معلومات الإصدار BCH
    let rem=ver;for(let i=0;i<12;i++)rem=(rem<<1)^((rem>>>11)*0x1F25);
    const vbits=(ver<<12)|rem;
    for(let i=0;i<18;i++){const bit=getBit(vbits,i);set(size-11+i%3,Math.floor(i/3),bit);set(Math.floor(i/3),size-11+i%3,bit);}
  }
  return mod;
}
export function qrSvg(text,px=220){
  const m=qrMatrix(text),n=m.length,q=4,total=n+q*2;let d="";
  m.forEach((row,y)=>row.forEach((v,x)=>{if(v)d+=`M${x+q} ${y+q}h1v1h-1z`;}));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${total} ${total}" role="img" aria-label="رمز QR لربط تطبيق المصادقة"><rect width="${total}" height="${total}" fill="#fff"/><path d="${d}" fill="#211417"/></svg>`;
}
