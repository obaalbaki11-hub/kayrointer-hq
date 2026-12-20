/* Night-time Dubai, drawn live with three.js.
   createCity(canvas, {small}) returns {ready, set(p), pointer(x, y), resize(w, h, dpr), start(), stop()}.
   p = 0 is the skyline, p = 1 is the straight-down live map used inside Kayro HQ. */
/* opt.scan sweeps a ring of light out from the Burj: scanned buildings turn cool, faulty ones red. scan(null) loops, scan(0…1) follows progress. */
/* opt.site adds the builder's plot: a blueprint tower that fills with floors through grow(0…1). */
window.createCity = function (canvas, opt) {
  THREE.ColorManagement.enabled = false;
  const T = THREE, small = !!opt.small, U = 100;
  // ask quietly first, so browsers without 3D go straight to the still picture
  const probe = document.createElement('canvas').getContext('webgl2'); if (!probe) throw new Error('no 3D here');
  const lose = probe.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.outputColorSpace = T.LinearSRGBColorSpace; // colours below are already display colours
  const scene = new T.Scene(), cam = new T.PerspectiveCamera(36, 2, 0.05, 80);
  const u = { time: { value: 0 }, rise: { value: 0 }, map: { value: 0 }, fog: { value: 0.085 }, eye: { value: cam.position }, scan: { value: 0 }, sweep: { value: 0 }, sc: { value: new T.Vector2(0, 0) } };
  const wx = (x) => (x - 1400) / U, wz = (y) => (y - 980) / U;

  // one sky for everything: distance dissolves into the same horizon colour
  const SKY = `
    uniform float fog, map, scan, sweep; uniform vec3 eye; uniform vec2 sc; float gbad = 0.;
    vec3 sky(vec3 d){ float h = .5 * (d.y + sqrt(d.y * d.y + .0035)) ;
      vec3 c = mix(vec3(.085,.140,.235), vec3(.043,.043,.047), smoothstep(0., .42, pow(h, .8)));
      float west = max(dot(normalize(d.xz + 1e-5), normalize(vec2(.86,-.51))), 0.);
      return c + (vec3(.40,.215,.085) * pow(west, 12.) * exp(-h * 13.) + vec3(.045,.022,.012) * pow(west, 2.) * exp(-h * 6.)) * (1. - .72 * scan); }
    vec3 scanned(vec3 c, vec3 w){ float e = sweep - distance(w.xz, sc), on = smoothstep(-.02, .05, e) * scan, l = dot(c, vec3(.36,.40,.24));
      vec3 cool = l * vec3(.46,.82,1.42) + vec3(.002,.006,.014), bad = l * vec3(2.9,.42,.30) + vec3(.085,.008,.006); c = mix(c, mix(cool, bad, gbad), on);
      float fr = exp(-abs(e) * 34.); return c + vec3(.30,.66,1.) * (fr * .85 + (e > 0. ? exp(-e * 3.2) * .11 : 0.)) * scan; }
    vec3 haze(vec3 c, vec3 w){ if (scan > .001) c = scanned(c, w); vec3 d = w - eye; float l = length(d); float f = 1. - exp(-pow(l * fog, 3.));
      return mix(c, sky(vec3(d.x, d.y, d.z) / l), f * (1. - map)); }`;
  const mat = (o) => new T.ShaderMaterial(Object.assign({ uniforms: Object.assign({}, u, o.u || {}) }, o.m || {}, { vertexShader: o.v, fragmentShader: SKY + o.f }));

  scene.add(new T.Mesh(new T.SphereGeometry(60, 32, 24), mat({ m: { side: T.BackSide, depthWrite: false },
    v: 'varying vec3 w; void main(){ w = (modelMatrix * vec4(position,1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(w,1.); }',
    f: `varying vec3 w;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
      void main(){ vec3 d = normalize(w - eye); vec3 c = sky(d);
        vec2 k = vec2(atan(d.z,d.x) * 150., d.y * 170.), g = floor(k), q = fract(k) - .5; float s = step(.990, h(g)) * smoothstep(.12,.5,d.y) * smoothstep(.09,.0,length(q));
        gl_FragColor = vec4(c + s * (.3 + .6 * h(g + 3.)) + (h(gl_FragCoord.xy) - .5) / 160., 1.); }` })));

  let gotTex; const texReady = new Promise((ok) => { gotTex = ok; });
  const tex = new T.TextureLoader().load(opt.ground, gotTex, undefined, gotTex);
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  const ground = new T.Mesh(new T.PlaneGeometry(28, 19.6), mat({ u: { t: { value: tex } },
    v: 'varying vec2 q; varying vec3 w; void main(){ q = uv; w = (modelMatrix * vec4(position,1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(w,1.); }',
    f: `uniform sampler2D t; uniform float time; varying vec2 q; varying vec3 w;
      void main(){ vec3 c = texture2D(t, q).rgb; float sea = smoothstep(.0, .05, c.b - c.r);
        float r = sin(w.x * 46. + time * .9 + sin(w.z * 31. + time * .7) * 1.6) * sin(w.z * 58. - time * .8 + w.x * 11.);
        c += sea * max(r, 0.) * vec3(.018,.030,.042) * (1. - map * .8);
        c = mix(c * 1.12, c * 1.25, map);
        float land = 1. - smoothstep(-.012, .012, c.b - c.r * 1.02), near = exp(-length(w - eye) * .34) * (1. - map) * land;
        vec2 g = vec2(w.x * .65606 - w.z * .75471, w.x * .75471 + w.z * .65606); vec2 e = abs(fract(g / vec2(.21,.145)) - .5), l = fract(g * 42.) - .5;
        float st = max(smoothstep(.455,.49,e.x), smoothstep(.44,.485,e.y)); float dot_ = smoothstep(.30,.0,length(l)) * st;
        c += near * (vec3(1.,.62,.28) * (st * .16 + dot_ * .9));
        gl_FragColor = vec4(haze(c, w), 1.); }` }));
  ground.rotation.x = -Math.PI / 2; scene.add(ground);
  const sea = new T.Mesh(new T.PlaneGeometry(160, 160), mat({ v: 'varying vec3 w; void main(){ w = (modelMatrix * vec4(position,1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(w,1.); }',
    f: 'varying vec3 w; void main(){ gl_FragColor = vec4(haze(vec3(.028,.037,.050), w), 1.); }' }));
  sea.rotation.x = -Math.PI / 2; sea.position.y = -0.02; scene.add(sea);

  const WINDOWS = `
    float h1(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719))) * 43758.5453); }
    vec3 facade(vec2 a, float seed, float tall, vec3 n){
      seed = floor(seed * 997. + .5) / 997.; vec2 k = a / vec2(.0088,.0122); vec2 c = floor(k), f = fract(k); vec2 fw = fwidth(k);
      float thr = mix(.80, .44, fract(seed * 7.31)) - tall * .08; thr += .16 * (h1(vec3(c.y, seed * 41., 2.)) - .5);
      float on = step(thr, h1(vec3(c, seed * 91.)));
      float pane = smoothstep(.10,.24,f.x) * smoothstep(.96,.80,f.x) * smoothstep(.16,.34,f.y) * smoothstep(.98,.82,f.y);
      float far = smoothstep(.25,.95, max(fw.x, fw.y));
      float lit = mix(on * pane * (.35 + .95 * h1(vec3(c.yx, seed * 17.))), (1. - thr) * .36, far);
      vec3 warm = mix(vec3(1.,.74,.44), vec3(.86,.93,1.), step(.58, fract(seed * 3.7)));
      float face = .5 + .5 * dot(n, normalize(vec3(-.7,0.,-.6)));
      float mull = .82 + .18 * smoothstep(.0,.12,f.x); return mix(vec3(.014,.017,.023), vec3(.055,.072,.100), face) * mull + warm * lit; }`;
  const A = -49 * Math.PI / 180, CA = Math.cos(A).toFixed(5), SA = Math.sin(A).toFixed(5);
  const ROT = `vec2 rot(vec2 p){ return vec2(p.x * ${CA} - p.y * ${SA}, p.x * ${SA} + p.y * ${CA}); }`;

  const site = opt.site && (opt.portrait || small ? [6.40, -2.16] : [6.40, -2.13]);
  const FAULTS = opt.faults || [];
  const state = { pins: [], sw: 0, sp: null, grow: .1, g: 0, done: 0, dn: 0, q: 1, tex: false, city: false, t0: 0, p: 0, mx: 0, my: 0, ex: 0, ey: 0, run: false, w: 2, h: 1 };
  const overlay = []; // route, pins and labels: only on the map

  function buildings(d) {
    const n = Math.min(d.b.length / 6, small ? 9000 : 16000), g = new T.InstancedBufferGeometry(), box = new T.BoxGeometry(1, 1, 1); box.translate(0, .5, 0);
    g.index = box.index; g.setAttribute('position', box.attributes.position); g.setAttribute('normal', box.attributes.normal);
    const o = new Float32Array(n * 3), s = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const j = i * 6;
      o[i * 3] = wx(d.b[j] / 10); o[i * 3 + 1] = wz(d.b[j + 1] / 10); o[i * 3 + 2] = d.b[j + 5] / 1000;
      s[i * 3] = d.b[j + 2] / 10000; s[i * 3 + 1] = d.b[j + 4] / 10000 * 1.3; s[i * 3 + 2] = d.b[j + 3] / 10000; }
    g.setAttribute('o', new T.InstancedBufferAttribute(o, 3)); g.setAttribute('s', new T.InstancedBufferAttribute(s, 3)); g.instanceCount = n;
    const m = new T.Mesh(g, mat({ u: { plot: { value: site ? new T.Vector3(site[0], site[1], .115) : new T.Vector3(0, 0, -1) }, burj: { value: new T.Vector2(wx(d.lm.palm[0]), wz(d.lm.palm[1])) } }, m: { extensions: { derivatives: true } },
      v: `${ROT} attribute vec3 o, s; uniform float rise; uniform vec2 burj; uniform vec3 plot; varying vec3 w, n; varying vec2 a; varying float seed, tall, top;
        void main(){ float far = distance(o.xy, burj); float r = smoothstep(0., 1., (rise * 19. - far) / 2.6);
          r = r < 1. ? r * (1. + .22 * sin(r * 3.1416)) : 1.; float pd = distance(o.xy, plot.xy); r *= pd < plot.z ? 0. : mix(.30, 1., smoothstep(plot.z, plot.z * 3.2, pd));
          vec3 l = position * vec3(s.x, s.y * r, s.z); n = vec3(rot(normal.xz), normal.y).xzy;
          vec2 q = rot(l.xz) + o.xy; w = vec3(q.x, l.y, q.y);
          a = vec2(abs(normal.x) > .5 ? l.z : l.x, l.y) + 4.; seed = o.z; tall = smoothstep(.1,.5,s.y); top = normal.y;
          gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.); }`,
      f: `${WINDOWS} varying vec3 w, n; varying vec2 a; varying float seed, tall, top;
        void main(){ vec3 c = top > .5 ? vec3(.040,.047,.060) + vec3(.05) * step(.93, fract(seed * 13.)) : facade(a, seed, tall, n);
          c += vec3(.20,.12,.055) * exp(-w.y * 26.) * (1. - step(.5, top)) * .8;
          gbad = step(fract(seed * 53.17), .020);
          c = mix(c, c * .62 + .012, map * .75);
          gl_FragColor = vec4(haze(c, w), 1.); }` }));
    m.frustumCulled = false; scene.add(m);
  }

  // ---- real towers and landmarks ----
  const VS = `uniform float rise; uniform vec2 from; attribute vec4 f; varying vec3 w, n; varying vec4 g; void main(){ n = normalize(mat3(modelMatrix) * normal); g = f; vec3 q = position;
      vec3 o = (modelMatrix * vec4(0.,0.,0.,1.)).xyz; vec2 at = f.w < 0. ? o.xz : f.xy * 0. + o.xz; float r = smoothstep(0., 1., (rise * 19. - distance(at, from)) / 2.6); q.y *= max(r, .001);
      w = (modelMatrix * vec4(q,1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(w,1.); }`;
  function mesh(P, F, I, frag, x, z, ry, d, extra) { const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('f', new T.Float32BufferAttribute(F, 4)); if (I) g.setIndex(I); let G = g; if (!extra || !extra.smooth) G = I ? g.toNonIndexed() : g; G.computeVertexNormals();
    const m = new T.Mesh(G, mat({ u: { from: { value: new T.Vector2(wx(d.lm.palm[0]), wz(d.lm.palm[1])) } }, m: Object.assign({ side: T.DoubleSide, extensions: { derivatives: true } }, extra && extra.mat), v: VS, f: 'uniform float time; varying vec3 w, n; varying vec4 g;' + frag })); m.position.set(x, 0, z); m.rotation.y = ry || 0; m.frustumCulled = false; scene.add(m); return m; }
  // loft: a footprint carried up through [height, scaleX, scaleZ, turn] sections
  function loft(poly, secs, seed, H, out, dx, dz) { const N = poly.length; dx = dx || 0; dz = dz || 0;
    const ring = secs.map(([y, sx, sz, t]) => poly.map(([x, z]) => { const a = x * sx, b = z * (sz == null ? sx : sz), c = Math.cos(t || 0), s = Math.sin(t || 0); return [a * c - b * s + dx, y, a * s + b * c + dz]; }));
    let per = [0]; for (let i = 0; i < N; i++) per.push(per[i] + Math.hypot(poly[(i + 1) % N][0] - poly[i][0], poly[(i + 1) % N][1] - poly[i][1]));
    for (let k = 0; k < secs.length - 1; k++) for (let i = 0; i < N; i++) { const j = (i + 1) % N, q = [ring[k][i], ring[k][j], ring[k + 1][j], ring[k + 1][i]], u = [per[i], per[i + 1], per[i + 1], per[i]];
      for (const m of [0, 2, 1, 0, 3, 2]) { out.P.push(...q[m]); out.F.push(u[m] + 4, q[m][1], seed, q[m][1] / H); } }
    const top = ring[ring.length - 1]; for (let i = 1; i < N - 1; i++) for (const m of [top[0], top[i + 1], top[i]]) { out.P.push(...m); out.F.push(0, m[1], seed, 2); } }
  const ngon = (n, r, o) => Array.from({ length: n }, (_, i) => [Math.cos(i / n * 6.2832 + (o || 0)) * r, Math.sin(i / n * 6.2832 + (o || 0)) * r]), rect = (a, b) => [[-a, -b], [a, -b], [a, b], [-a, b]];
  const GLASS = `uniform float bad; ${WINDOWS} void main(){ gbad = bad; float far = length(w - eye); vec3 c = facade(g.xy * 1.15, g.z, 1., n); float face = .5 + .5 * dot(n, normalize(vec3(-.75,0.,-.45)));
      vec3 tint = mix(vec3(.45,.62,1.), vec3(1.,.82,.56), step(.5, fract(g.z * 9.1)));
      c = c * 1.15 + tint * (.035 + .06 * face); c += tint * smoothstep(.90, 1., g.w) * step(g.w, 1.5) * .55; c += tint * .5 * smoothstep(.30,.0,abs(fract(g.y / .0165) - .5)) * step(.82, fract(g.z * 5.3)) * .35;
      if (g.w > 1.5) c = tint * .30; c = mix(c, c * .6, map * .75); gl_FragColor = vec4(haze(c, w), 1.); }`;
  const LIT = (col, body) => `void main(){ float face = .5 + .5 * dot(n, normalize(vec3(-.75,.2,-.45))); vec3 c = ${col}; ${body || ''} c = mix(c, c * .55, map * .8); gl_FragColor = vec4(haze(c, w), 1.); }`;

  function towers(d) { const K = d.M, road = 0.855;
    d.towers.forEach(([px, py, hm, kind], i) => { const H = hm * K, o = { P: [], F: [] }, sd = (i * .618 + .13) % 1, a = .0185, sq = rect(a, a), L = (p, s, x, z) => loft(p, s, sd, H, o, x, z);
      const needle = (y, t, r) => L(ngon(5, r || .0022), [[y, 1], [t, .25]]);
      if (kind === 'tri') { const t = ngon(3, .030, .5); L(t, [[0, 1], [H * .80, 1]]); loft(t, [[H * .80, 1], [H * .93, .42]], sd, H, o); needle(H * .9, H); }
      else if (kind === 'twist') { const s = []; for (let k = 0; k <= 22; k++) s.push([H * k / 22, 1 - k * .004, null, k / 22 * 1.571]); L(rect(.023, .017), s); }
      else if (kind === 'bend') { const s = []; for (let k = 0; k <= 14; k++) s.push([H * k / 14, 1 - k * .022, 1 - k * .008, k / 14 * .75]); L(rect(.023, .016), s); }
      else if (kind === 'round') L(ngon(14, .022), [[0, 1], [H * .93, .96], [H, .6]]);
      else if (kind === 'wedge') { L(rect(.028, .014), [[0, 1.15, 1.1], [H * .86, .86, .95], [H, .50, .9]]); }
      else if (kind === 'dome') { L(sq, [[0, 1.1], [H * .70, 1.1], [H * .70, .92], [H * .84, .92]]); L(ngon(12, .0165), [[H * .84, 1], [H * .89, .92], [H * .93, .62], [H * .95, .2]]); needle(H * .94, H); }
      else if (kind === 'spire') { L(sq, [[0, 1.05], [H * .72, 1.05], [H * .72, .8], [H * .83, .8], [H * .90, .2]]); needle(H * .88, H, .003); }
      else if (kind === 'pyr') { L(sq, [[0, 1], [H * .82, 1], [H * .97, .18]]); needle(H * .95, H); }
      else if (kind === 'clock') { L(sq, [[0, .92], [H * .76, .92], [H * .76, 1.12], [H * .84, 1.12], [H * .84, .9], [H * .95, .12]]); needle(H * .93, H); }
      else if (kind === 'crown') { L(rect(.030, .014), [[0, 1], [H * .62, 1], [H * .62, .80, 1], [H * .80, .80, 1], [H * .80, .58, 1], [H * .91, .52, .9]]); needle(H * .9, H, .003); }
      else if (kind === 'eye') L(ngon(16, .026), [[0, 1, .52], [H * .9, 1, .52], [H, .8, .4]]);
      else if (kind === 'step') { L(sq, [[0, 1.2], [H * .55, 1.2], [H * .55, 1], [H * .78, 1], [H * .78, .76], [H * .93, .70], [H, .30]]); }
      else L(rect(.024, .015), [[0, 1], [H, 1]]);
      const tm = mesh(o.P, o.F, null, GLASS, wx(px), wz(py), road + (kind === 'tri' ? i : 0), d), k = opt.scan ? FAULTS.indexOf(i) : -1; tm.material.uniforms.bad = { value: k < 0 ? 0 : 1 }; if (k >= 0) state.pins[k] = new T.Vector3(wx(px), H, wz(py)); }); }

  function landmark(d) {
    const K = d.M, X = (k) => wx(d.lm[k][0]), Z = (k) => wz(d.lm[k][1]), bx = wx(d.burj[0]), bz = wz(d.burj[1]);
    // Burj Khalifa: three wings stepping back in a spiral round a core
    { const H = 828 * K, o = { P: [], F: [] }, add = (r0, r1, y0, y1, x, z, n) => loft(ngon(n || 9, 1), [[y0, r0], [y1, r1]], .3, H, o, x, z);
      for (let a = 0; a < 3; a++) for (let k = 0; k < 8; k++) { const t = a * 2.0944 + .35, rr = .020 + (7 - k) * .0115, y = H * (.095 + (k * 3 + a) * .0262); add(.0165, .0155, 0, y, Math.cos(t) * rr, Math.sin(t) * rr); }
      add(.028, .024, 0, H * .70, 0, 0, 12); add(.019, .016, H * .70, H * .76, 0, 0, 12); add(.0125, .010, H * .76, H * .82, 0, 0, 10); add(.0075, .005, H * .82, H * .89, 0, 0, 8); add(.0035, .0012, H * .89, H, 0, 0, 6);
      mesh(o.P, o.F, null, `void main(){ float y = g.w, fy = g.y / .0135, far = smoothstep(.3,1.,fwidth(fy)); float band = mix(smoothstep(.28,.55,fract(fy)), .55, far); float rib = .62 + .38 * cos(atan(n.z, n.x) * 9.);
        float edge = pow(.5 + .5 * dot(n, normalize(vec3(-.80,0.,.45))), 1.4); vec3 c = vec3(.045,.06,.085) + mix(vec3(1.,.90,.74), vec3(.80,.89,1.), smoothstep(.0,.45,y)) * band * (.22 + .80 * edge) * rib;
        c += vec3(1.,.80,.52) * .5 * smoothstep(.10, 0., y); float sw = exp(-pow((fract(time * .085) * 1.6 - .3 - y) * 9., 2.)); c += vec3(.65,.82,1.) * sw * .8 * (.4 + .6 * band); c += vec3(1.) * smoothstep(.88,.95,y) * step(y, 1.5) * .7;
        if (y > 1.5) c = vec3(.5,.56,.66); c = mix(c, c * .6, map * .7); gl_FragColor = vec4(haze(c, w), 1.); }`, bx, bz, 0, d); }
    // Burj Al Arab: two curved wings meeting at a mast, with the white sail between them
    { const H = 321 * K * 1.12, W = .155, o = { P: [], F: [] }, sail = { P: [], F: [] }, bow = (t) => W * Math.pow(Math.max(0, 1 - Math.pow(t, 2.1)), .72) * (.90 + .25 * Math.sin(t * 3.0)), N = 26;
      const pt = (t, s, a) => [Math.cos(a) * bow(t) * s, t * H * .90 + .012, Math.sin(a) * bow(t) * s], quad = (L, a, b, c, e, f) => { for (const i of [0, 1, 2, 0, 2, 3]) { L.P.push(...[a, b, c, e][i]); L.F.push(...f[i]); } };
      for (let i = 0; i < N; i++) { const t0 = i / N, t1 = (i + 1) / N; for (const sg of [-1, 1]) { const A = sg * .62; quad(o, pt(t0, 0, A), pt(t0, 1, A), pt(t1, 1, A), pt(t1, 0, A), [[0, t0, 0, 0], [1, t0, 0, 0], [1, t1, 0, 0], [0, t1, 0, 0]]); }
        const M = 8, mem = (t, j) => { const q = j / M, a = (q - .5) * 1.24, b = 1 + .16 * Math.sin(q * Math.PI); return pt(t, b, a); }; for (let j = 0; j < M; j++) quad(sail, mem(t0, j), mem(t0, j + 1), mem(t1, j + 1), mem(t1, j), [[j / M, t0, 0, 0], [(j + 1) / M, t0, 0, 0], [(j + 1) / M, t1, 0, 0], [j / M, t1, 0, 0]]); }
      const ry = -2.2, x = X('arab'), z = Z('arab');
      mesh(o.P, o.F, null, LIT('vec3(.10,.16,.26)', 'float b = step(.30, fract(g.y * 27.)) * (1. - smoothstep(.9,1.,g.x)); c += vec3(1.,.80,.50) * b * (.35 + .4 * fract(sin(floor(g.y * 27.) * 7. + floor(g.x * 9.)) * 99.)) + vec3(.8,.9,1.) * smoothstep(.93,.99,g.x);'), x, z, ry, d);
      mesh(sail.P, sail.F, null, LIT('mix(vec3(.34,.50,.90), vec3(.90,.94,1.), smoothstep(.0,.70,g.y))', 'c *= .62 + .38 * smoothstep(0.,.12,abs(fract(g.y * 13.) - .5)); c *= .62 + .42 * face; c *= .72 + .28 * smoothstep(.015,.05,abs(g.x - .5)); c *= .90 + .10 * smoothstep(.0,.10,abs(fract(g.x * 6. + .5) - .5)); c += vec3(1.,.82,.55) * .35 * exp(-g.y * 16.);'), x, z, ry, d);
      const m = { P: [], F: [] }; loft(ngon(6, .006), [[0, 1.3], [H * .9, 1], [H * 1.04, .25]], .2, H, m); loft(ngon(14, .022), [[H * .74, .6], [H * .755, 1]], .2, H, m, -.026, 0); mesh(m.P, m.F, null, LIT('vec3(.82,.90,1.)'), x, z, ry, d);
      const isl = { P: [], F: [] }; loft(ngon(26, .115), [[0, 1], [.012, .94]], .2, 1, isl, .03, 0); loft(rect(.15, .009), [[0, 1], [.010, 1]], .2, 1, isl, -.19, 0); mesh(isl.P, isl.F, null, LIT('vec3(.42,.29,.17) * 1.1'), x, z, ry, d); }
    // Museum of the Future: a lit ring on a green mound
    { const t = new T.TorusGeometry(.085, .030, 18, 60), P = [], F = [], p = t.attributes.position, q = t.attributes.uv; for (let i = 0; i < p.count; i++) { P.push(p.getX(i) * 1.18, p.getY(i) * .92 + .135, p.getZ(i) * 1.25); F.push(q.getX(i), q.getY(i), 0, 0); }
      mesh(P, F, Array.from(t.index.array), LIT('mix(vec3(.34,.38,.46), vec3(.80,.86,.96), face)', 'float s = sin(g.x * 88. + sin(g.y * 25. + g.x * 31.) * 2.4) * sin(g.y * 44. + sin(g.x * 57.) * 2.); c += vec3(1.,.95,.82) * smoothstep(.40,.62,s);'), X('mof'), Z('mof'), -.75, d, { smooth: true });
      const m = { P: [], F: [] }; loft(ngon(24, .14), [[0, 1], [.02, .8], [.034, .45]], .2, 1, m); mesh(m.P, m.F, null, LIT('vec3(.10,.21,.10)'), X('mof'), Z('mof'), 0, d); }
    // Dubai Frame
    { const o = { P: [], F: [] }, h = 150 * K * 1.5, b = (x, w0, y0, y1) => loft(rect(w0, .014), [[y0, 1], [y1, 1]], .2, h, o, x, 0); b(-.13, .018, 0, h); b(.13, .018, 0, h); b(0, .148, h - .035, h); b(0, .148, 0, .03);
      mesh(o.P, o.F, null, LIT('vec3(1.,.72,.30) * (.55 + .5 * face)', 'c *= .7 + .4 * step(.5, fract(g.y * 60.));'), X('frame'), Z('frame'), .5, d); }
    // Ain Dubai: the wheel turns on its hub, the legs stay put
    { const R = 125 * K * 1.15, hub = R + .05, part = () => ({ P: [], F: [], I: [] }), wh = part(), lg = part();
      const tor = (o, r, tt, c) => { const t = new T.TorusGeometry(r, tt, 6, 72), p = t.attributes.position, b = o.P.length / 3; for (let i = 0; i < p.count; i++) { o.P.push(p.getX(i), p.getY(i), p.getZ(i)); o.F.push(c, t.attributes.uv.getX(i), 0, 0); } for (const i of t.index.array) o.I.push(i + b); };
      const bar = (o, x0, y0, x1, y1, z0, z1, t, c) => { const b = o.P.length / 3, nx = -(y1 - y0), ny = x1 - x0, l = Math.hypot(nx, ny) || 1, a = nx / l * t, e = ny / l * t; for (const [x, y, z] of [[x0 + a, y0 + e, z0], [x0 - a, y0 - e, z0], [x1 - a, y1 - e, z1], [x1 + a, y1 + e, z1]]) { o.P.push(x, y, z); o.F.push(c, 0, 0, 0); } o.I.push(b, b + 1, b + 2, b, b + 2, b + 3); };
      tor(wh, R, .006, 1); tor(wh, R * .94, .0025, .6); tor(wh, .02, .012, 1);
      for (let i = 0; i < 24; i++) { const a = i / 24 * 6.2832, c = Math.cos(a), e = Math.sin(a); bar(wh, 0, 0, c * R, e * R, 0, 0, .0011, .38); bar(wh, c * R * 1.02, e * R * 1.02, c * R * 1.065, e * R * 1.065, 0, 0, .0085, 1.05); }
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) bar(lg, 0, hub, sx * .15, 0, 0, sz * .07, .007, .7);
      const fr = LIT('vec3(.62,.78,1.) * g.x', 'c += vec3(.5,.25,1.) * step(.9, g.x) * (.4 + .4 * sin(g.y * 40. - time * 2.));');
      mesh(lg.P, lg.F, lg.I, fr, X('ain'), Z('ain'), .55, d, { smooth: true }); const w = state.wheel = mesh(wh.P, wh.F, wh.I, fr, X('ain'), Z('ain'), .55, d, { smooth: true }); w.position.y = hub; w.rotation.order = 'YXZ'; }
    // Atlantis The Palm: two wings and the arch
    { const o = { P: [], F: [] }, h = 93 * K * 1.35; for (const s of [-1, 1]) { loft(rect(.065, .016), [[0, 1], [h * .62, 1], [h * .74, .86]], .42, h, o, s * .115, 0); loft(rect(.022, .019), [[0, 1], [h * .92, 1], [h, .4]], .42, h, o, s * .047, 0); } loft(rect(.045, .016), [[h * .58, 1], [h * .86, 1], [h * .95, .5]], .42, h, o);
      mesh(o.P, o.F, null, LIT('vec3(.88,.58,.46) * (.34 + .34 * face)', 'vec2 q = fract(g.xy / vec2(.011,.013)); c += vec3(1.,.78,.5) * .55 * step(.3,q.x) * step(.35,q.y) * step(g.w, 1.5);'), X('atl') - .27, Z('atl') - .27, .78, d); }
    // glows
    const gl = document.createElement('canvas'); gl.width = gl.height = 128; const q = gl.getContext('2d'), gr = q.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.25, 'rgba(255,255,255,.38)'); gr.addColorStop(.6, 'rgba(255,255,255,.08)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); q.fillStyle = gr; q.fillRect(0, 0, 128, 128);
    const gt = new T.CanvasTexture(gl), glow = (c, o, x, y, z, w, hh) => { const s = new T.Sprite(new T.SpriteMaterial({ map: gt, color: c, opacity: o, transparent: true, blending: T.AdditiveBlending, depthWrite: false })); s.position.set(x, y, z); s.scale.set(w, hh, 1); s.userData.o = o; state.glows.push(s); scene.add(s); return s; };
    state.boats = []; state.glows = []; const H = 828 * K; glow(0x6f95e8, .30, bx, H * .55, bz, .95, H * 1.45); glow(0xffa860, .34, bx, .06, bz, 2.2, .62); state.tip = glow(0xffffff, .9, bx, H, bz, .10, .10);
    glow(0xffa860, .28, 0, .12, 4.6, 3.0, .9); glow(0x8fb4ff, .42, X('arab'), .28, Z('arab'), .70, .90); glow(0xffb060, .26, X('atl') - .27, .10, Z('atl') - .27, .8, .4); glow(0xffc070, .30, X('frame'), .2, Z('frame'), .8, .7); glow(0xcfe0ff, .30, X('mof'), .14, Z('mof'), .6, .45);
  }

  function boats() { // yachts crossing the bay in front of the Marina
    const V2 = 'varying vec2 q; void main(){ q = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }';
    for (let i = 0; i < 9; i++) { const g = new T.PlaneGeometry(.34, .05); g.rotateX(-Math.PI / 2); g.translate(-.17, 0, 0);
      const m = new T.Mesh(g, new T.ShaderMaterial({ uniforms: Object.assign({}, u, { c: { value: new T.Color(i % 3 ? 0xffe2b0 : 0xbcd4ff) } }), transparent: true, depthWrite: false, blending: T.AdditiveBlending, vertexShader: V2, fragmentShader: `uniform vec3 c; uniform float map; varying vec2 q; void main(){ float y = abs(q.y - .5) * 2.; float wake = smoothstep(0., 1., q.x) * smoothstep(.22, .0, abs(y - (1. - q.x) * .9)) * .30; float hull = smoothstep(.05, .0, length((q - vec2(.965,.5)) * vec2(1., .16))); gl_FragColor = vec4(c * (wake + hull * 1.6) * (1. - map), 1.); }` }));
      m.userData = { k: i, v: .035 + (i * .37 % 1) * .05, o: (i * .618) % 1, d: i % 2 ? 1 : -1 }; state.boats.push(m); scene.add(m); } }

  // the visitor's own tower: blueprint lines first, glass floors as they describe it
  function plotTower(d) { const H = .96, o = { P: [], F: [] }, n = 20, sec = [], rr = (w, c) => { const p = []; for (const [sx, sz] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) for (let i = 0; i < 4; i++) { const a = (sx > 0 ? (sz > 0 ? 0 : 1.5) : sz > 0 ? .5 : 1) * Math.PI + i / 3 * Math.PI / 2; p.push([sx * (w - c) + Math.cos(a) * c, sz * (w - c) + Math.sin(a) * c]); } return p; };
    const sc = (t) => t < .58 ? 1 : t < .82 ? .80 : .58, poly = rr(.062, .016); for (let k = 0; k <= n; k++) { const t = k / n; sec.push([t * H, sc(t), null, t * .62]); if (t === .55 || t === .8) sec.push([t * H, t === .55 ? .80 : .58, null, t * .62]); }
    loft(poly, sec, .37, H, o); const gu = state.gu = { value: 0 }, du = state.du = { value: 0 };
    const m = mesh(o.P, o.F, null, `uniform float grow, done; ${WINDOWS} void main(){ float y = min(g.y / .96, 1.); if (y > grow || (g.w > 1.5 && done < .5)) discard;
        float face = .5 + .5 * dot(n, normalize(vec3(-.75,0.,.45))); float fl = g.y / .0125, far = smoothstep(.35,1.,fwidth(fl)), band = mix(smoothstep(.22,.38,fract(fl)) * smoothstep(1.,.88,fract(fl)), .6, far);
        float cx = g.x / .0072, pane = mix(smoothstep(.0,.14,fract(cx)) * smoothstep(1.,.86,fract(cx)), .8, smoothstep(.35,1.,fwidth(cx))); float id = h1(vec3(floor(cx / 2.), floor(fl), 7.));
        float on = step(mix(.70,.34,done), id); vec3 c = mix(vec3(.020,.034,.070), vec3(.085,.155,.30), face * face);
        c += mix(vec3(1.,.80,.52), vec3(.80,.90,1.), step(.62, fract(id * 17.))) * on * band * pane * (.34 + .62 * fract(id * 31.)) * (.75 + .45 * done); c += vec3(.16,.36,.85) * (1. - band) * (.05 + .16 * done) * (1. - far);
        c += vec3(.35,.62,1.) * smoothstep(.93,1.,y) * done * .9;
        c += vec3(.55,.85,1.) * exp(-(grow - y) * 70.) * (1. - done) * 1.1; float sw = exp(-pow((fract(time * .16) * 1.5 - .25 - y) * 8., 2.)); c += vec3(.4,.7,1.) * sw * done * .35;
        if (g.w > 1.5) c = vec3(.5,.75,1.); gl_FragColor = vec4(haze(c, w), 1.); }`, site[0], site[1], .4, d, null); m.material.uniforms.grow = gu; m.material.uniforms.done = du;
    const L = [], ring = (y, s, t) => poly.map(([x, z]) => [(x * Math.cos(t) - z * Math.sin(t)) * s, y, (x * Math.sin(t) + z * Math.cos(t)) * s]), add = (a, b) => L.push(...a, ...b);
    for (let k = 0; k <= 30; k++) { const t = k / 30, q = ring(t * H, sc(t) * 1.012, t * .62); q.forEach((a, i) => add(a, q[(i + 1) % q.length])); if (k < 30) { const v = (k + 1) / 30, e = ring(v * H, sc(v) * 1.012, v * .62); for (let i = 0; i < 16; i += 4) add(q[i], e[i]); } }
    for (const w of [.10, .115]) { const c = [[-w, -w], [w, -w], [w, w], [-w, w]]; c.forEach((a, i) => { const b = c[(i + 1) % 4]; add([a[0], .006, a[1]], [b[0], .006, b[1]]); }); }
    const lg = new T.BufferGeometry(); lg.setAttribute('position', new T.Float32BufferAttribute(L, 3));
    const bp = state.bp = new T.LineSegments(lg, new T.ShaderMaterial({ uniforms: Object.assign({}, u, { grow: gu, done: du }), transparent: true, depthWrite: false, blending: T.AdditiveBlending, vertexShader: 'varying float y; void main(){ y = position.y / .96; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader: 'uniform float grow, done, time; varying float y; void main(){ float up = step(grow, y); float scan = exp(-pow((fract(time * .13) * 1.3 - .15 - y) * 12., 2.)); gl_FragColor = vec4(vec3(.22,.50,1.) * ((.50 + .85 * scan) * up * (1. - done) + (1. - up) * .10 + step(y, .02) * .8), 1.); }' }));
    bp.position.set(site[0], 0, site[1]); bp.rotation.y = .4; scene.add(bp);
    const crane = state.crane = new T.LineSegments(new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute([0,0,0, 0,.13,0, .006,0,0, .006,.13,0, -.05,.115,0, .15,.115,0, -.05,.122,0, .15,.118,0, 0,.14,0, .12,.118,0, 0,.14,0, -.05,.118,0, .105,.115,0, .105,.03,0], 3)), new T.LineBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: .75 }));
    crane.position.set(site[0], 0, site[1]); scene.add(crane);
    const gm = state.glows[0].material.map, glow = (c, w, h, y) => { const s = new T.Sprite(new T.SpriteMaterial({ map: gm, color: c, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false })); s.position.set(site[0], y, site[1]); s.scale.set(w, h, 1); scene.add(s); return s; };
    state.sg = [glow(0x3f7dff, .9, 1.7, .50), glow(0x9fd0ff, .34, .07, 0), glow(0xffb060, .9, .22, .02)]; }

  function ribbon(pts, width, y) { // flat strip along a road, uv.x = distance travelled
    const P = [], Q = [], I = []; let len = 0;
    for (let i = 0; i < pts.length; i++) { const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, pts.length - 1)], dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1, nx = -dz / l * width / 2, nz = dx / l * width / 2;
      if (i) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      P.push(pts[i][0] + nx, y, pts[i][1] + nz, pts[i][0] - nx, y, pts[i][1] - nz); Q.push(len, 0, len, 1); if (i) { const k = i * 2; I.push(k - 2, k - 1, k, k - 1, k + 1, k); } }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(Q, 2)); g.setIndex(I); return g;
  }
  const toW = (r) => r.map((q) => [wx(q[0]), wz(q[1])]);
  const VR = 'varying vec2 q; varying vec3 w; void main(){ q = uv; w = (modelMatrix * vec4(position,1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(w,1.); }';
  function traffic(d) {
    const W = { E11: .15, E311: .10, E44: .09, Khail: .09, Hess: .07, Umm: .07, JBR: .07 };
    for (const k of Object.keys(W)) { const L = k === 'E11' ? 10 : 6;
      const m = new T.Mesh(ribbon(toW(d.roads[k]), W[k], .012), mat({ u: { lanes: { value: L }, amp: { value: k === 'E11' ? 1 : .7 } }, m: { transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, extensions: { derivatives: true } }, v: VR,
        f: `uniform float time, lanes, amp, rise; varying vec2 q; varying vec3 w; float h(float n){ return fract(sin(n * 91.7) * 4375.85); }
          void main(){ float l = floor(q.y * lanes), y = fract(q.y * lanes), s = l < lanes * .5 ? 1. : -1.; float v = .22 + .16 * h(l + 2.);
            float x = q.x * 1.5 * s - time * v + h(l) * 9.; float c = floor(x), f = fract(x); float on = step(.22, h(c + l * 13.));
            float car = on * pow(f, 5.) * smoothstep(1., .965, f); float line = smoothstep(.5, .12, abs(y - .5)); float far = smoothstep(.2, .9, fwidth(q.y * lanes)); line = mix(line, .42, far);
            vec3 col = s > 0. ? vec3(1.,.94,.82) : vec3(1.,.22,.12);
            vec3 c3 = col * car * line * 2.6 + vec3(1.,.62,.30) * .20 * smoothstep(.5,.0,abs(q.y - .5));
            float d = length(w - eye); gl_FragColor = vec4(c3 * amp * smoothstep(.25,.8,rise) * mix(exp(-pow(d * fog, 3.)), .8, map), 1.); }` }));
      m.renderOrder = 2; scene.add(m); }
  }
  function mapLayer(d) {
    const line = (r, dash, y) => { const m = new T.Mesh(ribbon(toW(d.roads[r]), .12, y), mat({ u: { dash: { value: dash } }, m: { transparent: true, depthTest: false, side: T.DoubleSide }, v: VR,
      f: 'uniform float dash, time; varying vec2 q; varying vec3 w; void main(){ float a = smoothstep(.5,.38,abs(q.y - .5)); if (dash > .5) a *= step(.5, fract(q.x * 3.6)); else a *= .78 + .22 * smoothstep(.9, 1., fract(q.x * .25 - time * .25)); gl_FragColor = vec4(vec3(1.), a * smoothstep(.55,.95,map)); }' })); m.renderOrder = 5; overlay.push(m); scene.add(m); };
    line('PALM', 1, .02); line('MARINA', 0, .021);
    const disc = (x, y, r, col, o) => { const m = new T.Mesh(new T.CircleGeometry(r, 40), new T.MeshBasicMaterial({ color: col, transparent: true, depthTest: false })); m.userData.o = o; m.rotation.x = -Math.PI / 2; m.position.set(wx(x), .03, wz(y)); m.renderOrder = 6; overlay.push(m); scene.add(m); return m; };
    const por = opt.portrait || small;
    if (por) { // crisp pins and names that always face the visitor
      const spr = (k, w, h, cw, ch, draw, cx, cy, o) => { const v = document.createElement('canvas'); v.width = cw; v.height = ch; const g = v.getContext('2d'); draw(g, cw, ch); const t = new T.CanvasTexture(v), m = new T.Sprite(new T.SpriteMaterial({ map: t, transparent: true, depthTest: false })); m.center.set(cx, cy); m.scale.set(w * .82, h * .82, 1); m.userData.o = 1; m.position.set(wx(d.pins[k][0]), .03, wz(d.pins[k][1])); m.renderOrder = o; overlay.push(m); scene.add(m); return m; };
      const dot = (rings) => (g, w) => { for (const [r, c] of rings) { g.fillStyle = c; g.beginPath(); g.arc(w / 2, w / 2, w / 2 * r, 0, 7); g.fill(); } };
      const name = (k, txt, w, right) => spr(k, w, w * 84 / 520, 520, 84, (g) => { g.font = '500 46px Inter, Helvetica, Arial, sans-serif'; const tw = g.measureText(txt).width + 44, x = right ? 4 : 516 - tw; g.fillStyle = 'rgba(16,17,19,.82)'; g.beginPath(); if (g.roundRect) g.roundRect(x, 6, tw, 72, 36); else g.rect(x, 6, tw, 72); g.fill(); g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.fillText(txt, x + 22, 43); }, right ? -.10 : 1.10, .5, 9);
      const c = d.pins.Downtown; state.halo = disc(c[0], c[1], 1.5, 0x2f6bff, .30);
      spr('Downtown', 1.5, 1.5, 128, 128, dot([[1, '#fff'], [.76, '#2f6bff']]), .5, .5, 8); spr('Dubai Marina', .84, .84, 128, 128, dot([[1, '#fff'], [.42, '#17181b']]), .5, .5, 8); spr('Palm Jumeirah', .62, .62, 128, 128, dot([[1, '#fff'], [.42, '#17181b']]), .5, .5, 8);
      name('Downtown', 'Downtown', 6.2, false); name('Dubai Marina', 'Dubai Marina', 4.6, false); name('Palm Jumeirah', 'Palm Jumeirah', 4.6, true); return; }
    for (const k of ['Dubai Marina', 'Palm Jumeirah']) { const q = d.pins[k]; disc(q[0], q[1], .30, 0xf0f0f2, 1); disc(q[0], q[1], .11, 0x1a1a1c, 1).renderOrder = 7; }
    const c = d.pins.Downtown; state.halo = disc(c[0], c[1], 1.15, 0xffffff, .16); disc(c[0], c[1], .46, 0xffffff, 1); disc(c[0], c[1], .36, 0x2f6bff, 1).renderOrder = 7;
    const label = (s, k, side, gap, dy) => { const v = document.createElement('canvas'); v.width = 640; v.height = 96; const g = v.getContext('2d'); g.font = '400 60px Inter, Helvetica, Arial, sans-serif'; g.fillStyle = '#fff'; g.shadowColor = '#000'; g.shadowBlur = 14; g.textBaseline = 'middle'; g.textAlign = side < 0 ? 'right' : 'left'; for (let i = 0; i < 3; i++) g.fillText(s, side < 0 ? 628 : 12, 48);
      const L = por ? 6.4 : 4.6, t = new T.CanvasTexture(v), m = new T.Mesh(new T.PlaneGeometry(L, L * .15), new T.MeshBasicMaterial({ map: t, transparent: true, depthTest: false })); m.userData.o = 1; m.rotation.x = -Math.PI / 2; const q = d.pins[k]; m.position.set(wx(q[0]) + side * (L / 2 + gap), .03, wz(q[1]) + dy); m.renderOrder = 8; overlay.push(m); scene.add(m); };
    if (por) { label('Dubai', 'Downtown', -1, 1.1, 0); label('Palm Jumeirah', 'Palm Jumeirah', 1, .4, -.1); label('Dubai Marina', 'Dubai Marina', 1, .4, .5); }
    else { label('Dubai', 'Downtown', 1, 1.15, 0); label('Palm Jumeirah', 'Palm Jumeirah', -1, .35, 0); label('Dubai Marina', 'Dubai Marina', -1, .35, .1); }
  }

  const V = (x, y, z) => new T.Vector3(x, y, z), ease = (x) => x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2, cl = (x) => Math.min(1, Math.max(0, x));
  const por = opt.portrait || small;
  const view = { hero: por ? [V(4.9, .86, -.35), V(8.15, 1.24, -3.0)] : [V(4.95, .80, -.55), V(7.58, .60, -3.50)], map: por ? [V(-13.5, 11.4, 17.8), V(1.27, 0, 2.4)] : [V(.7, 27, 4.6), V(.7, 0, 2.45)], end: por ? [V(-2.9, .62, 3.6), V(.2, .78, 5.16)] : [V(-2.6, .55, 3.3), V(.1, .30, 4.35)], fov: por ? [46, 36] : [36, 36] };
  if (site) view.build = por ? [V(5.0, .78, -.45), V(7.24, .66, -2.73)] : [V(5.0, .72, -.45), V(6.53, .66, -3.26)];
  const scanView = (por) => por ? [V(4.2, 1.75, .55), V(7.35, 1.02, -2.45)] : [V(4.1, 1.75, .75), V(6.50, .42, -3.14)];
  if (opt.scan) view.scan = scanView(por);
  const curve = (l) => new T.CatmullRomCurve3(l, false, 'centripetal');
  const fly = por ? [curve([V(-3.3, 4.9, 5.4), V(-1.2, 2.2, 2.7), V(1.35, .66, 1.75), V(3.0, .70, .95), V(4.0, .82, .22), view.hero[0]]), curve([V(-.35, .55, 2.35), V(1.0, .5, 1.6), V(2.85, .62, .72), V(5.2, .9, -1.1), V(7.0, 1.2, -2.2), view.hero[1]])]
    : [curve([V(-3.4, 2.7, 5.2), V(-1.3, 1.6, 2.6), V(1.45, .52, 1.75), V(3.0, .62, .95), V(4.0, .78, .2), view.hero[0]]), curve([V(-.8, 0, 2.2), V(1.0, .1, 1.5), V(2.75, .30, .75), V(5.0, .42, -1.0), V(6.8, .52, -2.4), view.hero[1]])];
  const out = por ? [curve([V(-2.5, 4.6, 5.0), V(-3.6, 2.5, 3.2), V(-3.9, .95, 2.9), view.end[0]]), curve([V(-.5, 0, 2.4), V(-.5, .2, 3.2), V(-.2, .6, 4.5), view.end[1]])]
    : [curve([V(-3.6, 2.9, 4.6), V(-4.1, 1.5, 3.0), V(-3.7, .50, 2.6), view.end[0]]), curve([V(-.6, 0, 2.3), V(-.5, .1, 3.1), V(-.2, .28, 4.1), view.end[1]])];
  const d0 = V(0, 0, 0); // where the scan starts: the Burj
  const pos = V(0, 0, 0), tgt = V(0, 0, 0), tmp = V(0, 0, 0);
  function frame(now) {
    const t = Math.max(0, (now - state.t0) / 1000), intro = opt.still || opt.calm ? 1 : cl(t / 9.5), i = opt.still || opt.calm ? 1 : .5 - .5 * Math.cos(Math.PI * Math.pow(intro, .82)), p = ease(cl(state.p));
    u.time.value = opt.still ? 8 : t; u.rise.value = opt.still || opt.calm ? 1 : cl((t + 1.2) / 8); u.map.value = p; u.fog.value = (state.end ? .12 : .092 + .02 * i) * (1 - p);
    state.ex += (state.mx - state.ex) * .05; state.ey += (state.my - state.ey) * .05;
    if (opt.scan) { const q = opt.still || opt.calm ? 1 : 1 - Math.pow(1 - cl(t / 3.4), 3); u.rise.value = 1; u.fog.value = .098; pos.lerpVectors(view.hero[0], view.scan[0], q); tgt.lerpVectors(view.hero[1], view.scan[1], q); u.sc.value.set(d0.x, d0.z);
      if (state.sp == null) { state.sw = opt.calm ? 4.4 : opt.still ? (opt.sw || 2.6) : Math.max(0, (t - 1.6) * .85) % 9.5; u.scan.value = opt.still || opt.calm ? 1 : cl((9.5 - state.sw) / 1.6) * cl((t - 1.2) / .6); }
      else { state.sw += (.25 + state.sp * 7.6 - state.sw) * (opt.still ? 1 : .03); u.scan.value += (1 - u.scan.value) * (opt.still ? 1 : .06); }
      u.sweep.value = state.sw; }
    else if (site) { const q = opt.still || opt.calm ? 1 : 1 - Math.pow(1 - cl(t / 3.4), 3); u.rise.value = 1; u.fog.value = .108; pos.lerpVectors(view.hero[0], view.build[0], q); tgt.lerpVectors(view.hero[1], view.build[1], q);
      state.g += (state.grow - state.g) * (opt.still ? 1 : .055); state.dn += (state.done - state.dn) * (opt.still ? 1 : .07); pos.lerp(tmp.set(site[0], .42, site[1]), state.dn * .30);
      state.gu.value = state.g; state.du.value = state.dn; state.crane.position.y = state.g * .96; state.crane.rotation.y = Math.sin(t * .22) * 1.1 + .6; state.crane.visible = state.dn < .3 && state.g < .97;
      state.sg[0].material.opacity = .16 + .10 * state.g + .5 * state.dn; state.sg[1].position.y = state.g * .96; state.sg[1].material.opacity = .85 * (1 - state.dn); state.sg[2].material.opacity = .45; }
    else if (state.end) { const q = state.q; out[0].getPoint(q, pos); out[1].getPoint(q, tgt); u.rise.value = 1; } else { fly[0].getPoint(i, pos); fly[1].getPoint(i, tgt); }
    const a = Math.sin(t * (state.end ? .16 : .11)) * (state.end ? .13 * state.q : .07) * (1 - p); tmp.copy(pos).sub(tgt).applyAxisAngle(cam.up, (state.ex * .09 + a) * (1 - p) * (state.end ? 1 : i)); pos.copy(tgt).add(tmp); pos.y += state.ey * -.12 * (1 - p) * i;
    if (p > 0) { pos.lerp(view.map[0], p); pos.y += Math.sin(p * Math.PI) * 1.6; tgt.lerp(view.map[1], p); }
    cam.fov = view.fov[0] + (view.fov[1] - view.fov[0]) * p; cam.updateProjectionMatrix(); cam.position.copy(pos); cam.lookAt(tgt);
    const o = cl((p - .55) / .4); for (const m of overlay) { m.visible = o > .01; if (m.userData.o) m.material.opacity = o * m.userData.o; }
    if (state.glows) for (const s of state.glows) s.material.opacity = s.userData.o * (1 - p) * u.rise.value * cl(1.5 - pos.y * .8) * (s === state.tip ? .6 + .4 * Math.sin(u.time.value * 2.4) : 1);
    if (state.wheel) state.wheel.rotation.z = -u.time.value * .10;
    if (state.boats) for (const m of state.boats) { const b = m.userData, f = (u.time.value * b.v * .5 + b.o) % 1, s = b.d > 0 ? f : 1 - f; m.position.set(-3.0 + s * 2.6 + (b.k % 4) * .10, .006, 3.15 + (b.k * .23 % 1.0) + s * .75); m.rotation.y = b.d > 0 ? -.28 : Math.PI - .28; }
    if (state.halo) state.halo.scale.setScalar(1 + .10 * Math.sin(u.time.value * 2));
    renderer.render(scene, cam);
    if (opt.scan && opt.onPins) opt.onPins(state.pins.map((v) => { tmp.copy(v).project(cam); return { x: (tmp.x + 1) / 2, y: (1 - tmp.y) / 2, on: u.scan.value > .5 && Math.hypot(v.x - d0.x, v.z - d0.z) < state.sw }; }));
  }
  let last = 0, slow = 0;
  function loop(now) { if (!state.run) return; requestAnimationFrame(loop); if (!state.go || (opt.calm && now - last < 250)) return; frame(now);
    const dt = now - last; last = now; slow = !opt.calm && dt > 30 && dt < 400 ? slow + 1 : Math.max(0, slow - 1); // keep it smooth on weak devices
    if (slow > 40 && state.dpr > .7) { slow = 0; api.resize(state.w, state.h, state.dpr * .8); } }
  const api = {
    ready: fetch(opt.data).then((r) => r.json()).then((d) => { return (document.fonts ? document.fonts.load('400 60px Inter') : Promise.resolve()).catch(() => 0).then(() => d); }).then((d) => { buildings(d); towers(d); landmark(d); d0.set(wx(d.burj[0]), 0, wz(d.burj[1])); if (site) plotTower(d); traffic(d); boats(); mapLayer(d); state.city = true; return texReady; }),
    set(p) { state.p = p; }, pointer(x, y) { state.mx = x; state.my = y; },
    resize(w, h, dpr) { state.w = w; state.h = h; state.dpr = dpr; renderer.setPixelRatio(1); renderer.setSize(Math.round(w * dpr), Math.round(h * dpr), false); cam.aspect = w / h; if (opt.scan) { view.scan = scanView(w < h); view.fov[0] = w < h ? 46 : 36; } cam.updateProjectionMatrix(); },
    start() { if (state.run) return; state.run = true; requestAnimationFrame(loop); }, stop() { state.run = false; },
    scan(p) { if (p != null && state.sp == null) state.sw = 0; state.sp = p; },
    grow(g) { state.grow = g; }, finish(on) { state.done = on ? 1 : 0; if (on) state.grow = 1; },
    begin() { state.t0 = performance.now(); state.go = true; }, end(b) { state.end = b; }, land(q) { state.q = q; },
    draw(sec) { state.t0 = 0; frame(sec * 1000); }, view, cam
  };
  return api;
};
