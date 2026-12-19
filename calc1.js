const TILES={"300x300":{w:.3,h:.3,n:11},"300x450":{w:.3,h:.45,n:8},"300x600":{w:.3,h:.6,n:8},"400x400":{w:.4,h:.4,n:6},"600x600":{w:.6,h:.6,n:4},"600x1200":{w:.6,h:1.2,n:2},"800x800":{w:.8,h:.8,n:3}};
const $=id=>document.getElementById(id);
const PCS={};const pcs=k=>PCS[k]||TILES[k].n;const cov=k=>TILES[k].w*TILES[k].h*pcs(k);
TILES.custom={w:.6,h:.6,n:4};TILES.custom2={w:.6,h:.6,n:4};
const TYPES={ceramic:{n:"Ceramic",s:["300x300","300x450","300x600","400x400"]},gvt:{n:"GVT",s:["600x600","600x1200","800x800"]},pgvt:{n:"PGVT",s:["600x600","600x1200","800x800"]},dc:{n:"Double charge",s:["600x600","800x800","600x1200"]},por:{n:"Porcelain",s:["300x300","600x600","600x1200","800x800"]}};
const TT=id=>TYPES[$(id).value].n;
function fillSizes(i,keep){const sel=$(i?"wt":"ft"),type=$(i?"wtt":"ftt").value,own=i?"custom2":"custom",old=sel.value;const list=TYPES[type].s.slice();if(keep&&old&&old!==own&&TILES[old]&&!list.includes(old))list.push(old);sel.innerHTML=list.map(k=>`<option value="${k}">${k.replace("x"," × ")} mm</option>`).join("")+`<option value="${own}">Custom size</option>`;sel.value=(list.includes(old)||old===own)?old:list[0]}
function setv(k,v){if(v===undefined)return;const el=$(k);if(el.tagName==="SELECT"&&!Array.from(el.options).some(o=>o.value===v))el.add(new Option(v,v));el.value=v}
["ftt","wtt"].forEach(id=>{$(id).innerHTML='<optgroup label="Ceramic"><option value="ceramic">Ceramic</option></optgroup><optgroup label="Vitrified"><option value="gvt">GVT</option><option value="pgvt">PGVT</option><option value="dc">Double charge</option><option value="por">Porcelain</option></optgroup>'});
$("ftt").value="pgvt";$("wtt").value="ceramic";fillSizes(0);fillSizes(1);
$("ftt").addEventListener("input",()=>{fillSizes(0);syncPcs()});$("wtt").addEventListener("input",()=>{fillSizes(1);syncPcs()});
$("ft").value="600x600";$("wt").value="300x600";
function syncPcs(){$("fpc").value=pcs($("ft").value);$("wpc").value=pcs($("wt").value)}
$("ft").addEventListener("input",syncPcs);$("wt").addEventListener("input",syncPcs);
$("fpc").addEventListener("input",()=>{const v=parseInt($("fpc").value);if(v>0){PCS[$("ft").value]=v;if($("wt").value===$("ft").value)$("wpc").value=v}});
$("wpc").addEventListener("input",()=>{const v=parseInt($("wpc").value);if(v>0){PCS[$("wt").value]=v;if($("wt").value===$("ft").value)$("fpc").value=v}});
syncPcs();
const num=id=>{const v=parseFloat($(id).value);return isFinite(v)&&v>0?v:0};
const f2=x=>x.toFixed(2);const sf=m=>(m*10.7639).toFixed(1)+" sq ft";const tn=k=>k[0]==="c"?Math.round(TILES[k].w*1000)+"x"+Math.round(TILES[k].h*1000):k;
const ceil=x=>Math.ceil(x-1e-9);
let S={};let ops=[{t:"door",wall:0,w:3,h:7,s:0,p:2},{t:"window",wall:2,w:4,h:4,s:3,p:3}];

function calc(){syncCustom();
 const L=num("L")*.3048,W=num("W")*.3048,H=num("H")*.3048,sk=num("sk")*.0254,skSrc=$("skSrc").value,skOn=skSrc!=="none";
 const ws=num("ws")/100,ww=num("ww")/100,th=Math.min(num("th")*.3048,H);
 
 const ft=$("ft").value,wt=$("wt").value;
 const per=2*(L+W),floorA=L*W,skA=skOn?Math.max(0,per-ops.filter(o=>o.t==="door").reduce((a,o)=>a+Math.min(o.w*.3048,o.wall<2?L:W),0))*sk:0;
 let clip=false,shift=false;const O=ops.map(o=>{const len=o.wall<2?L:W,w0=o.w*.3048,w=Math.min(w0,len),x0=Math.max(0,Math.min(o.p*.3048,len-w)),h=o.h*.3048,s=o.t==="door"?0:Math.max(0,o.s*.3048);if(w<w0-1e-6||x0<o.p*.3048-1e-6)shift=true;const vis=Math.max(0,Math.min(s+h,th)-s);if(vis<h-1e-6)clip=true;return{t:o.t,wall:o.wall,x0,vw:w,s,vis}});
 const open=O.reduce((a,o)=>a+o.vw*o.vis,0);
 const gross=per*th,net=Math.max(0,gross-open);
 const fNeed=(floorA+(skSrc==="floor"?skA:0))*(1+ws),wNeed=(net+(skSrc==="wall"?skA:0))*(1+ww);
 const same=ft===wt&&$("ftt").value===$("wtt").value;
 let fb,wb,tot;
 if(same){tot=ceil((fNeed+wNeed)/cov(ft));fb=ceil(fNeed/cov(ft));wb=tot-fb;}
 else{fb=ceil(fNeed/cov(ft));wb=ceil(wNeed/cov(wt));tot=fb+wb;}
 const cost=fb*num("fp")+wb*(same?num("fp"):num("wp"));
 S={L,W,H,sk,skOn,skSrc,tk:num("tk")*.0254,th,O,clip,shift,ft,wt,per,floorA,skA,gross,open,net,fNeed,wNeed,fb,wb,tot,cost,ws,ww,same,spF:fb*cov(ft)-fNeed,spW:wb*cov(wt)-wNeed,spT:tot*cov(ft)-fNeed-wNeed};
}

function show(){
 const s=S;
 $("tot").textContent=s.tot;
 $("cost").textContent=s.cost>0?`Estimated cost ${Math.round(s.cost).toLocaleString()}`:"";
 const r=[["Floor area",sf(s.floorA)],["Skirting area ("+({floor:"floor tile",wall:"wall tile",none:"not tiled"})[s.skSrc]+")",sf(s.skA)],
 [`Floor with ${Math.round(s.ws*100)}% waste`,sf(s.fNeed)],
 ["Floor boxes",`${s.fb} × ${sf(cov(s.ft))}`],
 ["Wall area (gross)",sf(s.gross)],["Openings",sf(s.open)],
 [`Walls with ${Math.round(s.ww*100)}% waste`,sf(s.wNeed)],
 ["Wall boxes",s.same?`${s.wb} (rounded with floor)`:`${s.wb} × ${sf(cov(s.wt))}`]];
 const sp=(l,a,k)=>[l,sf(a)+" ("+(a/cov(k)).toFixed(1)+" box)"];if(s.same)r.push(sp("Spare tile",s.spT,s.ft));else{r.push(sp("Floor spare",s.spF,s.ft));r.push(sp("Wall spare",s.spW,s.wt))}
 $("rows").innerHTML=r.map(a=>`<div><dt>${a[0]}</dt><dd>${a[1]}</dd></div>`).join("");
 const w=[];
 if(s.same?s.spT/cov(s.ft)<.5:Math.min(s.spF/cov(s.ft),s.spW/cov(s.wt))<.5)w.push("Tip: the spare tile is less than half a box. Buy 1 extra box for future repairs.");
 if(s.ws===0||s.ww===0)w.push("Zero waste is risky. At least 10% is recommended.");
 if(s.skOn&&s.sk>s.th)w.push("Skirting is taller than the tiled wall height.");
 if(s.open>=s.gross&&s.gross>0)w.push("Openings are larger than the wall.");
 if(s.clip)w.push("Some doors or windows are taller than the tiled height, so only the tiled part is subtracted.");if(s.shift)w.push("The wall is now shorter than the door or window position, so it was moved or shrunk to fit. Your typed values are kept.");
 $("warn").innerHTML=w.map(t=>`<div class="warn">${t}</div>`).join("");
 $("list").textContent=`Buy: ${s.fb} boxes floor ${TT("ftt")} ${$("ff").selectedOptions[0].text} tile ${tn(s.ft)} mm${s.wb?` + ${s.wb} boxes wall ${TT("wtt")} ${$("wf").selectedOptions[0].text} tile ${tn(s.wt)} mm`:""}`;
}

/* 3D */
const view=$("view");
const renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
view.appendChild(renderer.domElement);
const scene=new THREE.Scene();
const cam=new THREE.PerspectiveCamera(45,1,.1,100);
scene.add(new THREE.AmbientLight(0xffffff,.85));
const sun=new THREE.DirectionalLight(0xffffff,.5);sun.position.set(3,6,4);scene.add(sun);
const room=new THREE.Group();scene.add(room);
let theta=.75,phi=1.05,rad=9,fit=9;

const TC={},KEEP=new Set();
function tex(fill,rx,ry,look,fin,tw,th){const k=[fill,look,fin,tw,th,rx.toFixed(3),ry.toFixed(3)].join("|");if(!TC[k]){const t=mkTex(fill,rx,ry,look,fin,tw,th);KEEP.add(t);TC[k]=t}return TC[k]}
function trimTC(){const ks=Object.keys(TC);if(ks.length>24)ks.forEach(k=>{KEEP.delete(TC[k]);TC[k].dispose();delete TC[k]})}
function mkTex(fill,rx,ry,look,fin,tw,th){
 const c=document.createElement("canvas");c.width=c.height=256;
 const g=c.getContext("2d");g.fillStyle=fill;g.fillRect(0,0,256,256);
 
 if(look==="marble"){let sd=7;const rn=()=>(sd=(sd*9301+49297)%233280)/233280;g.lineWidth=2;for(let k=0;k<7;k++){g.strokeStyle=k%2?"rgba(255,255,255,.45)":"rgba(0,0,0,.12)";g.beginPath();g.moveTo(rn()*256,0);g.quadraticCurveTo(rn()*256,rn()*256,rn()*256,256);g.stroke()}}
 else if(look==="wood"){g.fillStyle="rgba(0,0,0,.14)";for(let y=0;y<256;y+=64)g.fillRect(0,y,256,3);g.strokeStyle="rgba(0,0,0,.10)";g.lineWidth=1;for(let y=8;y<256;y+=14){g.beginPath();g.moveTo(0,y);g.lineTo(256,y+((y*7)%6)-3);g.stroke()}}
 else if(look==="check"){g.fillStyle="rgba(0,0,0,.14)";g.fillRect(0,0,128,128);g.fillRect(128,128,128,128)}
 {let sd=11;const rn=()=>(sd=(sd*9301+49297)%233280)/233280,dots=(n,r,col)=>{g.fillStyle=col;for(let k=0;k<n;k++){g.beginPath();g.arc(rn()*256,rn()*256,rn()*r+.5,0,7);g.fill()}},blots=(n,a,b)=>{for(let k=0;k<n;k++){g.fillStyle=k%2?a:b;g.beginPath();g.ellipse(rn()*256,rn()*256,20+rn()*40,10+rn()*25,rn()*3,0,7);g.fill()}};
  if(look==="granite"){dots(500,1.6,"rgba(0,0,0,.32)");dots(350,1.4,"rgba(255,255,255,.45)")}
  else if(look==="terrazzo"){["#ffffff","#8a8a8a","#c9a27a","#5b6670"].forEach(c=>{g.fillStyle=c;for(let k=0;k<9;k++){const x=rn()*256,y=rn()*256,r=3+rn()*8;g.beginPath();g.moveTo(x,y-r);g.lineTo(x+r,y+r*.3);g.lineTo(x-r*.6,y+r);g.closePath();g.fill()}})}
  else if(look==="stone")blots(26,"rgba(0,0,0,.07)","rgba(255,255,255,.1)");
  else if(look==="geo"){g.strokeStyle="rgba(0,0,0,.28)";g.lineWidth=3;g.beginPath();g.moveTo(128,16);g.lineTo(240,128);g.lineTo(128,240);g.lineTo(16,128);g.closePath();g.stroke();g.lineWidth=1.5;g.beginPath();g.arc(128,128,46,0,7);g.stroke();g.fillStyle="rgba(0,0,0,.18)";[[16,16],[240,16],[16,240],[240,240]].forEach(p=>{g.beginPath();g.arc(p[0],p[1],14,0,7);g.fill()})}
  if(fin==="sugar"){dots(1400,.9,"rgba(255,255,255,.35)");dots(1400,.9,"rgba(0,0,0,.18)")}
  else if(fin==="cement"){blots(40,"rgba(60,60,60,.07)","rgba(255,255,255,.09)");dots(700,.8,"rgba(0,0,0,.12)")}
  else if(fin==="rustic"){blots(30,"rgba(0,0,0,.09)","rgba(0,0,0,.05)");dots(300,1.5,"rgba(0,0,0,.18)")}
  else if(fin==="carving"){g.strokeStyle="rgba(0,0,0,.2)";g.lineWidth=1;for(let k=-256;k<512;k+=16){g.beginPath();g.moveTo(k,0);g.lineTo(k+256,256);g.stroke()}}
  else if(fin==="metallic"){const gr=g.createLinearGradient(0,0,256,256);gr.addColorStop(0,"rgba(255,255,255,.35)");gr.addColorStop(.5,"rgba(0,0,0,.12)");gr.addColorStop(1,"rgba(255,255,255,.3)");g.fillStyle=gr;g.fillRect(0,0,256,256)}}
 g.fillStyle="#E4E2DC";{const ax=Math.max(.15,.4/tw*256),ay=Math.max(.15,.4/th*256);g.fillRect(0,0,ax,256);g.fillRect(256-ax,0,ax,256);g.fillRect(0,0,256,ay);g.fillRect(0,256-ay,256,ay)}
 const t=new THREE.CanvasTexture(c);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.repeat.set(rx,ry);t.anisotropy=4;return t;
}
function mat(c,t){return new THREE.MeshLambertMaterial({color:c,map:t||null})}
function fmat(t,fin){const P={glossy:[90,.55],satin:[25,.2],carving:[8,.05],metallic:[60,.5],lappato:[40,.3]}[fin]||[0,0];return new THREE.MeshPhongMaterial({color:0xffffff,map:t,shininess:P[0],specular:new THREE.Color(P[1],P[1],P[1])})}
function plane(w,h,m){return new THREE.Mesh(new THREE.PlaneGeometry(w,h),m)}

function build(){
 const s=S;
 while(room.children.length){const o=room.children.pop();o.traverse(n=>{if(n.material){[].concat(n.material).forEach(m=>{if(m.map&&!KEEP.has(m.map))m.map.dispose();m.dispose()})}if(n.geometry)n.geometry.dispose()})}
 wm=[];trimTC();if(!s.L||!s.W||!s.H)return;
 const F=TILES[s.ft],Wt=TILES[s.wt];
 const fl=plane(s.L,s.W,fmat(tex($("fc").value,s.L/F.w,s.W/F.h,$("fl").value,$("ff").value,F.w*1000,F.h*1000),$("ff").value));
 fl.rotation.x=-Math.PI/2;room.add(fl);
 const walls=[[s.L,0,-s.W/2,0],[s.L,0,s.W/2,Math.PI],[s.W,-s.L/2,0,Math.PI/2],[s.W,s.L/2,0,-Math.PI/2]];
 walls.forEach((a,i)=>{
  const len=a[0],g=new THREE.Group();g.position.set(a[1],0,a[2]);g.rotation.y=a[3];
  if(s.th>0){const t=plane(len,s.th,fmat(tex($("wc").value,len/Wt.w,s.th/Wt.h,$("wl").value,$("wf").value,Wt.w*1000,Wt.h*1000),$("wf").value));t.position.y=s.th/2;t.userData={wall:i};g.add(t)}
  if(s.H>s.th){const p=plane(len,s.H-s.th,mat(0xE4E1DB));p.position.y=s.th+(s.H-s.th)/2;p.userData={wall:i};g.add(p)}
  if(s.skOn&&s.sk>0){const b=new THREE.Mesh(new THREE.BoxGeometry(len,s.sk,.02),mat(0x9A9385));b.position.set(0,s.sk/2,.012);g.add(b)}
  s.O.forEach((o,oi)=>{if(o.wall!==i||o.vw<=0||o.vis<=0)return;const d=plane(o.vw,o.vis,mat(o.t==="door"?0x5A3E2B:0x9CCFE3));d.position.set(-len/2+o.x0+o.vw/2,o.s+o.vis/2,.03);d.userData={op:oi,wall:i,len};g.add(d);
  if(oi===sel){const e=new THREE.LineSegments(new THREE.EdgesGeometry(d.geometry),new THREE.LineBasicMaterial({color:0xE8590C}));e.position.copy(d.position);e.position.z=.035;g.add(e);const hd=new THREE.Mesh(new THREE.CircleGeometry(.13,20),new THREE.MeshBasicMaterial({color:0xE8590C}));hd.position.set(d.position.x+o.vw/2,o.s+o.vis,.06);hd.userData={hd:oi,wall:i,len};g.add(hd)}});
  {const t=Math.max(s.tk,.03),bl=len+(i<2?2*t:0),m=new THREE.MeshLambertMaterial({color:0xBDB8AE,transparent:true});const b=new THREE.Mesh(new THREE.BoxGeometry(bl,s.H,t),m);b.position.set(0,s.H/2,-t/2-.006);b.raycast=()=>{};g.add(b);wm[i]=m}
  wg[i]=g;room.add(g);
 });
 fit=Math.max(s.L,s.W,s.H)*2.1+1.5;
 if(!view._touched)rad=fit;
}
