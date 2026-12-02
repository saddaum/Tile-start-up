/* hero-fx.js: dot-matrix dissolve behind the existing .hero section.
   Needs hero.jpg in the same folder. Add before </body> in index.html:
   <script src="hero-fx.js"></script> */
(function () {
  var HERO_IMAGE = 'hero.jpg';
  var DOT_COLOR  = [1.0, 1.0, 1.0];   // white. Gold: [0.83, 0.69, 0.36]
  var DOT_SIZE   = 9;                 // smaller = finer dots

  var hero = document.querySelector('.hero');
  if (!hero) return;
  var reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  var style = document.createElement('style');
  style.textContent =
    '.hero{overflow:hidden}' +
    '#heroFx,.fx-fallback,.fx-shade{position:absolute;inset:0;width:100%;height:100%;display:block}' +
    '#heroFx{z-index:0}' +
    '.fx-fallback{z-index:0;object-fit:cover;display:none}' +
    '.hero.fx-off #heroFx{display:none}' +
    '.hero.fx-off .fx-fallback{display:block}' +
    '.fx-shade{z-index:1;pointer-events:none;background:' +
      'linear-gradient(to bottom,rgba(9,9,11,0) 70%,#09090b 100%),' +
      'radial-gradient(ellipse at center,rgba(9,9,11,.72) 0%,rgba(9,9,11,.45) 55%,rgba(9,9,11,.2) 100%)}' +
    '.hero .brand-tag,.hero h1,.hero p{position:relative;z-index:2}' +
    '.hero .scroll-arrow{z-index:2}';
  document.head.appendChild(style);

  var canvas = document.createElement('canvas');
  canvas.id = 'heroFx'; canvas.setAttribute('aria-hidden', 'true');
  var fb = document.createElement('img');
  fb.className = 'fx-fallback'; fb.alt = '';
  var shade = document.createElement('div');
  shade.className = 'fx-shade';
  hero.insertBefore(shade, hero.firstChild);
  hero.insertBefore(fb, hero.firstChild);
  hero.insertBefore(canvas, hero.firstChild);

  var VERT = 'attribute vec2 p;varying vec2 vUv;void main(){vUv=p*0.5+0.5;gl_Position=vec4(p,0.0,1.0);}';
  var FRAG = [
    'precision mediump float;',
    'varying vec2 vUv;',
    'uniform sampler2D uTex;',
    'uniform vec2 uRes,uImg;',
    'uniform float uTime,uMouse,uCell;',
    'uniform vec3 uDot;',
    'float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}',
    'vec2 cover(vec2 uv){float ra=uRes.x/uRes.y,ia=uImg.x/uImg.y;',
    '  vec2 s=ra>ia?vec2(1.0,ia/ra):vec2(ra/ia,1.0);return (uv-0.5)*s+0.5;}',
    'void main(){',
    '  vec2 frag=vUv*uRes;',
    '  vec2 cell=floor(frag/uCell);',
    '  vec2 cuv=(cell+0.5)*uCell/uRes;',
    '  vec3 img=texture2D(uTex,cover(vUv)).rgb;',
    '  vec3 cc=texture2D(uTex,cover(cuv)).rgb;',
    '  float lum=dot(cc,vec3(0.299,0.587,0.114));',
    '  float edge=0.55+(uMouse-0.5)*0.12+sin(vUv.y*6.0+uTime*0.6)*0.02;',
    '  float m=smoothstep(edge-0.10,edge+0.10,vUv.x+h(cell)*0.12-0.06);',
    '  vec2 f=fract(frag/uCell)-0.5;',
    '  float pulse=0.5+0.5*sin(uTime*1.6+cell.x*0.12-cell.y*0.07+h(cell)*6.28);',
    '  float r=(0.12+0.36*lum)*(0.65+0.35*pulse);',
    '  float d=1.0-smoothstep(r-0.08,r,length(f));',
    '  vec3 dots=uDot*d*(0.4+0.6*lum+0.3*pulse);',
    '  float mid=m*(1.0-m)*4.0;',
    '  vec3 blocky=mix(img,cc,smoothstep(0.0,0.6,mid));',
    '  gl_FragColor=vec4(mix(blocky,dots,smoothstep(0.35,0.9,m)),1.0);',
    '}'
  ].join('\n');

  function placeholder() {
    var c = document.createElement('canvas'); c.width = 1400; c.height = 900;
    var g = c.getContext('2d'), n = 140, x, y;
    g.fillStyle = '#6b6258'; g.fillRect(0, 0, c.width, c.height);
    for (y = 0; y < c.height; y += n) for (x = 0; x < c.width; x += n) {
      var t = 200 + Math.random() * 40;
      var gr = g.createLinearGradient(x, y, x + n, y + n);
      gr.addColorStop(0, 'rgb(' + t + ',' + (t - 14) + ',' + (t - 34) + ')');
      gr.addColorStop(1, 'rgb(' + (t - 30) + ',' + (t - 42) + ',' + (t - 60) + ')');
      g.fillStyle = gr; g.fillRect(x + 3, y + 3, n - 6, n - 6);
    }
    return c;
  }

  function useFallback(src) { fb.src = src; hero.classList.add('fx-off'); }

  function start(source, w, h, fbSrc) {
    var gl = canvas.getContext('webgl', { antialias: false, alpha: false });
    if (!gl) return useFallback(fbSrc);

    function sh(type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; }
    var prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return useFallback(fbSrc);
    gl.useProgram(prog);

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source); }
    catch (e) { return useFallback(fbSrc); }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    function U(n) { return gl.getUniformLocation(prog, n); }
    var uRes = U('uRes'), uTime = U('uTime'), uMouse = U('uMouse'), uCell = U('uCell');
    gl.uniform2f(U('uImg'), w, h);
    gl.uniform3f(U('uDot'), DOT_COLOR[0], DOT_COLOR[1], DOT_COLOR[2]);

    var visible = true, mouse = 0.5, target = 0.5, last = 0;

    function resize() {
      var dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(canvas.clientWidth * dpr);
      canvas.height = Math.round(canvas.clientHeight * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uCell, DOT_SIZE * dpr);
    }
    function draw(t) {
      mouse += (target - mouse) * 0.06;
      gl.uniform1f(uTime, t / 1000);
      gl.uniform1f(uMouse, mouse);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    resize();
    addEventListener('resize', function () { resize(); draw(last); });
    addEventListener('pointermove', function (e) { target = e.clientX / innerWidth; }, { passive: true });

    if (reduceMotion) { draw(0); return; }

    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (es) { visible = es[0].isIntersecting; }).observe(hero);
    }

    var frames = 0, prev = 0, total = 0;
    function loop(t) {
      last = t;
      if (visible) {
        var dt = prev ? t - prev : 0;
        if (dt > 0 && dt < 200) { frames++; if (frames > 10) total += dt; }
        if (frames === 100 && total / 90 > 45) return useFallback(fbSrc);
        draw(t);
      }
      prev = t;
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);
  }

  var im = new Image();
  im.onload = function () { start(im, im.naturalWidth, im.naturalHeight, im.src); };
  im.onerror = function () {
    var c = placeholder();
    start(c, c.width, c.height, c.toDataURL('image/jpeg', 0.85));
  };
  im.src = HERO_IMAGE;
})();
