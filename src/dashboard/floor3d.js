// The 3D factory floor: a real WebGL scene (three.js, vendored in src/vendor) with one building per department,
// a desk and a seated person for every role, lanes between departments, and motion driven only by real
// factory activity. It knows nothing about the rest of the dashboard: the page gives it the organisation
// (load) and the live state (update) and listens for select and hover.
import * as THREE from '/vendor/three.min.js';

const PITCH_X = 1.6, PITCH_Z = 1.95, PAD = 1.3, LANE = 3.4, COLS = 4;
const DCOLOR = { executive: '#c79a3b', business: '#4d8dff', product: '#6c7bff', ux: '#e0679f', engineering: '#e8913a', qa: '#9a73f0', devops: '#2fb5b5', 'data-ai': '#2eac96', security: '#e0584c', delivery: '#b09248', documentation: '#7d93b0', marketing: '#ee7a62' };
const STATE_COLOR = { working: '#3d7bff', blocked: '#ef4b3f', done: '#2fb67c', idle: '#9aa5b5' };
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerp = (a, b, t) => a + (b - a) * t;
const tint = (hex, k) => new THREE.Color(hex).lerp(new THREE.Color('#ffffff'), k);

export class Floor {
  constructor(el, { onSelect = () => {}, onHover = () => {} } = {}) {
    this.el = el; this.onSelect = onSelect; this.onHover = onHover;
    this.theme = 'light'; this.layers = { names: true, flow: true, load: true };
    this.agents = []; this.zones = []; this.byRole = new Map(); this.bySeat = new Map(); this.byDept = new Map();
    this.state = { seats: {}, deptState: {}, deptLoad: {}, flow: [], talk: [] };
    this.walkers = []; this.ticks = []; this.beams = []; this.prevActive = []; this.lastHandoff = 0;
    this.sel = null; this.hover = null; this.dirty = true; this.alive = true;
    this.cam = { yaw: 0.72, elev: 0.66, dist: 60, tx: 0, ty: 0, tz: 0, fit: 60, vyaw: 0, velev: 0 };
    this.tween = null; this.pointers = new Map(); this.panMode = false; this.mouse = null; this.t0 = performance.now();
    const canvas = document.createElement('canvas');
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.02;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(26, 1, 0.5, 600);
    this.root = new THREE.Group(); this.scene.add(this.root);
    this.ray = new THREE.Raycaster();
    this.labels = document.createElement('div'); this.labels.className = 'fl-labels';
    el.append(canvas, this.labels); this.canvas = canvas;
    this.initLights(); this.applyTheme();
    this.bind();
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(el); this.resize();
    this.raf = requestAnimationFrame((t) => this.loop(t));
  }

  // ------------------------------------------------------------------ lights and theme
  initLights() {
    this.hemi = new THREE.HemisphereLight(0xffffff, 0xcfd6e2, 1.05); this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.0); this.sun.position.set(-34, 60, 30); this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048); this.sun.shadow.bias = -0.0004; this.sun.shadow.normalBias = 0.04; this.sun.shadow.radius = 5;
    this.scene.add(this.sun, this.sun.target);
  }
  setTheme(t) { this.theme = t; this.applyTheme(); this.dirty = true; }
  applyTheme() {
    const dark = this.theme === 'dark';
    const bg = dark ? '#0d1320' : '#f1f3f8';
    this.scene.background = new THREE.Color(bg); this.scene.fog = new THREE.Fog(bg, 140, 330);
    this.hemi.intensity = dark ? 0.55 : 1.05; this.hemi.groundColor.set(dark ? '#1b2436' : '#cfd6e2');
    this.sun.intensity = dark ? 1.1 : 2.0;
    if (this.groundMat) { this.groundMat.color.set(dark ? '#1a2334' : '#e9ecf2'); this.laneMat.color.set(dark ? '#232d42' : '#f7f8fb'); this.lineMat.color.set(dark ? '#3a4863' : '#d3d9e3'); }
    for (const z of this.zones) z.baseMat.color.copy(tint(z.color, dark ? 0.35 : 0.86)).multiplyScalar(dark ? 0.55 : 1);
  }

  // ------------------------------------------------------------------ build the organisation
  load(campus) {
    this.clear();
    const deps = campus.departments.filter((d) => d.id !== 'executive');
    const exec = campus.departments.find((d) => d.id === 'executive');
    const sizeOf = (d) => { const n = d.teams.reduce((a, t) => a + t.roles.length, 0); const cols = Math.max(3, Math.ceil(Math.sqrt(n * 1.5))); const rows = Math.ceil(n / cols); return { n, cols, rows, w: cols * PITCH_X + PAD * 2, d: rows * PITCH_Z + PAD * 2 + 0.8 }; };
    const zs = deps.map((d) => ({ dept: d, ...sizeOf(d) }));
    const colW = [], rowD = [];
    zs.forEach((z, i) => { const c = i % COLS, r = Math.floor(i / COLS); colW[c] = Math.max(colW[c] || 0, z.w); rowD[r] = Math.max(rowD[r] || 0, z.d); });
    const sum = (a, n) => a.slice(0, n).reduce((x, y) => x + y, 0);
    const W = sum(colW, colW.length) + LANE * (colW.length - 1), D = sum(rowD, rowD.length) + LANE * (rowD.length - 1);
    this.W = W; this.D = D;
    zs.forEach((z, i) => { const c = i % COLS, r = Math.floor(i / COLS); z.c = c; z.r = r; z.cx0 = sum(colW, c) + LANE * c - W / 2; z.cz0 = sum(rowD, r) + LANE * r - D / 2; z.x = z.cx0 + (colW[c] - z.w) / 2; z.z = z.cz0 + (rowD[r] - z.d) / 2; });
    this.xLane = colW.map((w, c) => sum(colW, c) + w + LANE * c + LANE / 2 - W / 2); this.xLane.unshift(-W / 2 - LANE / 2);
    this.zLane = rowD.map((d, r) => sum(rowD, r) + d + LANE * r + LANE / 2 - D / 2); this.zLane.unshift(-D / 2 - LANE / 2);
    if (exec) { const n = exec.teams.reduce((a, t) => a + t.roles.length, 0); const w = 7, d = 5.2; zs.push({ dept: exec, n, cols: 1, rows: 1, w, d, c: -1, r: rowD.length, x: -w / 2, z: D / 2 + LANE * 1.3, exec: true }); }
    this.buildGround(W, D);
    // count all desks first so the instanced meshes can be sized
    const total = zs.reduce((a, z) => a + z.n, 0);
    this.mk = this.makeInstances(total);
    let idx = 0;
    for (const z of zs) {
      const color = DCOLOR[z.dept.id] || '#7d93b0';
      const roles = z.dept.teams.flatMap((t) => t.roles.map((r) => ({ ...r, team: t.name })));
      const zone = this.buildZone(z, color); zone.id = z.dept.id; zone.name = z.dept.name; zone.n = roles.length; zone.agents = [];
      roles.forEach((r, i) => {
        const col = z.exec ? 0 : i % z.cols, row = z.exec ? 0 : Math.floor(i / z.cols);
        const x = z.exec ? z.x + z.w / 2 : z.x + PAD + col * PITCH_X + PITCH_X / 2, zz = z.exec ? z.z + 1.6 : z.z + PAD + 0.5 + row * PITCH_Z + PITCH_Z / 2;
        const a = { i: idx++, role: r, dept: z.dept.id, zone, x, z: zz, color, seat: r.seat || null };
        this.placeAgent(a); this.agents.push(a); zone.agents.push(a); this.byRole.set(r.id, a); if (a.seat) this.bySeat.set(a.seat, a);
      });
      this.zones.push(zone); this.byDept.set(zone.id, zone);
    }
    for (const k of Object.values(this.mk)) { k.mesh.instanceMatrix.needsUpdate = true; if (k.mesh.instanceColor) k.mesh.instanceColor.needsUpdate = true; }
    this.makeFigures(); this.applyTheme(); this.fitCamera(); this.refreshAll();
    this.dirty = true;
  }
  clear() {
    while (this.root.children.length) { const o = this.root.children.pop(); o.traverse((m) => { m.geometry?.dispose?.(); }); }
    this.labels.replaceChildren(); this.agents = []; this.zones = []; this.byRole.clear(); this.bySeat.clear(); this.byDept.clear(); this.walkers = []; this.ticks = []; this.beams = []; this.flowGroup = null; this.figures = new Map();
  }
  buildGround(W, D) {
    const mw = W + 30, md = D + 30;
    this.groundMat = new THREE.MeshStandardMaterial({ color: '#e9ecf2', roughness: 0.95 }); this.laneMat = new THREE.MeshStandardMaterial({ color: '#f7f8fb', roughness: 0.9 }); this.lineMat = new THREE.MeshBasicMaterial({ color: '#d3d9e3' });
    const g = new THREE.Mesh(new THREE.BoxGeometry(mw, 0.6, md + 12), this.groundMat); g.position.set(0, -0.35, 5); g.receiveShadow = true; this.root.add(g);
    const lane = (x, z, w, d) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.04, d), this.laneMat); m.position.set(x, 0.02, z); m.receiveShadow = true; this.root.add(m); };
    for (const z of this.zLane) lane(0, z, W + LANE * 2, LANE * 0.62);
    for (const x of this.xLane) lane(x, 5, LANE * 0.62, D + LANE * 2 + 8);
    lane(0, D / 2 + LANE * 1.3 + 2.6, W + LANE * 2, LANE * 0.62);
    // a dashed centre line on every lane
    const dash = (x, z, horizontal, len) => { for (let s = -len / 2; s < len / 2; s += 1.6) { const m = new THREE.Mesh(new THREE.BoxGeometry(horizontal ? 0.8 : 0.07, 0.01, horizontal ? 0.07 : 0.8), this.lineMat); m.position.set(horizontal ? x + s : x, 0.05, horizontal ? z : z + s); this.root.add(m); } };
    for (const z of this.zLane) dash(0, z, true, W + LANE * 2);
    for (const x of this.xLane) dash(x, 5, false, D + LANE * 2);
  }
  buildZone(z, color) {
    const grp = new THREE.Group(); grp.position.set(z.x, 0, z.z);
    const baseMat = new THREE.MeshStandardMaterial({ color: tint(color, 0.86), roughness: 0.85 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(z.w, 0.22, z.d), baseMat); base.position.set(z.w / 2, 0.11, z.d / 2); base.receiveShadow = true; base.castShadow = true; grp.add(base);
    const edgeMat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.0, roughness: 0.5 });
    const edge = new THREE.Mesh(new THREE.BoxGeometry(z.w + 0.08, 0.06, 0.14), edgeMat); edge.position.set(z.w / 2, 0.25, z.d + 0.02); grp.add(edge);
    const edge2 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.06, z.d + 0.08), edgeMat); edge2.position.set(-0.02, 0.25, z.d / 2); grp.add(edge2);
    // glass walls on the two back sides, like a low open-plan building
    const glass = new THREE.MeshPhysicalMaterial({ color: tint(color, 0.7), transparent: true, opacity: 0.2, roughness: 0.1, metalness: 0, side: THREE.DoubleSide, depthWrite: false });
    const frame = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.6 });
    const h = z.exec ? 1.3 : 1.9;
    const wallA = new THREE.Mesh(new THREE.BoxGeometry(z.w, h, 0.05), glass); wallA.position.set(z.w / 2, h / 2 + 0.22, 0.02); grp.add(wallA);
    const wallB = new THREE.Mesh(new THREE.BoxGeometry(0.05, h, z.d), glass); wallB.position.set(0.02, h / 2 + 0.22, z.d / 2); grp.add(wallB);
    for (const [bx, bz, bw, bd] of [[z.w / 2, 0.02, z.w, 0.1], [0.02, z.d / 2, 0.1, z.d]]) { const rail = new THREE.Mesh(new THREE.BoxGeometry(bw, 0.08, bd), frame); rail.position.set(bx, h + 0.24, bz); rail.castShadow = true; grp.add(rail); }
    for (const [px, pz] of [[0.02, 0.02], [z.w, 0.02], [0.02, z.d]]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.1, h, 0.1), frame); post.position.set(px, h / 2 + 0.22, pz); post.castShadow = true; grp.add(post); }
    // workload bar on the front edge
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1, 0.08, 0.2), new THREE.MeshBasicMaterial({ color: '#3d7bff' })); bar.position.set(0.1, 0.3, z.d - 0.25); bar.visible = false; grp.add(bar);
    this.root.add(grp);
    const label = document.createElement('div'); label.className = 'fl-dept'; this.labels.append(label);
    const zone = { grp, base, baseMat, edgeMat, bar, color, w: z.w, d: z.d, x: z.x, z: z.z, c: z.c, r: z.r, label, exec: z.exec, glass };
    base.userData = { dept: z.dept.id }; wallA.userData = { dept: z.dept.id }; wallB.userData = { dept: z.dept.id }; zone.pick = [base];
    return zone;
  }
  makeInstances(n) {
    const mat = (o) => new THREE.MeshStandardMaterial({ roughness: 0.7, ...o });
    const mk = (geo, material, name, shadow = true) => { const mesh = new THREE.InstancedMesh(geo, material, Math.max(1, n)); mesh.castShadow = shadow; mesh.receiveShadow = true; mesh.name = name; mesh.count = n; this.root.add(mesh); return { mesh }; };
    const out = {
      desk: mk(new THREE.BoxGeometry(1.05, 0.06, 0.58), mat({ color: '#ffffff' }), 'desk'),
      leg: mk(new THREE.BoxGeometry(0.95, 0.66, 0.1), mat({ color: '#cfd5df' }), 'leg'),
      monitor: mk(new THREE.BoxGeometry(0.46, 0.3, 0.025), new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }), 'monitor', false),
      stand: mk(new THREE.BoxGeometry(0.06, 0.12, 0.06), mat({ color: '#9aa3b2' }), 'stand', false),
      chair: mk(new THREE.BoxGeometry(0.42, 0.06, 0.42), mat({ color: '#2b3342' }), 'chair'),
      back: mk(new THREE.BoxGeometry(0.4, 0.34, 0.05), mat({ color: '#2b3342' }), 'back'),
      body: mk(new THREE.CapsuleGeometry(0.13, 0.26, 3, 8), mat({ color: '#ffffff' }), 'body'),
      head: mk(new THREE.SphereGeometry(0.105, 12, 8), mat({ color: '#f0d9c4' }), 'head'),
    };
    out.stand.mesh.castShadow = false;
    return out;
  }
  placeAgent(a) {
    const { mk } = this, m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(1, 1, 1), p = new THREE.Vector3();
    const lvl = a.role.level || 2, k = 0.9 + lvl * 0.035;
    const put = (key, x, y, z, sc = s) => { m.compose(p.set(x, y, z), q, sc); mk[key].mesh.setMatrixAt(a.i, m); };
    put('desk', a.x, 0.78, a.z); put('leg', a.x, 0.44, a.z - 0.02); put('monitor', a.x, 1.06, a.z - 0.1); put('stand', a.x, 0.9, a.z - 0.1);
    put('chair', a.x, 0.46, a.z + 0.62); put('back', a.x, 0.66, a.z + 0.84);
    put('body', a.x, 0.78, a.z + 0.6, new THREE.Vector3(k, k, k)); put('head', a.x, 1.12 + (k - 1) * 0.3, a.z + 0.6, new THREE.Vector3(k, k, k));
    a.k = k;
    const body = new THREE.Color(a.color).lerp(new THREE.Color('#ffffff'), lvl >= 5 ? 0.0 : lvl >= 4 ? 0.15 : 0.3); if (lvl >= 5) body.multiplyScalar(0.8);
    mk.body.mesh.setColorAt(a.i, body); mk.head.mesh.setColorAt(a.i, new THREE.Color(`hsl(${22 + (a.i * 7) % 14}, ${42 + (a.i * 5) % 18}%, ${70 + (a.i * 3) % 10}%)`));
    mk.desk.mesh.setColorAt(a.i, new THREE.Color('#ffffff')); mk.leg.mesh.setColorAt(a.i, new THREE.Color('#cfd5df')); mk.monitor.mesh.setColorAt(a.i, new THREE.Color('#3a4252'));
    mk.stand.mesh.setColorAt(a.i, new THREE.Color('#9aa3b2')); mk.chair.mesh.setColorAt(a.i, new THREE.Color('#2b3342')); mk.back.mesh.setColorAt(a.i, new THREE.Color('#2b3342'));
  }
  // agents that run in the current profile become individual figures so they can stand up and walk
  makeFigures() {
    this.figures = new Map();
    const mk = this.mk, zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const a of this.agents) {
      if (!a.seat) continue;
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.13 * a.k, 0.26 * a.k, 4, 10), new THREE.MeshStandardMaterial({ color: '#3d7bff', roughness: 0.6 })); body.position.y = 0.78 - 0.0; body.castShadow = true;
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.105 * a.k, 16, 12), new THREE.MeshStandardMaterial({ color: '#f0d9c4', roughness: 0.7 })); head.position.y = 1.12; head.castShadow = true;
      const doc = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.03, 0.28), new THREE.MeshStandardMaterial({ color: '#ffffff' })); doc.position.set(0.12, 0.88, -0.16); doc.visible = false;
      g.add(body, head, doc); g.position.set(a.x, 0, a.z + 0.6);
      // a status marker above the head
      const dot = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 10), new THREE.MeshBasicMaterial({ color: STATE_COLOR.idle, toneMapped: false })); dot.position.y = 1.62; g.add(dot);
      // a ring on the floor so staffed seats stand out
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.62, 40), new THREE.MeshBasicMaterial({ color: '#3d7bff', transparent: true, opacity: 0.0, side: THREE.DoubleSide, toneMapped: false })); ring.rotation.x = -Math.PI / 2; ring.position.set(a.x, 0.3, a.z + 0.55); this.root.add(ring);
      body.userData = head.userData = { agent: a.role.id };
      this.root.add(g);
      this.mk.body.mesh.setMatrixAt(a.i, zero); this.mk.head.mesh.setMatrixAt(a.i, zero);
      const label = document.createElement('div'); label.className = 'fl-seat'; this.labels.append(label);
      const f = { a, g, body, head, doc, dot, ring, label, home: new THREE.Vector3(a.x, 0, a.z + 0.6), state: 'idle', walk: null };
      this.figures.set(a.seat, f); a.fig = f;
    }
    for (const k of ['body', 'head']) mk[k].mesh.instanceMatrix.needsUpdate = true;
    this.pickables = [mk.desk.mesh, mk.body.mesh, mk.head.mesh, mk.chair.mesh, ...[...this.figures.values()].flatMap((f) => [f.body, f.head]), ...this.zones.flatMap((z) => z.pick)];
  }

  // ------------------------------------------------------------------ live state
  update(st) {
    this.state = { seats: st.seats || {}, deptState: st.deptState || {}, deptLoad: st.deptLoad || {}, flow: st.flow || [], talk: st.talk || [], names: st.names || {} };
    const active = Object.keys(this.state.seats).filter((s) => this.state.seats[s].state === 'working');
    // a stage handed from one seat to the next: the earlier person walks the document over
    const gone = this.prevActive.filter((s) => !active.includes(s)), came = active.filter((s) => !this.prevActive.includes(s));
    if (gone.length && came.length && performance.now() - this.lastHandoff > 2500) { this.lastHandoff = performance.now(); this.handoff(gone[gone.length - 1], came[0]); }
    for (const [seat, s] of Object.entries(this.state.seats)) { const f = this.figures.get(seat); if (f && f.state !== s.state && s.state === 'done' && f.state !== 'done') this.spawnTick(f.g.position.clone().setY(1.9)); }
    this.prevActive = active;
    this.refreshAll(); this.buildFlow(); this.dirty = true;
  }
  refreshAll() {
    const mk = this.mk; if (!mk) return;
    const c = new THREE.Color();
    for (const [seat, f] of this.figures) {
      const s = this.state.seats[seat]; const st = s ? s.state : 'idle'; f.state = st;
      f.dot.material.color.set(STATE_COLOR[st] || STATE_COLOR.idle);
      f.ring.material.opacity = st === 'working' ? 0.9 : st === 'blocked' ? 0.9 : 0.35; f.ring.material.color.set(STATE_COLOR[st] === STATE_COLOR.idle ? '#3d7bff' : STATE_COLOR[st]);
      const a = f.a; c.set(st === 'working' ? '#9cc0ff' : st === 'blocked' ? '#ff7b70' : st === 'done' ? '#7be0b2' : '#b9cdf0'); mk.monitor.mesh.setColorAt(a.i, c); a.screen = st;
      f.body.material.color.set(st === 'blocked' ? '#e05a4f' : '#3d7bff');
    }
    mk.monitor.mesh.instanceColor.needsUpdate = true;
    for (const z of this.zones) {
      const ds = this.state.deptState[z.id] || 'idle', load = this.state.deptLoad[z.id] || 0;
      z.state = ds; z.edgeMat.emissiveIntensity = ds === 'idle' ? 0 : 0.55; z.edgeMat.color.set(ds === 'blocked' ? '#ef4b3f' : ds === 'done' ? '#2fb67c' : z.color); z.edgeMat.emissive.set(ds === 'blocked' ? '#ef4b3f' : ds === 'done' ? '#2fb67c' : z.color);
      z.bar.visible = this.layers.load && load > 0; z.bar.scale.x = Math.max(0.2, (z.w - 0.3) * load); z.bar.position.x = 0.1 + (z.bar.scale.x) / 2; z.bar.material.color.set(STATE_COLOR[ds === 'idle' ? 'working' : ds] || STATE_COLOR.working);
    }
  }
  seatPos(seat) { const f = this.figures.get(seat); return f ? f.home.clone().setY(1.0) : null; }

  // ------------------------------------------------------------------ routes along the lanes
  route(a, b) {
    const A = this.agents.find((x) => x.seat === a), B = this.agents.find((x) => x.seat === b); if (!A || !B) return null;
    const fa = new THREE.Vector3(A.x, 0.05, A.z + 1.15), fb = new THREE.Vector3(B.x, 0.05, B.z + 1.15);
    if (A.zone === B.zone) return [new THREE.Vector3(A.x, 0.05, A.z + 0.95), fa, fb, new THREE.Vector3(B.x, 0.05, B.z + 0.95)];
    const za = A.zone, zb = B.zone;
    const laneZ = (z) => (z.exec ? z.z - LANE * 0.8 : this.zLane[Math.min(this.zLane.length - 1, (z.r || 0) + 1)]);
    const laneA = laneZ(za), laneB = laneZ(zb);
    const vx = (() => { const ax = za.x + za.w / 2, bx = zb.x + zb.w / 2, mid = (ax + bx) / 2; return this.xLane.reduce((best, x) => (Math.abs(x - mid) < Math.abs(best - mid) ? x : best), this.xLane[0]); })();
    const pts = [new THREE.Vector3(A.x, 0.05, A.z + 0.95), fa, new THREE.Vector3(A.x, 0.05, laneA)];
    if (Math.abs(laneA - laneB) > 0.01) pts.push(new THREE.Vector3(vx, 0.05, laneA), new THREE.Vector3(vx, 0.05, laneB));
    else pts.push(new THREE.Vector3(vx, 0.05, laneA));
    pts.push(new THREE.Vector3(B.x, 0.05, laneB), fb, new THREE.Vector3(B.x, 0.05, B.z + 0.95));
    return pts;
  }
  handoff(from, to) {
    const f = this.figures.get(from); if (!f || f.walk) return;
    const path = this.route(from, to); if (!path) return;
    f.doc.visible = true;
    f.walk = { pts: path, i: 1, wait: 0, back: false, to };
    f.g.position.set(path[0].x, 0, path[0].z);
  }
  buildFlow() {
    if (this.flowGroup) { this.root.remove(this.flowGroup); this.flowGroup.traverse((o) => o.geometry?.dispose?.()); this.flowGroup = null; }
    if (!this.layers.flow || !this.figures.size) return;
    const g = new THREE.Group(), flow = this.state.flow || [];
    const hot = new THREE.MeshBasicMaterial({ color: '#3d7bff', transparent: true, opacity: 0.85, toneMapped: false }), cold = new THREE.MeshBasicMaterial({ color: this.theme === 'dark' ? '#5c6f94' : '#b7c4db', transparent: true, opacity: 0.8 });
    this.packetPaths = [];
    for (let i = 0; i < flow.length - 1; i++) {
      const a = flow[i], b = flow[i + 1]; if (a === b) continue;
      const r = this.route(a, b); if (!r) continue;
      const pts = r.map((p) => p.clone().setY(0.1));
      const curve = new THREE.CurvePath(); for (let k = 0; k < pts.length - 1; k++) curve.add(new THREE.LineCurve3(pts[k], pts[k + 1]));
      const isHot = this.state.seats[a]?.state === 'working' || this.state.seats[b]?.state === 'working';
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(8, pts.length * 6), isHot ? 0.07 : 0.045, 6, false), isHot ? hot : cold); g.add(tube);
      if (isHot) this.packetPaths.push(curve);
    }
    this.flowGroup = g; this.root.add(g);
    if (!this.packet) { this.packet = new THREE.Mesh(new THREE.SphereGeometry(0.17, 16, 12), new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false })); this.packet.castShadow = false; }
    this.root.add(this.packet);
  }
  spawnTick(pos) {
    const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
    x.fillStyle = '#2fb67c'; x.beginPath(); x.arc(64, 64, 56, 0, 7); x.fill(); x.strokeStyle = '#fff'; x.lineWidth = 14; x.lineCap = 'round'; x.lineJoin = 'round'; x.beginPath(); x.moveTo(36, 66); x.lineTo(56, 86); x.lineTo(92, 44); x.stroke();
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthTest: false, toneMapped: false })); spr.position.copy(pos); spr.scale.setScalar(0.01); spr.renderOrder = 10;
    this.root.add(spr); this.ticks.push({ spr, t: 0 });
  }
  talkBeams() {
    for (const b of this.beams) { this.root.remove(b.line); b.line.geometry.dispose(); } this.beams = [];
    for (const m of this.state.talk || []) {
      const a = this.seatPos(m.from), b = this.seatPos(m.to === 'all' ? 'lead' : m.to) || this.seatPos('lead'); if (!a || !b || a.distanceTo(b) < 0.1) continue;
      const mid = a.clone().add(b).multiplyScalar(0.5); mid.y += 3 + a.distanceTo(b) * 0.12;
      const geo = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(a, mid, b), 28, 0.04, 5, false);
      const line = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: '#6aa5ff', transparent: true, opacity: 0.7, toneMapped: false })); this.root.add(line); this.beams.push({ line });
    }
  }

  // ------------------------------------------------------------------ camera
  fitCamera() {
    const span = Math.max(this.W + 16, (this.D + 26) * 1.5);
    this.cam.fit = span * 1.0; this.cam.dist = this.cam.fit; this.cam.tx = 0; this.cam.ty = 0; this.cam.tz = 4; this.cam.yaw = 0.72; this.cam.elev = 0.66; this.cam.vyaw = 0; this.cam.velev = 0;
  }
  fly(to, ms = 900) { this.tween = { from: { ...this.cam }, to: { ...this.cam, ...to }, t: 0, ms }; this.dirty = true; }
  overview() { this.select(null, true); this.fly({ tx: 0, tz: 4, ty: 0, dist: this.cam.fit, yaw: 0.72, elev: 0.66 }, 1000); }
  topDown() { this.fly({ elev: 1.5, yaw: 0, dist: this.cam.fit * 0.95, tx: 0, tz: 4 }, 900); }
  zoom(k) { this.tween = null; this.zoomTarget = Math.max(7, Math.min(this.cam.fit * 1.4, (this.zoomTarget || this.cam.dist) * k)); this.dirty = true; }
  rotateBy(d) { this.fly({ yaw: this.cam.yaw + d }, 600); }
  flyToDept(id) { const z = this.byDept.get(id); if (!z) return; this.select({ type: 'dept', id }, true); this.fly({ tx: z.x + z.w / 2, ty: 0, tz: z.z + z.d / 2, dist: Math.max(18, Math.max(z.w, z.d) * 1.55), elev: 0.78, yaw: 0.62 }, 1000); }
  flyToAgent(roleId) { const a = this.byRole.get(roleId); if (!a) return; this.select({ type: 'agent', id: roleId }, true); this.fly({ tx: a.x, ty: 0.6, tz: a.z + 0.4, dist: 11, elev: 0.62, yaw: 0.5 }, 900); }
  select(s, silent) { this.sel = s; for (const z of this.zones) z.glass.opacity = s && s.type === 'dept' && s.id !== z.id ? 0.08 : 0.2; for (const f of this.figures.values()) f.ring.scale.setScalar(s && s.type === 'agent' && s.id === f.a.role.id ? 1.25 : 1); if (!silent) this.onSelect(s); this.dirty = true; }
  setPanMode(on) { this.panMode = on; }
  setLayers(l) { Object.assign(this.layers, l); this.refreshAll(); this.buildFlow(); this.dirty = true; }
  camPos() { const c = this.cam, ce = Math.cos(c.elev); return new THREE.Vector3(c.tx + Math.sin(c.yaw) * ce * c.dist, c.ty + Math.sin(c.elev) * c.dist, c.tz + Math.cos(c.yaw) * ce * c.dist); }

  // ------------------------------------------------------------------ input
  bind() {
    const cv = this.canvas;
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    const setMouse = (e) => { const r = cv.getBoundingClientRect(); this.mouse = { x: e.clientX - r.left, y: e.clientY - r.top }; };
    cv.addEventListener('pointerdown', (e) => { setMouse(e); cv.setPointerCapture(e.pointerId); this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, btn: e.button, shift: e.shiftKey }); this.tween = null; this.moved = 0; });
    cv.addEventListener('pointermove', (e) => {
      const r = cv.getBoundingClientRect(); this.mouse = { x: e.clientX - r.left, y: e.clientY - r.top };
      const p = this.pointers.get(e.pointerId);
      if (p) {
        const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY; this.moved += Math.abs(dx) + Math.abs(dy);
        if (this.pointers.size === 2) { const [a, b] = [...this.pointers.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); if (this.pinch) this.zoom(this.pinch / d); this.pinch = d; return; }
        if (p.btn === 2 || p.shift || this.panMode) { const k = this.cam.dist / 700, c = this.cam; c.tx -= (dx * Math.cos(c.yaw) + dy * Math.sin(c.yaw) * 1.4) * k * 1.0; c.tz -= (-dx * Math.sin(c.yaw) + dy * Math.cos(c.yaw) * 1.4) * k * 1.0; }
        else { this.cam.vyaw = -dx * 0.0042; this.cam.velev = dy * 0.0036; this.cam.yaw += this.cam.vyaw; this.cam.elev = Math.max(0.3, Math.min(1.5, this.cam.elev + this.cam.velev)); }
        this.dirty = true;
      } else { this.pickAt(false); }
    });
    cv.addEventListener('pointerup', (e) => { setMouse(e); this.pinch = 0; const p = this.pointers.get(e.pointerId); this.pointers.delete(e.pointerId); if (p && this.moved < 6) this.pickAt(true); });
    cv.addEventListener('pointerleave', () => { this.mouse = null; if (this.hover) { this.hover = null; this.onHover(null); } });
    cv.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(Math.exp(e.deltaY * 0.0014)); }, { passive: false });
    cv.addEventListener('dblclick', () => this.overview());
  }
  pickAt(click) {
    if (!this.mouse || !this.pickables) return;
    const r = this.canvas.getBoundingClientRect(); this.ray.setFromCamera(new THREE.Vector2((this.mouse.x / r.width) * 2 - 1, -(this.mouse.y / r.height) * 2 + 1), this.camera);
    const hits = this.ray.intersectObjects(this.pickables, false); let hit = null;
    for (const h of hits) {
      if (h.object.isInstancedMesh && h.instanceId !== undefined) { const a = this.agents[h.instanceId]; if (a) { hit = { type: 'agent', id: a.role.id }; break; } }
      else if (h.object.userData.agent) { hit = { type: 'agent', id: h.object.userData.agent }; break; }
      else if (h.object.userData.dept) { hit = { type: 'dept', id: h.object.userData.dept }; break; }
    }
    if (click) { if (hit) { hit.type === 'dept' ? this.flyToDept(hit.id) : this.flyToAgent(hit.id); this.onSelect(hit); } else if (this.sel) { this.overview(); this.onSelect(null); } return; }
    const key = hit ? hit.type + hit.id : ''; if (key !== (this.hover ? this.hover.type + this.hover.id : '')) { this.hover = hit; this.canvas.style.cursor = hit ? 'pointer' : 'grab'; this.onHover(hit ? { ...hit, x: this.mouse.x, y: this.mouse.y } : null); }
    else if (hit) this.onHover({ ...hit, x: this.mouse.x, y: this.mouse.y });
  }
  resize() { const w = this.el.clientWidth, h = this.el.clientHeight; if (!w || !h) return; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.w = w; this.h = h; this.dirty = true; }

  // ------------------------------------------------------------------ frame loop
  loop(now) {
    if (!this.alive) return;
    this.raf = requestAnimationFrame((t) => this.loop(t));
    if (!this.canvas.offsetParent || document.hidden) return;
    const dt = Math.min(0.05, (now - (this.last || now)) / 1000); this.last = now; const T = (now - this.t0) / 1000;
    const c = this.cam; let moving = false;
    if (this.tween) { const tw = this.tween; tw.t += dt * 1000; const k = ease(Math.min(1, tw.t / tw.ms)); for (const key of ['yaw', 'elev', 'dist', 'tx', 'ty', 'tz']) c[key] = lerp(tw.from[key], tw.to[key], k); if (tw.t >= tw.ms) this.tween = null; moving = true; }
    if (this.zoomTarget) { c.dist += (this.zoomTarget - c.dist) * Math.min(1, dt * 9); if (Math.abs(this.zoomTarget - c.dist) < 0.02) this.zoomTarget = null; moving = true; }
    if (!this.pointers.size && (Math.abs(c.vyaw) > 0.0003 || Math.abs(c.velev) > 0.0003)) { c.vyaw *= 0.9; c.velev *= 0.9; c.yaw += c.vyaw; c.elev = Math.max(0.3, Math.min(1.5, c.elev + c.velev)); moving = true; }
    const anim = this.figures.size && ([...this.figures.values()].some((f) => f.state === 'working' || f.walk) || this.ticks.length || this.beams.length);
    if (!moving && !this.dirty && !anim) return;
    this.dirty = false;
    // walkers
    for (const f of this.figures.values()) {
      const w = f.walk;
      if (w) {
        if (w.wait > 0) { w.wait -= dt; if (w.wait <= 0 && !w.back) { w.back = true; w.pts = [...w.pts].reverse(); w.i = 1; f.doc.visible = false; } }
        else { const tgt = w.pts[w.i]; const d = new THREE.Vector3().subVectors(tgt, f.g.position).setY(0); const step = 3.6 * dt; if (d.length() <= step) { f.g.position.set(tgt.x, 0, tgt.z); w.i++; if (w.i >= w.pts.length) { if (!w.back) { w.wait = 0.9; this.spawnTick(f.g.position.clone().setY(1.9)); } else { f.walk = null; f.g.position.copy(f.home); f.g.rotation.y = 0; } } } else { d.normalize(); f.g.position.addScaledVector(d, step); f.g.rotation.y = Math.atan2(d.x, d.z) + Math.PI; f.g.children[0].position.y = 0.78 + Math.abs(Math.sin(T * 12)) * 0.03; } }
      } else f.g.position.y = 0;
      const live = f.state === 'working' || f.state === 'blocked' ? 1 + 0.25 * Math.sin(T * 4.5) : 1; f.dot.scale.setScalar(live); f.dot.position.y = (f.walk ? 1.62 : 1.62) + 0.04 * Math.sin(T * 3 + f.a.i);
      if (f.state === 'working' && !f.walk) { const k = 0.5 + 0.5 * Math.sin(T * 6 + f.a.i); this.mk.monitor.mesh.setColorAt(f.a.i, new THREE.Color().setHSL(0.6, 0.9, 0.72 + 0.12 * k)); this.mk.monitor.mesh.instanceColor.needsUpdate = true; }
    }
    // active-department pulse and flowing packet
    for (const z of this.zones) if (z.state === 'active' || z.state === 'blocked') z.edgeMat.emissiveIntensity = 0.45 + 0.3 * Math.sin(T * 3);
    if (this.packet) { const paths = this.packetPaths || []; this.packet.visible = paths.length > 0 && this.layers.flow; if (paths.length) { const u = (T * 0.12) % 1; const idx = Math.floor(u * paths.length), p = paths[idx].getPointAt((u * paths.length) % 1); this.packet.position.copy(p).setY(0.35); } }
    for (const t of this.ticks) { t.t += dt; const k = Math.min(1, t.t / 1.6); t.spr.scale.setScalar(k < 0.2 ? (k / 0.2) * 0.9 : 0.9); t.spr.position.y += dt * 0.5; t.spr.material.opacity = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4; }
    this.ticks = this.ticks.filter((t) => { if (t.t < 1.6) return true; this.root.remove(t.spr); t.spr.material.map.dispose(); t.spr.material.dispose(); return false; });
    if (this.talkDirty !== JSON.stringify(this.state.talk)) { this.talkDirty = JSON.stringify(this.state.talk); this.talkBeams(); }
    // camera
    const p = this.camPos(); this.camera.position.copy(p); this.camera.lookAt(c.tx, c.ty, c.tz);
    this.sun.position.set(c.tx - 34, 60, c.tz + 30); this.sun.target.position.set(c.tx, 0, c.tz);
    const ext = Math.min(110, Math.max(30, c.dist * 0.9)); const sc = this.sun.shadow.camera; if (sc.right !== ext) { sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.near = 1; sc.far = 220; sc.updateProjectionMatrix(); }
    this.renderer.render(this.scene, this.camera);
    this.placeLabels();
  }
  placeLabels() {
    const v = new THREE.Vector3(), w = this.w, h = this.h, close = this.cam.dist < this.cam.fit * 0.55;
    const proj = (x, y, z) => { v.set(x, y, z).project(this.camera); return v.z > 1 ? null : [(v.x * 0.5 + 0.5) * w, (-v.y * 0.5 + 0.5) * h]; };
    for (const z of this.zones) {
      const p = proj(z.x + z.w / 2, 0.3, z.z + z.d + 0.2); const el = z.label;
      if (!p || !this.layers.names) { el.style.display = 'none'; continue; }
      el.style.display = 'flex'; el.style.transform = `translate(-50%, 0) translate(${p[0]}px, ${p[1]}px)`; el.style.opacity = this.sel && this.sel.type === 'dept' && this.sel.id !== z.id ? 0.35 : 1;
      const key = [z.name, z.n, z.state, this.state.deptLoad[z.id]].join('|'); if (el.dataset.k !== key) { el.dataset.k = key; const live = this.agents.filter((a) => a.zone === z && a.seat && this.state.seats[a.seat]?.state === 'working').length, staffed = this.agents.filter((a) => a.zone === z && a.seat).length; el.className = 'fl-dept s-' + z.state; el.innerHTML = ''; const b = document.createElement('b'); b.textContent = z.name; const s = document.createElement('span'); s.textContent = `${z.n} agents${staffed ? ` · ${live} working` : ''}`; const dot = document.createElement('i'); el.append(dot, b, s); }
    }
    for (const f of this.figures.values()) {
      const el = f.label, show = this.layers.names && (close || (this.sel && this.sel.type === 'agent' && this.sel.id === f.a.role.id) || f.state === 'working'); const p = show ? proj(f.g.position.x, 2.0, f.g.position.z) : null;
      if (!p) { el.style.display = 'none'; continue; }
      el.style.display = 'block'; el.style.transform = `translate(-50%, -100%) translate(${p[0]}px, ${p[1]}px)`; el.textContent = this.state.names?.[f.a.seat] || f.a.role.title; el.className = 'fl-seat s-' + f.state;
    }
  }
  dispose() { this.alive = false; cancelAnimationFrame(this.raf); this.ro.disconnect(); this.renderer.dispose(); this.canvas.remove(); this.labels.remove(); }
}
export const FLOOR_COLORS = DCOLOR;
