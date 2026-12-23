import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js';

const $=id=>document.getElementById(id),FT=304.8,PI=Math.PI,R=PI/2,dom=$('scene');
let toastTimer;
const toast=m=>{const t=$('toast');if(!t)return;t.textContent=m;t.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),2000)};

/* Auto-hide hint bar after 3.5s or on first interaction */
const hintEl=$('hint');
const hideHint=()=>hintEl&&hintEl.classList.remove('show');
setTimeout(hideHint,3500);
if(dom)dom.addEventListener('pointerdown',hideHint,{once:true});

/* ================= SCENE & RENDERER ================= */
const scene=new THREE.Scene();
scene.background=new THREE.Color('#87b5d6');
scene.fog=new THREE.FogExp2('#a8cde6',0.0045);

const camera=new THREE.PerspectiveCamera(62,Math.max(1,dom.clientWidth)/Math.max(1,dom.clientHeight),.1,500);
const renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
renderer.setSize(Math.max(1,dom.clientWidth),Math.max(1,dom.clientHeight));
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.08;
dom.appendChild(renderer.domElement);

scene.environment=new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(),.04).texture;
const controls=new OrbitControls(camera,renderer.domElement);
controls.enableDamping=true;controls.dampingFactor=0.08;

const hemi=new THREE.HemisphereLight(0xffffff,0x666666,.65);scene.add(hemi);
const ambient=new THREE.AmbientLight(0xffffff,.16);scene.add(ambient);
const sun=new THREE.DirectionalLight(0xffffff,2.3);
sun.position.set(14,22,16);sun.castShadow=true;
sun.shadow.mapSize.set(2048,2048);sun.shadow.bias=-.0002;sun.shadow.normalBias=.02;
sun.shadow.camera.left=-25;sun.shadow.camera.right=25;sun.shadow.camera.top=25;sun.shadow.camera.bottom=-25;
scene.add(sun);

const floorG=new THREE.Group(),walls=new THREE.Group(),furn=new THREE.Group(),openG=new THREE.Group(),extG=new THREE.Group();
scene.add(extG,floorG,walls,openG,furn);

const state={
  dim:{L:16,W:12,H:10},
  openings:[
    {id:1,kind:'door',wall:'back',pos:-3.5,w:3.0,h:7.0,sill:0},
    {id:2,kind:'win',wall:'left',pos:0,w:4.0,h:4.0,sill:3.0}
  ],
  layout:[],
  sel:null,photo:null,selectMode:false,night:false,
  viewMode:'dollhouse'
};
let nextId=10;const makeId=()=>nextId++;
const hist={past:[],future:[]};

const M=(c,r=.6,mt=0,extra={})=>new THREE.MeshStandardMaterial({color:c,roughness:r,metalness:mt,envMapIntensity:.45,...extra});
function P(g,m,w,h,d,x=0,y=0,z=0,round=false){
  const geo=round?new RoundedBoxGeometry(w,h,d,3,Math.min(w,h,d)*.08):new THREE.BoxGeometry(w,h,d);
  const o=new THREE.Mesh(geo,m);o.position.set(x,y+h/2,z);o.castShadow=o.receiveShadow=true;g.add(o);return o;
}
function C(g,m,r,h,x=0,y=0,z=0){
  const o=new THREE.Mesh(new THREE.CylinderGeometry(r,r,h,24),m);
  o.position.set(x,y+h/2,z);o.castShadow=o.receiveShadow=true;g.add(o);return o;
}
function clr(g){
  g.traverse(o=>{
    if(o.geometry)o.geometry.dispose();
    if(o.material)[].concat(o.material).forEach(m=>{
      if(m.map)m.map.dispose();if(m.normalMap)m.normalMap.dispose();if(m.roughnessMap)m.roughnessMap.dispose();m.dispose();
    });
  });
  g.clear();
}
const getDims=()=>{const g=(id,lo,hi,d)=>Math.max(lo,Math.min(hi,+($(id)?.value)||d));return{L:g('length',4,100,16),W:g('width',4,100,12),H:g('height',3,30,10)}};

/* ================= EXTERIOR GARDEN & PATIO BACKDROP ================= */
function buildExterior(){
  clr(extG);
  const {L,W}=state.dim;

  const lawn=new THREE.Mesh(new THREE.PlaneGeometry(340,340),M('#5b8447',0.94));
  lawn.rotation.x=-PI/2;lawn.position.y=-0.18;lawn.receiveShadow=true;
  extG.add(lawn);

  const patioW=L+14,patioD=W+14;
  const patio=new THREE.Mesh(new THREE.BoxGeometry(patioW,0.14,patioD),M('#b9b2a6',0.85));
  patio.position.y=-0.11;patio.receiveShadow=true;
  extG.add(patio);

  const hedgeM=M('#3b6332',0.88);
  const trunkM=M('#5e432c',0.9);
  const leafM=M('#477839',0.82);

  const treeCoords=[
    [-L/2-9,-W/2-7],[0,-W/2-11],[L/2+9,-W/2-8],
    [-L/2-10,0],[L/2+10,2],[-L/2-8,W/2+8],[L/2+8,W/2+9]
  ];
  treeCoords.forEach(([tx,tz],idx)=>{
    const scale=0.85+(idx%3)*0.25;
    C(extG,trunkM,0.35*scale,3.8*scale,tx,-0.18,tz);
    const crown=new THREE.Mesh(new THREE.DodecahedronGeometry(2.6*scale,1),leafM);
    crown.position.set(tx,4.6*scale,tz);
    crown.castShadow=crown.receiveShadow=true;
    extG.add(crown);
  });

  for(let i=-2;i<=2;i++){
    const bush=new THREE.Mesh(new THREE.SphereGeometry(1.15,12,10),hedgeM);
    bush.scale.set(1.4,0.85,1.1);
    bush.position.set(i*4.5,0.65,-W/2-6.2);
    bush.castShadow=bush.receiveShadow=true;
    extG.add(bush);
  }
}

/* ================= 30% OPACITY SELECTION HIGHLIGHT ================= */
function applySelectionOpacity(group,isSelected){
  if(!isSelected)return;
  group.traverse(o=>{
    if(o.isMesh&&o.material){
      const mats=[].concat(o.material);
      mats.forEach(m=>{
        m.transparent=true;
        m.opacity=0.30;
        m.depthWrite=false;
        m.needsUpdate=true;
      });
    }
  });
}

/* ================= KELVIN TO RGB LIGHTING ================= */
function kelvinToColor(k){
  const temp=Math.max(1000,Math.min(40000,k))/100;
  let r,g,b;
  if(temp<=66){
    r=255;
    g=99.4708025861*Math.log(temp)-161.1195681661;
    b=temp<=19?0:138.5177312231*Math.log(temp-10)-305.0447927307;
  }else{
    r=329.698727446*Math.pow(temp-60,-0.1332047592);
    g=288.1221695283*Math.pow(temp-60,-0.0755148492);
    b=255;
  }
  const clamp=v=>Math.max(0,Math.min(255,v))/255;
  return new THREE.Color(clamp(r),clamp(g),clamp(b));
}

function kelvinLabel(k){
  if(k<=2700)return 'Warm Cozy';
  if(k<=3200)return 'Warm White';
  if(k<=4200)return 'Neutral';
  if(k<=5200)return 'Cool White';
  return 'Daylight';
}

function applyLighting(){
  const kEl=$('kelvinRange');
  const k=kEl?(+kEl.value||4000):4000;
  if($('kelvinVal'))$('kelvinVal').textContent=`${k}K · ${kelvinLabel(k)}`;
  document.querySelectorAll('#kelvinChips button').forEach(b=>b.classList.toggle('active',+b.dataset.k===k));

  const kCol=kelvinToColor(k);
  if(state.night){
    scene.background.set('#0b121c');
    if(scene.fog)scene.fog.color.set('#0b121c');
    sun.intensity=0.45;sun.color.copy(kCol);
    hemi.intensity=0.25;hemi.color.copy(kCol);ambient.intensity=0.18;
  }else{
    scene.background.set('#87b5d6');
    if(scene.fog)scene.fog.color.set('#a8cde6');
    sun.intensity=2.35;sun.color.copy(kCol);
    hemi.intensity=0.68;hemi.color.copy(kCol).lerp(new THREE.Color(0xffffff),0.35);
    ambient.intensity=0.16;
  }
}

/* ================= TILE PROCEDURAL & PHOTO VARIATION ENGINE ================= */
function drawPhotoTile(ctx,img,x,y,w,h,seed,vary){
  let s=seed*7919+13;
  const r=()=>(s=s*16807%2147483647)/2147483647;
  const v=vary/100; // 0.0 to 1.0

  ctx.save();
  ctx.beginPath();
  ctx.rect(x,y,w,h);
  ctx.clip();

  // Randomize orientation (0=normal, 1=mirror X, 2=mirror Y, 3=rotate 180) so veins/grains break repetition
  const flipMode=v>0.05?Math.floor(r()*4):0;
  ctx.translate(x+w/2,y+h/2);
  if(flipMode===1)ctx.scale(-1,1);
  else if(flipMode===2)ctx.scale(1,-1);
  else if(flipMode===3)ctx.scale(-1,-1);

  // Subtle random sub-crop zoom (1.0x to 1.24x) so each tile samples a slightly shifted vein/grain window
  const zoom=1+v*(0.06+r()*0.18);
  const shiftX=(r()-0.5)*w*(zoom-1);
  const shiftY=(r()-0.5)*h*(zoom-1);
  ctx.drawImage(img,-(w*zoom)/2+shiftX,-(h*zoom)/2+shiftY,w*zoom,h*zoom);

  // Per-tile V1-V4 shade & warmth variation overlay controlled by the Tile-to-tile variation slider
  const shade=(r()-0.5)*0.34*v;
  if(shade>0){
    ctx.fillStyle=`rgba(255,250,240,${shade})`;
    ctx.fillRect(-w/2,-h/2,w,h);
  }else if(shade<0){
    ctx.fillStyle=`rgba(28,22,16,${-shade})`;
    ctx.fillRect(-w/2,-h/2,w,h);
  }

  ctx.restore();
}

function drawSingleTile(ctx,x,y,w,h,seed,col,look,vary){
  let s=seed*7919+13;const r=()=>(s=s*16807%2147483647)/2147483647;
  ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();
  ctx.fillStyle=col;ctx.fillRect(x,y,w,h);
  const sh=(r()-.5)*0.28*(vary/100);
  ctx.fillStyle=sh>0?`rgba(255,255,255,${sh})`:`rgba(0,0,0,${-sh})`;
  ctx.fillRect(x,y,w,h);
  if(look==='marble'){
    for(let i=0;i<7;i++){
      ctx.beginPath();ctx.moveTo(x+r()*w,y);
      ctx.bezierCurveTo(x+r()*w,y+h*.35,x+r()*w,y+h*.7,x+r()*w,y+h);
      ctx.strokeStyle=`rgba(95,85,75,${.07+r()*.15})`;ctx.lineWidth=.8+r()*2.5;ctx.stroke();
    }
  }else if(look==='wood'){
    for(let i=0;i<18;i++){
      ctx.fillStyle=r()>.5?'rgba(55,30,12,.12)':'rgba(255,255,255,.08)';
      ctx.fillRect(x,y+r()*h,w,1+r()*3.5);
    }
  }else if(look==='stone'||look==='concrete'){
    for(let i=0;i<450;i++){
      ctx.fillStyle=r()>.5?'rgba(255,255,255,.07)':'rgba(0,0,0,.07)';
      ctx.fillRect(x+r()*w,y+r()*h,2,2);
    }
  }else if(look==='pattern'){
    ctx.strokeStyle='rgba(50,40,30,.18)';ctx.lineWidth=2;
    ctx.strokeRect(x+w*.12,y+h*.12,w*.76,h*.76);
    ctx.beginPath();ctx.arc(x+w/2,y+h/2,Math.min(w,h)*.22,0,PI*2);ctx.stroke();
  }
  ctx.restore();
}

function makeTileMaterial(surfW,surfH){
  const [rawW,rawH]=($('tileSize')?.value||'600,600').split(',').map(Number);
  const rot=$('tileRot')?.value==='90';
  const tw=(rot?rawH:rawW)/FT, th=(rot?rawW:rawH)/FT;
  const col=$('tileColor')?.value||'#f4f1ea', groutCol=$('groutColor')?.value||'#d0ccc4';
  const look=$('tileLook')?.value||'plain', finish=$('finish')?.value||'satin';
  const vary=+($('vary')?.value??45), groutMm=Math.max(0.5,+($('grout')?.value)||2);
  const pattern=$('layPattern')?.value||'grid';

  // Use a 6x6 multi-face atlas (36 unique tile faces) so uploaded photos & procedural tiles never repeat side-by-side
  const cols=6, rows=6;
  const cellW=224, cellH=Math.max(56,Math.round(224*(th/tw)));
  const cw=cols*cellW, ch=rows*cellH;
  const gw=Math.max(2,Math.round((groutMm/(rot?rawH:rawW))*cellW));

  const ac=document.createElement('canvas');ac.width=cw;ac.height=ch;const ag=ac.getContext('2d');
  const nc=document.createElement('canvas');nc.width=cw;nc.height=ch;const ng=nc.getContext('2d');
  ag.fillStyle=groutCol;ag.fillRect(0,0,cw,ch);
  ng.fillStyle='#8080ff';ng.fillRect(0,0,cw,ch);

  for(let r=0;r<rows;r++){
    const offset=(pattern==='brick'&&(r%2===1))?cellW*0.5:0;
    for(let c=-1;c<=cols;c++){
      const tx=c*cellW+offset, ty=r*cellH;
      const tileSeed=((r+3)*19+(c+5)*37);
      if(state.photo){
        drawPhotoTile(ag,state.photo,tx+gw/2,ty+gw/2,cellW-gw,cellH-gw,tileSeed,vary);
      }else{
        drawSingleTile(ag,tx+gw/2,ty+gw/2,cellW-gw,cellH-gw,tileSeed,col,look,vary);
      }
      ng.strokeStyle='#2424a0';ng.lineWidth=gw;ng.strokeRect(tx,ty,cellW,cellH);
    }
  }

  const map=new THREE.CanvasTexture(ac);map.colorSpace=THREE.SRGBColorSpace;
  const nrm=new THREE.CanvasTexture(nc);
  [map,nrm].forEach(t=>{
    t.wrapS=t.wrapT=THREE.RepeatWrapping;
    t.repeat.set(surfW/(tw*cols),surfH/(th*rows));
    if(pattern==='diag'){t.center.set(.5,.5);t.rotation=PI/4;}
    t.anisotropy=8;
  });

  const roughMap={glossy:0.12,satin:0.38,matt:0.78};
  const clearMap={glossy:0.85,satin:0.15,matt:0.0};
  return new THREE.MeshPhysicalMaterial({
    map,normalMap:nrm,normalScale:new THREE.Vector2(0.55,0.55),
    roughness:roughMap[finish]??0.4,metalness:0.02,
    clearcoat:clearMap[finish]??0,clearcoatRoughness:0.12,
    envMapIntensity:finish==='glossy'?0.85:0.45
  });
}

/* ================= REAL-LIFE ROOM KITS & PROPORTIONS ================= */
const ROOM_KITS={
  living:{
    btn1:{label:'+ Sofa (6.8×2.9 ft)',kind:'sofa'},
    btn2:{label:'+ Coffee Table',kind:'coffee_table'},
    preset:(L,W)=>[
      {kind:'sofa',x:0,z:-W/2+2.0,rot:0},
      {kind:'coffee_table',x:0,z:-W/2+4.8,rot:0},
      {kind:'tv_console',x:0,z:W/2-1.1,rot:180}
    ]
  },
  bedroom:{
    btn1:{label:'+ Queen Bed (5.3×6.7 ft)',kind:'bed'},
    btn2:{label:'+ Nightstand',kind:'nightstand'},
    preset:(L,W)=>[
      {kind:'bed',x:0,z:-W/2+3.6,rot:0},
      {kind:'nightstand',x:-3.7,z:-W/2+1.0,rot:0},
      {kind:'nightstand',x:3.7,z:-W/2+1.0,rot:0}
    ]
  },
  kitchen:{
    btn1:{label:'+ Counter (8×2 ft)',kind:'kitchen_counter'},
    btn2:{label:'+ Island (4.5×2.3 ft)',kind:'kitchen_island'},
    preset:(L,W)=>[
      {kind:'kitchen_counter',x:0,z:-W/2+1.15,rot:0},
      {kind:'kitchen_island',x:0,z:1.2,rot:0}
    ]
  },
  bathroom:{
    btn1:{label:'+ Vanity (3×1.6 ft)',kind:'vanity'},
    btn2:{label:'+ Glass Shower',kind:'shower'},
    preset:(L,W)=>[
      {kind:'vanity',x:-L/2+2.0,z:-W/2+0.95,rot:0},
      {kind:'wc',x:0.5,z:-W/2+1.25,rot:0},
      {kind:'shower',x:L/2-1.85,z:-W/2+1.85,rot:0}
    ]
  },
  balcony:{
    btn1:{label:'+ Lounge Chair',kind:'outdoor_chair'},
    btn2:{label:'+ Bistro Table',kind:'bistro_table'},
    preset:(L,W)=>[
      {kind:'outdoor_chair',x:-2.2,z:0,rot:45},
      {kind:'bistro_table',x:0,z:0,rot:0},
      {kind:'outdoor_chair',x:2.2,z:0,rot:-45},
      {kind:'planter',x:0,z:-W/2+0.7,rot:0}
    ]
  },
  porch:{
    btn1:{label:'+ Shoe Cabinet',kind:'shoe_cabinet'},
    btn2:{label:'+ Entry Bench',kind:'entry_bench'},
    preset:(L,W)=>[
      {kind:'shoe_cabinet',x:-L/2+2.0,z:-W/2+0.7,rot:0},
      {kind:'entry_bench',x:L/2-2.2,z:-W/2+0.8,rot:0},
      {kind:'planter',x:L/2-0.8,z:W/2-0.8,rot:0}
    ]
  },
  driveway:{
    btn1:{label:'+ Car (14.2×5.8 ft)',kind:'car'},
    btn2:{label:'+ Wheel Stopper',kind:'stopper'},
    preset:(L,W)=>[
      {kind:'car',x:0,z:0,rot:0},
      {kind:'stopper',x:-2.0,z:-W/2+1.4,rot:0},
      {kind:'stopper',x:2.0,z:-W/2+1.4,rot:0}
    ]
  }
};

function syncRoomControls(){
  const rt=$('roomType')?.value||'living';
  const kit=ROOM_KITS[rt]||ROOM_KITS.living;
  if($('addItem1')){$('addItem1').textContent=kit.btn1.label;$('addItem1').dataset.kind=kit.btn1.kind;}
  if($('addItem2')){$('addItem2').textContent=kit.btn2.label;$('addItem2').dataset.kind=kit.btn2.kind;}
}

function loadAuthenticRoom(silent=false){
  const {L,W}=getDims();
  const rt=$('roomType')?.value||'living';
  const kit=ROOM_KITS[rt]||ROOM_KITS.living;
  const margin=0.8;
  state.layout=kit.preset(L,W).map(item=>({
    id:makeId(),
    kind:item.kind,
    x:Math.max(-L/2+margin,Math.min(L/2-margin,item.x)),
    z:Math.max(-W/2+margin,Math.min(W/2-margin,item.z)),
    rot:item.rot||0
  }));
  state.sel=null;
  updateSelCard();
  buildFurniture();
  updateSummaries();
  if(!silent)toast(`Loaded authentic ${$('roomType')?.selectedOptions?.[0]?.text||rt} layout`);
}

/* ================= WALL BUILDER WITH TRUE CUTOUT OPENINGS ================= */
function createWallWithHoles(wallWidth,wallHeight,wallThick,wallOpenings,mat,uvScaleW=null,uvScaleH=null){
  const shape=new THREE.Shape();
  const hw=wallWidth/2;
  shape.moveTo(-hw,0);
  shape.lineTo(hw,0);
  shape.lineTo(hw,wallHeight);
  shape.lineTo(-hw,wallHeight);
  shape.closePath();

  wallOpenings.forEach(op=>{
    const isDoor=op.kind==='door';
    const oh=Math.min(op.h,wallHeight-0.15);
    const sill=isDoor?0:Math.max(0.05,Math.min(op.sill,wallHeight-oh-0.05));
    const ow=Math.min(op.w,wallWidth-0.2);
    const x1=Math.max(-hw+0.05,op.pos-ow/2);
    const x2=Math.min(hw-0.05,op.pos+ow/2);
    const y1=sill;
    const y2=sill+oh;
    if(x2>x1+0.05&&y2>y1+0.05){
      const hole=new THREE.Path();
      hole.moveTo(x1,y1);
      hole.lineTo(x2,y1);
      hole.lineTo(x2,y2);
      hole.lineTo(x1,y2);
      hole.closePath();
      shape.holes.push(hole);
    }
  });

  const geo=new THREE.ExtrudeGeometry(shape,{depth:wallThick,bevelEnabled:false,steps:1});
  geo.translate(0,0,-wallThick/2);

  if(uvScaleW&&uvScaleH){
    const pos=geo.attributes.position;
    const uv=geo.attributes.uv;
    for(let i=0;i<pos.count;i++){
      uv.setXY(i,(pos.getX(i)+hw)/uvScaleW,pos.getY(i)/uvScaleH);
    }
    uv.needsUpdate=true;
  }

  const mesh=new THREE.Mesh(geo,mat);
  mesh.castShadow=true;
  mesh.receiveShadow=true;
  return mesh;
}

/* ================= BUILD ROOM, OPENINGS & FURNITURE ================= */
const wallMeshes=[];
function buildRoom(){
  const d=getDims();state.dim=d;
  const {L,W,H}=d;
  const wallMat=M($('wallColor')?.value||'#e5e0d6',0.88);
  const wMode=$('wallTileMode')?.value||'skirt';

  clr(floorG);clr(walls);wallMeshes.length=0;
  buildExterior();

  const floorMat=makeTileMaterial(L,W);
  const floor=new THREE.Mesh(new THREE.BoxGeometry(L,0.16,W),floorMat);
  floor.position.y=-0.08;floor.receiveShadow=true;floorG.add(floor);

  const t=0.35;
  const specs=[
    {name:'back',w:L+t*2,h:H,d:t,x:0,y:0,z:-W/2-t/2,nx:0,nz:1,rotY:0,span:L},
    {name:'front',w:L+t*2,h:H,d:t,x:0,y:0,z:W/2+t/2,nx:0,nz:-1,rotY:PI,span:L},
    {name:'left',w:W,h:H,d:t,x:-L/2-t/2,y:0,z:0,nx:1,nz:0,rotY:R,span:W},
    {name:'right',w:W,h:H,d:t,x:L/2+t/2,y:0,z:0,nx:-1,nz:0,rotY:-R,span:W}
  ];

  specs.forEach(s=>{
    const wg=new THREE.Group();
    wg.userData={wallName:s.name,nx:s.nx,nz:s.nz};

    const localOps=state.openings
      .filter(op=>op.wall===s.name)
      .map(op=>({
        ...op,
        pos:(s.name==='front'||s.name==='left')?-op.pos:op.pos
      }));

    const wallMesh=createWallWithHoles(s.w,s.h,s.d,localOps,wallMat);
    wallMesh.position.set(s.x,s.y,s.z);
    wallMesh.rotation.y=s.rotY;
    wg.add(wallMesh);

    if(wMode!=='none'){
      const th=wMode==='skirt'?0.34:(wMode==='dado'?Math.min(4,H):H);
      const tileM=makeTileMaterial(s.span,th);
      const tileSlab=createWallWithHoles(s.span,th,0.03,localOps,tileM,s.span,th);
      const isZ=(s.name==='back'||s.name==='front');
      const sx=isZ?0:(s.x+s.nx*(t/2+0.016));
      const sz=isZ?(s.z+s.nz*(t/2+0.016)):0;
      tileSlab.position.set(sx,0,sz);
      tileSlab.rotation.y=s.rotY;
      wg.add(tileSlab);
    }

    walls.add(wg);wallMeshes.push(wg);
  });

  buildOpenings();
  buildFurniture();
  updateCalculator();
  updateSummaries();
}

function buildOpenings(){
  clr(openG);
  const {L,W,H}=state.dim;
  const woodM=M($('woodColor')?.value||'#7a573e',0.45,0.05);
  const glassM=new THREE.MeshPhysicalMaterial({
    color:'#cce6f4',roughness:0.06,transmission:0.75,
    transparent:true,opacity:0.32,depthWrite:false
  });

  state.openings.forEach(op=>{
    const g=new THREE.Group();
    g.userData={ref:op,type:'opening'};
    const isDoor=op.kind==='door';
    const oh=Math.min(op.h,H-0.15);
    const sill=isDoor?0:Math.max(0.05,Math.min(op.sill,H-oh-0.05));
    const fd=0.40;

    P(g,woodM,op.w,0.14,fd,0,sill+oh-0.14,0);
    P(g,woodM,0.14,oh,fd,-op.w/2+0.07,sill,0);
    P(g,woodM,0.14,oh,fd,op.w/2-0.07,sill,0);
    if(!isDoor)P(g,woodM,op.w,0.14,fd,0,sill,0);

    if(isDoor){
      const leafW=op.w-0.28;
      const leafH=oh-0.16;
      const pivot=new THREE.Group();
      pivot.position.set(-leafW/2,0.02,0.12);
      pivot.rotation.y=-0.62;
      P(pivot,woodM,leafW,leafH,0.11,leafW/2,0,0);
      P(pivot,M('#d4af37',0.25,0.85),0.08,0.35,0.22,leafW-0.22,3.1,0);
      g.add(pivot);
    }else{
      P(g,glassM,op.w-0.28,oh-0.28,0.03,0,sill+0.14,0);
      P(g,woodM,0.08,oh-0.28,0.14,0,sill+0.14,0);
    }

    if(op.wall==='back'){g.position.set(op.pos,0,-W/2-0.175);g.rotation.y=0;}
    else if(op.wall==='front'){g.position.set(op.pos,0,W/2+0.175);g.rotation.y=PI;}
    else if(op.wall==='left'){g.position.set(-L/2-0.175,0,op.pos);g.rotation.y=R;}
    else if(op.wall==='right'){g.position.set(L/2+0.175,0,op.pos);g.rotation.y=-R;}

    applySelectionOpacity(g,state.sel===op);
    openG.add(g);
  });
}

function buildFurniture(){
  clr(furn);
  const woodM=M($('woodColor')?.value||'#7a573e',0.48);
  const fabM=M('#58656e',0.86);
  const cushM=M('#8e989e',0.80);
  const linenM=M('#ebe7df',0.82);
  const stoneTopM=M('#f2efe9',0.18,0.04);
  const darkCabM=M('#3b444b',0.45);
  const chromeM=M('#cfd6dc',0.2,0.88);
  const ceramicM=M('#f8f9fa',0.15);
  const glassM=new THREE.MeshPhysicalMaterial({color:'#bfe0f0',roughness:0.06,transparent:true,opacity:0.42});
  const plantM=M('#3f6b48',0.75);
  const carPaintM=M('#2d3842',0.22,0.55);
  const tireM=M('#1b1e21',0.85);

  state.layout.forEach(item=>{
    const g=new THREE.Group();
    g.userData={ref:item,type:'furn'};

    switch(item.kind){
      case 'sofa':
        P(g,woodM,6.8,0.35,2.9,0,0,0,true);
        P(g,fabM,6.8,1.10,2.8,0,0.35,0,true);
        P(g,fabM,6.8,1.35,0.55,0,1.35,-1.12,true);
        P(g,fabM,0.55,1.25,2.8,-3.12,0.85,0,true);
        P(g,fabM,0.55,1.25,2.8,3.12,0.85,0,true);
        P(g,cushM,2.75,0.38,2.1,-1.4,1.45,0.22,true);
        P(g,cushM,2.75,0.38,2.1,1.4,1.45,0.22,true);
        break;
      case 'coffee_table':
        P(g,stoneTopM,3.8,0.14,1.9,0,1.26,0,true);
        [[-1.65,-0.75],[1.65,-0.75],[-1.65,0.75],[1.65,0.75]].forEach(([lx,lz])=>P(g,woodM,0.14,1.26,0.14,lx,0,lz));
        break;
      case 'tv_console':
        P(g,woodM,5.5,1.45,1.3,0,0.15,0,true);
        P(g,M('#14171a',0.2,0.4),4.6,2.6,0.14,0,2.1,0);
        break;
      case 'bed':
        P(g,woodM,5.5,0.65,6.8,0,0,0,true);
        P(g,woodM,5.6,3.6,0.32,0,0,-3.25,true);
        P(g,linenM,5.2,1.15,6.4,0,0.65,0.1,true);
        P(g,cushM,5.25,0.55,3.8,0,1.35,1.35,true);
        P(g,linenM,2.1,0.35,1.3,-1.3,1.8,-2.2,true);
        P(g,linenM,2.1,0.35,1.3,1.3,1.8,-2.2,true);
        break;
      case 'nightstand':
        P(g,woodM,1.6,1.65,1.4,0,0.15,0,true);
        break;
      case 'kitchen_counter':
        P(g,darkCabM,8.0,2.70,1.95,0,0,0);
        P(g,stoneTopM,8.1,0.15,2.05,0,2.70,0.03);
        P(g,chromeM,1.8,0.06,1.2,1.5,2.85,0);
        P(g,chromeM,0.12,0.85,0.12,1.5,2.88,-0.45);
        break;
      case 'kitchen_island':
        P(g,darkCabM,4.5,2.70,2.1,0,0,0);
        P(g,stoneTopM,4.7,0.15,2.45,0,2.70,0.1);
        break;
      case 'vanity':
        P(g,woodM,3.0,1.9,1.6,0,0.65,0,true);
        P(g,stoneTopM,3.1,0.12,1.68,0,2.55,0.02);
        P(g,ceramicM,1.5,0.35,1.1,0,2.67,0,true);
        P(g,chromeM,0.1,0.55,0.1,0,2.67,-0.55);
        break;
      case 'shower':
        P(g,stoneTopM,3.3,0.18,3.3,0,0,0);
        P(g,glassM,0.06,6.6,3.2,-1.62,0.18,0);
        P(g,glassM,3.2,6.6,0.06,0,0.18,1.62);
        P(g,chromeM,0.12,0.12,0.9,0,6.2,-1.15);
        break;
      case 'wc':
        P(g,ceramicM,1.2,1.3,1.8,0,0,0.15,true);
        P(g,ceramicM,1.35,1.25,0.65,0,1.25,-0.75,true);
        break;
      case 'outdoor_chair':
        P(g,woodM,2.1,1.35,2.1,0,0,0,true);
        P(g,woodM,2.1,1.3,0.28,0,1.35,-0.9,true);
        P(g,cushM,1.8,0.25,1.7,0,1.35,0.1,true);
        break;
      case 'bistro_table':
        C(g,woodM,1.0,0.12,0,2.18,0);
        C(g,chromeM,0.12,2.18,0,0,0);
        C(g,chromeM,0.65,0.08,0,0,0);
        break;
      case 'planter':
        P(g,M('#6e685f',0.85),3.0,1.3,1.0,0,0,0);
        P(g,plantM,2.6,0.9,0.75,0,1.25,0,true);
        break;
      case 'shoe_cabinet':
        P(g,woodM,3.2,2.85,1.1,0,0.15,0,true);
        break;
      case 'entry_bench':
        P(g,woodM,3.5,1.25,1.3,0,0,0,true);
        P(g,cushM,3.3,0.25,1.2,0,1.25,0,true);
        break;
      case 'car':
        P(g,carPaintM,5.8,2.1,14.2,0,0.85,0,true);
        P(g,carPaintM,5.0,1.8,7.6,0,2.95,-0.4,true);
        P(g,glassM,4.8,1.35,7.1,0,3.1,-0.4);
        [[-2.75,-4.4],[2.75,-4.4],[-2.75,4.4],[2.75,4.4]].forEach(([wx,wz])=>{
          const w=C(g,tireM,1.05,0.75,wx,0,wz);
          w.rotation.z=R;w.position.y=1.05;
        });
        break;
      case 'stopper':
        P(g,M('#d4a83b',0.7),1.8,0.35,0.5,0,0,0,true);
        break;
    }

    g.position.set(item.x,0,item.z);
    g.rotation.y=(item.rot||0)*PI/180;
    applySelectionOpacity(g,state.sel===item);
    furn.add(g);
  });
}

/* ================= CALCULATOR & SUMMARIES ================= */
function updateCalculator(){
  const {L,W}=state.dim;
  const [rw,rh]=($('tileSize')?.value||'600,600').split(',').map(Number);
  const area=L*W;
  const wasteArea=area*1.1;
  const tileSqFt=(rw/FT)*(rh/FT);
  const count=Math.ceil(wasteArea/tileSqFt);
  if($('calcArea'))$('calcArea').textContent=`${area.toFixed(1)} sq.ft`;
  if($('calcWaste'))$('calcWaste').textContent=`${wasteArea.toFixed(1)} sq.ft`;
  if($('calcCount'))$('calcCount').textContent=`${count} pcs`;
}

function updateSummaries(){
  const {L,W,H}=state.dim;
  if($('sumSpace'))$('sumSpace').textContent=`${L}×${W}×${H} ft`;
  const [rw,rh]=($('tileSize')?.value||'600,600').split(',');
  if($('sumTiles'))$('sumTiles').textContent=`${rw}×${rh} · ${$('finish')?.value||'satin'}`;
  if($('sumStyle'))$('sumStyle').textContent=`${$('kelvinRange')?.value||4000}K`;
  if($('sumObjects'))$('sumObjects').textContent=`${state.openings.length+state.layout.length} items`;
}

/* ================= SEPARATED CAMERA MODES ================= */
function syncToolbarActive(){
  if($('viewEye'))$('viewEye').classList.toggle('active',state.viewMode==='dollhouse');
  if($('cutawayBtn'))$('cutawayBtn').classList.toggle('active',state.viewMode==='exterior');
  if($('viewTop'))$('viewTop').classList.toggle('active',state.viewMode==='top');
  if($('view3d'))$('view3d').classList.toggle('active',state.viewMode==='dollhouse');
}

function setView(mode){
  state.viewMode=mode;
  const {L,W,H}=state.dim;
  syncToolbarActive();

  if(mode==='dollhouse'){
    const eyeH=Math.min(H*0.52,5.4);
    const maxSafeRadius=Math.max(0.25,Math.min(L,W)/2-1.8);
    controls.enablePan=false;
    controls.minDistance=0.15;
    controls.maxDistance=maxSafeRadius;
    controls.minPolarAngle=0.22;
    controls.maxPolarAngle=PI*0.72;
    controls.target.set(0,eyeH,0);
    camera.position.set(0.01,eyeH+0.35,Math.min(1.2,maxSafeRadius*0.65));
  }else if(mode==='exterior'){
    const maxD=Math.max(L,W);
    controls.enablePan=true;
    controls.minDistance=3.0;
    controls.maxDistance=90;
    controls.minPolarAngle=0.05;
    controls.maxPolarAngle=PI/2.03;
    controls.target.set(0,H*0.32,0);
    camera.position.set(maxD*1.12,H*1.25,maxD*1.18);
  }else if(mode==='top'){
    controls.enablePan=true;
    controls.minDistance=3.0;
    controls.maxDistance=90;
    controls.minPolarAngle=0.0;
    controls.maxPolarAngle=0.35;
    controls.target.set(0,0,0);
    camera.position.set(0,Math.max(L,W)*1.45,0.05);
  }
  controls.update();
}

/* ================= UNDO / REDO / STORAGE ================= */
function getSnapshot(){
  return JSON.stringify({
    roomType:$('roomType')?.value,dim:state.dim,openings:state.openings,layout:state.layout,
    tileSize:$('tileSize')?.value,tileColor:$('tileColor')?.value,groutColor:$('groutColor')?.value,
    tileLook:$('tileLook')?.value,finish:$('finish')?.value,layPattern:$('layPattern')?.value,
    tileRot:$('tileRot')?.value,wallTileMode:$('wallTileMode')?.value,wallColor:$('wallColor')?.value,
    kelvin:$('kelvinRange')?.value
  });
}
function pushHist(){
  hist.past.push(getSnapshot());
  if(hist.past.length>30)hist.past.shift();
  hist.future.length=0;
}
function restoreSnap(str){
  const s=JSON.parse(str);
  if(s.roomType&&$('roomType'))$('roomType').value=s.roomType;
  if($('length'))$('length').value=s.dim.L;if($('width'))$('width').value=s.dim.W;if($('height'))$('height').value=s.dim.H;
  if($('tileSize'))$('tileSize').value=s.tileSize;if($('tileColor'))$('tileColor').value=s.tileColor;if($('groutColor'))$('groutColor').value=s.groutColor;
  if($('tileLook'))$('tileLook').value=s.tileLook;if($('finish'))$('finish').value=s.finish;if($('layPattern'))$('layPattern').value=s.layPattern;
  if($('tileRot'))$('tileRot').value=s.tileRot;if($('wallTileMode'))$('wallTileMode').value=s.wallTileMode;if($('wallColor'))$('wallColor').value=s.wallColor;
  if(s.kelvin&&$('kelvinRange'))$('kelvinRange').value=s.kelvin;
  state.openings=s.openings;state.layout=s.layout;state.sel=null;
  syncRoomControls();syncSwatches();applyLighting();updateSelCard();buildRoom();
}

/* ================= SELECTION & DRAGGING ================= */
const ray=new THREE.Raycaster(),ptr=new THREE.Vector2(),floorPlane=new THREE.Plane(new THREE.Vector3(0,1,0),0);
let dragging=null;

function updateSelCard(){
  const card=$('selCard');
  if(!card)return;
  if(!state.sel){card.classList.remove('show');return;}
  card.classList.add('show');
  const isOp=!!state.sel.wall;
  const label=isOp?(state.sel.kind==='door'?'Door':'Window'):state.sel.kind.replace('_',' ');
  if($('selName'))$('selName').textContent=`${label} (30% Opacity)`;
  if($('opFields'))$('opFields').style.display=isOp?'block':'none';
  if($('opFields2'))$('opFields2').style.display=isOp?'block':'none';
  if($('opFields3'))$('opFields3').style.display=(isOp&&state.sel.kind==='win')?'block':'none';
  if(isOp){
    if($('sW'))$('sW').value=state.sel.w;if($('sH'))$('sH').value=state.sel.h;if($('sS'))$('sS').value=state.sel.sill;
  }
}

function getHit(e){
  const rect=renderer.domElement.getBoundingClientRect();
  ptr.x=((e.clientX-rect.left)/rect.width)*2-1;
  ptr.y=-((e.clientY-rect.top)/rect.height)*2+1;
  ray.setFromCamera(ptr,camera);
  const hits=ray.intersectObjects([...openG.children,...furn.children],true);
  for(const h of hits){
    let o=h.object;
    while(o&&!o.userData?.ref)o=o.parent;
    if(o)return o.userData.ref;
  }
  return null;
}

renderer.domElement.addEventListener('pointerdown',e=>{
  if(!state.selectMode)return;
  const hit=getHit(e);
  state.sel=hit;
  updateSelCard();buildOpenings();buildFurniture();
  if(hit){dragging=hit;controls.enabled=false;pushHist();}
});

renderer.domElement.addEventListener('pointermove',e=>{
  if(!dragging)return;
  const rect=renderer.domElement.getBoundingClientRect();
  ptr.x=((e.clientX-rect.left)/rect.width)*2-1;
  ptr.y=-((e.clientY-rect.top)/rect.height)*2+1;
  ray.setFromCamera(ptr,camera);
  const pt=new THREE.Vector3();
  if(!ray.ray.intersectPlane(floorPlane,pt))return;
  const {L,W}=state.dim;
  if(dragging.wall){
    if(dragging.wall==='back'||dragging.wall==='front'){
      dragging.pos=Math.max(-L/2+dragging.w/2,Math.min(L/2-dragging.w/2,pt.x));
    }else{
      dragging.pos=Math.max(-W/2+dragging.w/2,Math.min(W/2-dragging.w/2,pt.z));
    }
    buildRoom();
  }else{
    dragging.x=Math.max(-L/2+0.8,Math.min(L/2-0.8,pt.x));
    dragging.z=Math.max(-W/2+0.8,Math.min(W/2-0.8,pt.z));
    buildFurniture();
  }
});

window.addEventListener('pointerup',()=>{if(dragging){dragging=null;controls.enabled=true;}});

/* ================= COLOR PICKER & SWATCHES ================= */
let activeColorInput=null;
function syncSwatches(){
  document.querySelectorAll('.sw').forEach(btn=>{
    const inp=$(btn.dataset.c);
    if(inp)btn.style.setProperty('--c',inp.value);
  });
}
function initPresetChips(containerId,colors,targetId){
  const box=$(containerId);
  if(!box)return;
  colors.forEach(c=>{
    const b=document.createElement('button');b.type='button';b.style.background=c;b.title=c;
    b.onclick=()=>{pushHist();if($(targetId))$(targetId).value=c;syncSwatches();buildRoom();};
    box.appendChild(b);
  });
}
initPresetChips('tilePresets',['#f4f1ea','#d8cfc0','#c7b99e','#a89b8c','#7d848a','#4a5056','#8c6244','#3b4d47'],'tileColor');
initPresetChips('groutPresets',['#f5f5f5','#d0ccc4','#9e9a92','#77736c','#4d4a46','#242424'],'groutColor');

document.querySelectorAll('.sw').forEach(btn=>{
  btn.onclick=()=>{
    activeColorInput=$(btn.dataset.c);
    if(!activeColorInput)return;
    const hex=activeColorInput.value;
    if($('fX'))$('fX').value=hex;if($('cpOld'))$('cpOld').style.background=hex;if($('cpNew'))$('cpNew').style.background=hex;
    if($('cp'))$('cp').hidden=false;
  };
});
if($('fX'))$('fX').oninput=e=>{if(/^#[0-9a-fA-F]{6}$/.test(e.target.value)&&$('cpNew'))$('cpNew').style.background=e.target.value;};
const swl=$('swl');
if(swl){
  ['#ffffff','#f4f1ea','#e5e0d6','#c7b99e','#a68a64','#7a573e','#5b6770','#2c353d','#1a1a1a'].forEach(c=>{
    const i=document.createElement('i');i.style.background=c;
    i.onclick=()=>{if($('fX'))$('fX').value=c;if($('cpNew'))$('cpNew').style.background=c;};
    swl.appendChild(i);
  });
}
if($('cpOk'))$('cpOk').onclick=()=>{
  if(activeColorInput&&/^#[0-9a-fA-F]{6}$/.test($('fX')?.value||'')){
    pushHist();activeColorInput.value=$('fX').value;syncSwatches();buildRoom();
  }
  if($('cp'))$('cp').hidden=true;
};

/* ================= UI WIRING ================= */
document.querySelectorAll('.acc-head').forEach(h=>h.onclick=()=>h.parentElement.classList.toggle('open'));

['length','width','height'].forEach(id=>{
  if($(id))$(id).addEventListener('change',()=>{
    pushHist();
    buildRoom();
    setView(state.viewMode);
  });
});

['tileSize','layPattern','tileRot','wallTileMode','tileLook','finish','grout','wallColor','woodColor'].forEach(id=>{
  if($(id))$(id).addEventListener('change',()=>{pushHist();buildRoom();});
});

if($('vary')){
  $('vary').addEventListener('input',()=>{buildRoom();});
  $('vary').addEventListener('change',()=>{pushHist();buildRoom();});
}

if($('roomType'))$('roomType').addEventListener('change',()=>{
  pushHist();
  syncRoomControls();
  loadAuthenticRoom(false);
});
if($('loadPreset'))$('loadPreset').onclick=()=>{pushHist();loadAuthenticRoom(false);};

if($('kelvinRange'))$('kelvinRange').addEventListener('input',()=>{applyLighting();updateSummaries();});
document.querySelectorAll('#kelvinChips button').forEach(btn=>{
  btn.onclick=()=>{if($('kelvinRange'))$('kelvinRange').value=btn.dataset.k;applyLighting();updateSummaries();};
});

if($('tileImage'))$('tileImage').addEventListener('change',e=>{
  const file=e.target.files?.[0];if(!file)return;
  const img=new Image();
  img.onload=()=>{state.photo=img;buildRoom();toast('Custom tile texture applied with multi-face variation');};
  img.src=URL.createObjectURL(file);
});
if($('removePhoto'))$('removePhoto').onclick=()=>{state.photo=null;if($('tileImage'))$('tileImage').value='';buildRoom();toast('Custom photo removed');};

if($('addDoor'))$('addDoor').onclick=()=>{pushHist();state.openings.push({id:makeId(),kind:'door',wall:'back',pos:0,w:3.0,h:7.0,sill:0});buildRoom();toast('Standard 3×7 ft door added');};
if($('addWin'))$('addWin').onclick=()=>{pushHist();state.openings.push({id:makeId(),kind:'win',wall:'right',pos:0,w:4.0,h:4.0,sill:3.0});buildRoom();toast('4×4 ft window added');};
if($('addItem1'))$('addItem1').onclick=()=>{const k=$('addItem1').dataset.kind;pushHist();state.layout.push({id:makeId(),kind:k,x:0,z:0,rot:0});buildFurniture();updateSummaries();toast(`Added ${k.replace('_',' ')}`);};
if($('addItem2'))$('addItem2').onclick=()=>{const k=$('addItem2').dataset.kind;pushHist();state.layout.push({id:makeId(),kind:k,x:1,z:1,rot:0});buildFurniture();updateSummaries();toast(`Added ${k.replace('_',' ')}`);};

if($('selMode'))$('selMode').onclick=()=>{
  state.selectMode=!state.selectMode;
  $('selMode').classList.toggle('active',state.selectMode);
  if(!state.selectMode){state.sel=null;updateSelCard();buildOpenings();buildFurniture();}
  toast(state.selectMode?'Select ON: tap item (30% opacity) to drag':'Select OFF');
};

if($('viewEye'))$('viewEye').onclick=()=>{
  setView('dollhouse');
  toast('Dollhouse Interior View (Center 360°)');
};
if($('view3d'))$('view3d').onclick=()=>{
  setView('dollhouse');
  toast('Dollhouse Interior View (Center 360°)');
};
if($('cutawayBtn'))$('cutawayBtn').onclick=()=>{
  setView('exterior');
  toast('Exterior View (Outside Room)');
};
if($('viewTop'))$('viewTop').onclick=()=>{
  setView('top');
  toast('Top Floor Plan View');
};

if($('nightMode'))$('nightMode').onclick=()=>{
  state.night=!state.night;
  document.documentElement.dataset.theme=state.night?'night':'';
  $('nightMode').classList.toggle('active',state.night);
  applyLighting();
};
if($('snapBtn'))$('snapBtn').onclick=()=>{
  renderer.render(scene,camera);
  const a=document.createElement('a');
  a.download=`true-surface-${state.dim.L}x${state.dim.W}ft-${$('kelvinRange')?.value||4000}K.png`;
  a.href=renderer.domElement.toDataURL('image/png');
  a.click();
  toast('PNG snapshot saved');
};

if($('sW'))$('sW').onchange=()=>{if(state.sel){state.sel.w=+$('sW').value||3;buildRoom();}};
if($('sH'))$('sH').onchange=()=>{if(state.sel){state.sel.h=+$('sH').value||4;buildRoom();}};
if($('sS'))$('sS').onchange=()=>{if(state.sel){state.sel.sill=+$('sS').value||0;buildRoom();}};
if($('selRot'))$('selRot').onclick=()=>{
  if(!state.sel)return;
  if(state.sel.wall){
    const order=['back','right','front','left'];
    state.sel.wall=order[(order.indexOf(state.sel.wall)+1)%4];
    state.sel.pos=0;buildRoom();
  }else{
    state.sel.rot=((state.sel.rot||0)+90)%360;buildFurniture();
  }
};
if($('selDel'))$('selDel').onclick=()=>{
  if(!state.sel)return;
  pushHist();
  state.openings=state.openings.filter(x=>x!==state.sel);
  state.layout=state.layout.filter(x=>x!==state.sel);
  state.sel=null;updateSelCard();buildRoom();
};
if($('selClose'))$('selClose').onclick=()=>{state.sel=null;updateSelCard();buildOpenings();buildFurniture();};

if($('undo'))$('undo').onclick=()=>{if(!hist.past.length)return;hist.future.push(getSnapshot());restoreSnap(hist.past.pop());};
if($('redo'))$('redo').onclick=()=>{if(!hist.future.length)return;pushHist();restoreSnap(hist.future.pop());};
if($('save'))$('save').onclick=()=>{localStorage.setItem('true_surface_v3',getSnapshot());toast('Design saved');};
if($('load'))$('load').onclick=()=>{const d=localStorage.getItem('true_surface_v3');if(!d)return toast('No saved design');restoreSnap(d);toast('Design loaded');};

window.addEventListener('resize',()=>{
  const w=Math.max(1,dom.clientWidth),h=Math.max(1,dom.clientHeight);
  camera.aspect=w/h;camera.updateProjectionMatrix();renderer.setSize(w,h);
});

/* ================= RENDER LOOP ================= */
const camDir=new THREE.Vector3();
function animate(){
  requestAnimationFrame(animate);
  controls.update();

  if(state.viewMode==='exterior'){
    camera.getWorldDirection(camDir);
    wallMeshes.forEach(wg=>{
      const dot=camDir.x*wg.userData.nx+camDir.z*wg.userData.nz;
      wg.visible=(dot<0.25);
    });
  }else{
    wallMeshes.forEach(wg=>wg.visible=true);
  }

  renderer.render(scene,camera);
}

syncRoomControls();
syncSwatches();
applyLighting();
buildRoom();
loadAuthenticRoom(true);
setView('dollhouse');
animate();
