function place(){
 const t=S.H?S.H*.3:1;
 cam.position.set(rad*Math.sin(phi)*Math.sin(theta),t+rad*Math.cos(phi),rad*Math.sin(phi)*Math.cos(theta));
 cam.lookAt(0,t,0);fade();renderer.render(scene,cam);
}
function fade(){if(!S.L)return;const d=[S.W/2,S.W/2,S.L/2,S.L/2],o=[[0,-1],[0,1],[-1,0],[1,0]],p=cam.position;wm.forEach((m,i)=>{if(!m)return;const near=p.x*o[i][0]+p.z*o[i][1]>d[i];m.opacity=near?.12:1;m.depthWrite=!near})}
let _r=0,_u=0;
function reqPlace(){if(_r)return;_r=requestAnimationFrame(()=>{_r=0;place()})}
function reqUpdate(){if(_u)return;_u=requestAnimationFrame(()=>{_u=0;update()})}
function size(){const w=view.clientWidth,h=view.clientHeight;renderer.setSize(w,h,false);cam.aspect=w/h;cam.updateProjectionMatrix();place()}
new ResizeObserver(size).observe(view);

let drag=null;
let mode=null,sel=-1,wg=[],wm=[],gx=0,gy=0;
const ray=new THREE.Raycaster(),mv=new THREE.Vector2();
function setRay(e){const r=view.getBoundingClientRect();mv.set((e.clientX-r.left)/r.width*2-1,-((e.clientY-r.top)/r.height)*2+1);ray.setFromCamera(mv,cam)}
function wallPt(i){const g=wg[i];if(!g)return null;g.updateMatrixWorld(true);const r=ray.ray.clone().applyMatrix4(new THREE.Matrix4().copy(g.matrixWorld).invert());if(Math.abs(r.direction.z)<1e-6)return null;const t=-r.origin.z/r.direction.z;return{x:r.origin.x+r.direction.x*t,y:r.origin.y+r.direction.y*t}}
view.addEventListener("pointerdown",e=>{if(e.target.closest(".zoom"))return;drag=[e.clientX,e.clientY];view.setPointerCapture(e.pointerId);view.style.cursor="grabbing";setRay(e);
 const h=ray.intersectObjects(room.children,true).filter(x=>x.object.isMesh)[0],u=h&&h.object.userData;
 if(u&&u.op!==undefined){mode="mv";sel=u.op;const p=wallPt(u.wall),o=ops[sel];if(p){gx=p.x+u.len/2-o.p*.3048;gy=p.y-(o.t==="door"?0:o.s*.3048)}build();place()}
 else if(u&&u.hd!==undefined){mode="rs";sel=u.hd}
 else{mode="rot";if(sel!==-1){sel=-1;build();place()}}});
view.addEventListener("pointermove",e=>{if(!drag||pinch)return;
 if(mode==="mv"||mode==="rs"){setRay(e);const o=ops[sel];if(mode==="mv"){const hit=ray.intersectObjects(room.children,true).filter(x=>x.object.isMesh)[0],hu=hit&&hit.object.userData;if(hu&&hu.wall!==undefined&&hu.wall!==o.wall){o.wall=hu.wall;gx=o.w*.3048/2;gy=o.t==="door"?0:o.h*.3048/2}}const wi=o.wall,p=wallPt(wi);if(!p)return;const len=wi<2?S.L:S.W,q=x=>Math.round(x/.3048*4)/4,cx=p.x+len/2;
  if(mode==="mv"){o.p=Math.max(0,Math.min(q(cx-gx),q(len)-o.w));if(o.t==="window")o.s=Math.max(0,q(p.y-gy))}
  else{o.w=Math.max(.5,q(cx)-o.p);o.h=Math.max(.5,q(p.y)-(o.t==="door"?0:o.s))}
  reqUpdate();return}
 theta-=(e.clientX-drag[0])*.008;phi=Math.min(1.5,Math.max(.25,phi-(e.clientY-drag[1])*.006));drag=[e.clientX,e.clientY];reqPlace()});
view.addEventListener("pointerup",()=>{if(mode==="mv"||mode==="rs"){renderOps();commit()}drag=null;mode=null;view.style.cursor="grab"});
view.addEventListener("wheel",e=>{e.preventDefault();view._touched=true;rad=Math.min(fit*2,Math.max(2,rad*(1+e.deltaY*.001)));place()},{passive:false});

function update(){calc();show();build();place();waLink()}
document.querySelectorAll("input,select").forEach(el=>el.addEventListener("input",update));
$("copy").addEventListener("click",()=>{try{navigator.clipboard.writeText($("list").textContent);$("copy").textContent="Copied"}catch(e){$("copy").textContent="Select the list above to copy"}setTimeout(()=>$("copy").textContent="Copy shopping list",1800)});
const NUM=[1,3,2,4];const sumTxt=i=>{const o=ops[i];return (o.t==="door"?"Door ":"Window ")+(i+1)+" · Wall "+NUM[o.wall]+" · "+o.w+" × "+o.h+" ft"};
const WALLS=["Wall 1 (door)","Wall 3 (opposite)","Wall 2 (right)","Wall 4 (left)"];
function renderOps(){
 $("ops").innerHTML=ops.map((o,i)=>{const d=o.t==="door";const n=(k,l)=>`<label>${l}<input type="number" step="0.25" min="0" value="${o[k]}" data-i="${i}" data-k="${k}"></label>`;
  return `<details class="op" ${i===sel?"open":""}><summary><span>${sumTxt(i)}</span></summary><div class="oph" style="justify-content:flex-end;margin:6px 0"><button type="button" class="x" data-rm="${i}">Remove</button></div><label>On wall<select data-i="${i}" data-k="wall">${[0,2,1,3].map(j=>`<option value="${j}"${j===o.wall?" selected":""}>${WALLS[j]}</option>`).join("")}</select></label><div class="grid g2">${n("w","Width (ft)")}${n("h","Height (ft)")}${d?"":n("s","Height from floor (ft)")}${n("p","From left corner (ft)")}</div></details>`}).join("")||"<p class=\"hint\" style=\"position:static\">No doors or windows added.</p>";
}
$("ops").addEventListener("input",e=>{const t=e.target,k=t.dataset.k;if(!k)return;const i=+t.dataset.i;ops[i][k]=k==="wall"?parseInt(t.value):(parseFloat(t.value)||0);update();const sm=t.closest("details");if(sm)sm.querySelector("summary span").textContent=sumTxt(i)},true);
$("ops").addEventListener("click",e=>{const r=e.target.dataset.rm;if(r===undefined)return;ops.splice(+r,1);sel=-1;renderOps();update();commit()});
$("addD").addEventListener("click",()=>{ops.push({t:"door",wall:0,w:3,h:7,s:0,p:2});sel=ops.length-1;renderOps();update();commit()});
$("addW").addEventListener("click",()=>{ops.push({t:"window",wall:1,w:4,h:4,s:3,p:3});sel=ops.length-1;renderOps();update();commit()});
renderOps();
let pinch=false,pd=0;
view.addEventListener("touchstart",e=>{if(e.touches.length>1){pinch=true;pd=0;mode=null;drag=null}},{passive:true});
view.addEventListener("touchmove",e=>{if(e.touches.length===2){const d=Math.hypot(e.touches[0].clientX-e.touches[1].clientX,e.touches[0].clientY-e.touches[1].clientY);if(pd){view._touched=true;rad=Math.min(fit*2,Math.max(1.5,rad*pd/d));reqPlace()}pd=d}},{passive:true});
view.addEventListener("touchend",e=>{pd=0;if(!e.touches.length)pinch=false},{passive:true});
$("zi").addEventListener("click",()=>{view._touched=true;rad=Math.max(1.5,rad*.8);place()});
$("zo").addEventListener("click",()=>{view._touched=true;rad=Math.min(fit*2,rad*1.25);place()});
const IDS=["L","W","H","tk","ft","fpc","fp","sk","ws","skSrc","wt","wpc","wp","th","ww","cfw","cfh","cww","cwh","fc","fl","wc","wl","ftt","wtt","ff","wf"],KEY="tilecalc.rooms";
const esc=s=>String(s==null?"":s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/"/g,"&quot;");
function getSaved(){try{return JSON.parse(localStorage.getItem(KEY))||[]}catch(e){return[]}}
function putSaved(a){try{localStorage.setItem(KEY,JSON.stringify(a));return true}catch(e){return false}}
$("save").addEventListener("click",()=>{const name=$("rn").value.trim();if(!name){$("rn").focus();return}const v={};IDS.forEach(k=>v[k]=$(k).value);const a=getSaved(),rec={name,addr:$("ra").value.trim(),v,ops:JSON.parse(JSON.stringify(ops)),pcs:Object.assign({},PCS),boxes:S.tot,date:new Date().toLocaleDateString(),proj:$("rp").value.trim()};const j=a.findIndex(r=>r.name===name);if(j>=0)a[j]=rec;else a.unshift(rec);$("save").textContent=putSaved(a)?"Saved":"Could not save in this browser";renderSaved();setTimeout(()=>$("save").textContent="Save room",1800)});
$("saved").addEventListener("click",e=>{const t=e.target;if(t.dataset.del!==undefined){const a=getSaved();a.splice(+t.dataset.del,1);putSaved(a);renderSaved()}else if(t.dataset.load!==undefined){const r=getSaved()[+t.dataset.load];if(!r)return;Object.keys(PCS).forEach(k=>delete PCS[k]);Object.assign(PCS,r.pcs||{});IDS.forEach(k=>{if(r.v[k]!==undefined)setv(k,r.v[k])});fillSizes(0,true);fillSizes(1,true);ops=r.ops||[];sel=-1;$("rn").value=r.name;$("ra").value=r.addr||"";$("rp").value=r.proj||"";renderOps();update();commit();showTab("room");scrollTo(0,0)}});
function syncCustom(){[["custom","cfw","cfh","cfa","cfb","ft"],["custom2","cww","cwh","cwa","cwb","wt"]].forEach(a=>{TILES[a[0]].w=Math.max(.05,num(a[1])/1000);TILES[a[0]].h=Math.max(.05,num(a[2])/1000);const on=$(a[5]).value===a[0];$(a[3]).hidden=!on;$(a[4]).hidden=!on})}
function waLink(){const s=S,nm=$("rn").value.trim()||"Room",ad=$("ra").value.trim(),pj=$("rp").value.trim();$("qhead").innerHTML=`<h2>${esc(nm)}</h2><p>${esc(pj)}${pj&&ad?" · ":""}${esc(ad)}</p>`;const t="Tile estimate: "+nm+(ad?" ("+ad+")":"")+"\nFloor: "+sf(s.floorA)+"\nWalls: "+sf(s.net)+"\n"+$("list").textContent+"\nTotal: "+s.tot+" boxes"+(s.cost>0?"\nEstimated cost: "+Math.round(s.cost):"");$("wa").href="https://wa.me/?text="+encodeURIComponent(t)}
const TABS=[["room","Room"],["floor","Floor"],["walls","Walls"],["res","Result"],["save","Saved"]];
$("tabs").innerHTML=TABS.map(t=>`<button type="button" data-t="${t[0]}">${t[1]}</button>`).join("");
function showTab(p){document.querySelectorAll(".pane").forEach(x=>x.hidden=x.dataset.p!==p);document.querySelectorAll("#tabs button").forEach(b=>b.classList.toggle("on",b.dataset.t===p))}
$("tabs").addEventListener("click",e=>{if(e.target.dataset.t)showTab(e.target.dataset.t)});
showTab("room");
$("zr").addEventListener("click",()=>{theta=.75;phi=1.05;view._touched=false;rad=fit;place()});
function renderSaved(){const a=getSaved(),q=($("sq").value||"").toLowerCase(),G={};a.forEach((r,i)=>{if((r.name+" "+(r.addr||"")+" "+(r.proj||"")).toLowerCase().indexOf(q)<0)return;const k=r.proj||"No project";(G[k]=G[k]||[]).push([r,i])});const ks=Object.keys(G);$("saved").innerHTML=ks.length?ks.map(k=>`<h3 class="grp">${esc(k)}</h3>`+G[k].map(x=>{const r=x[0],i=x[1];return `<div class="op"><input data-ren="${i}" value="${esc(r.name)}" aria-label="Room name"><div>${esc(r.addr)||"No address"}</div><div class="mut">${esc(r.boxes)} boxes · ${esc(r.date)}</div><div class="grid" style="margin-top:8px"><button type="button" class="sec" data-load="${i}">Open</button><button type="button" class="sec" data-dup="${i}">Copy</button><button type="button" class="sec" data-del="${i}">Delete</button></div></div>`}).join("")).join(""):"<p>No saved rooms found.</p>"}
$("saved").addEventListener("click",e=>{const d=e.target.dataset.dup;if(d===undefined)return;const a=getSaved(),r=JSON.parse(JSON.stringify(a[+d]));r.name+=" (copy)";a.unshift(r);putSaved(a);renderSaved()});
$("saved").addEventListener("change",e=>{const i=e.target.dataset.ren,v=e.target.value.trim();if(i===undefined||!v)return;const a=getSaved();if(a[+i]){a[+i].name=v;putSaved(a);renderSaved()}});
$("sq").addEventListener("input",renderSaved);
renderSaved();
let hist=[],last=null;
const cur=()=>JSON.stringify({v:IDS.map(k=>$(k).value),ops,pcs:PCS});
function commit(){const c=cur();if(last&&c!==last){hist.push(last);if(hist.length>50)hist.shift()}last=c}
function applyState(s){Object.keys(PCS).forEach(k=>delete PCS[k]);Object.assign(PCS,s.pcs);IDS.forEach((k,i)=>setv(k,s.v[i]));fillSizes(0,true);fillSizes(1,true);ops=s.ops;sel=-1;renderOps();update()}
$("zu").addEventListener("click",()=>{if(!hist.length)return;applyState(JSON.parse(hist.pop()));last=cur()});
document.addEventListener("change",commit);
update();size();commit();
