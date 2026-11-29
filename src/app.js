// STRATA web app: 3D board (Three.js), flat level boards, AI opponents.
// Bundled by build.mjs together with engine.js; THREE and GENERATIONS are in scope.

const $ = (s) => document.querySelector(s);
const GLYPH = { 1: '♟', 2: '♞', 3: '♝', 4: '♜', 5: '♛', 6: '♚' };
const PIECE_NAMES = { 1: 'Pawn', 2: 'Knight', 3: 'Bishop', 4: 'Rook', 5: 'Queen', 6: 'King' };

// ---------------------------------------------------------------- state
const state = {
  pos: Position.initial(),
  moves: [],          // move ints played
  names: [],          // notation strings
  mode: 'ai',         // 'ai' | 'human'
  humanSide: 0,
  levelIdx: GENERATIONS.length - 1,
  selected: -1,
  targets: [],
  thinking: false,
  over: null,
  lastMove: 0,
  hint: 0,
  focus: -1,          // -1 all levels, else 0..2
  evalWhite: 0,
};

// ---------------------------------------------------------------- AI worker
const workerSrc = document.getElementById('worker-src').textContent;
let worker = null, searchId = 0;
function makeWorker() {
  if (worker) worker.terminate();
  worker = new Worker(URL.createObjectURL(new Blob([workerSrc], { type: 'text/javascript' })));
  worker.onmessage = onWorkerMsg;
}
makeWorker();

function onWorkerMsg(e) {
  const d = e.data;
  if (d.id !== searchId) return;
  if (d.type === 'info') {
    const sc = state.pos.side === 0 ? d.score : -d.score;
    showThinking(d.depth, d.nodes, sc);
  } else if (d.type === 'done') {
    if (d.purpose === 'hint') {
      state.hint = d.move; state.thinking = false; renderAll();
      setStatus('Hint: ' + state.pos.moveName(d.move));
      return;
    }
    state.thinking = false;
    const sc = state.pos.side === 0 ? d.score : -d.score;
    if (Math.abs(sc) < MATE - 200) state.evalWhite = sc; else state.evalWhite = sc > 0 ? 9999 : -9999;
    playMove(d.move, true);
  }
}

function requestAI(purpose = 'move') {
  const lvl = GENERATIONS[state.levelIdx];
  const opts = purpose === 'hint'
    ? { timeMs: 1200 }
    : (lvl.timeMs ? { timeMs: lvl.timeMs } : { maxNodes: lvl.nodes });
  const w = purpose === 'hint' ? GENERATIONS[GENERATIONS.length - 1].weights : lvl.weights;
  state.thinking = true;
  searchId++;
  worker.postMessage({ id: searchId, purpose, moves: state.moves, weights: w, opts });
  renderPanel();
}

// ---------------------------------------------------------------- game flow
function humanToMove() {
  if (state.over) return false;
  if (state.mode === 'human') return true;
  if (state.mode === 'watch') return false;
  return state.pos.side === state.humanSide;
}

function playMove(m, animate) {
  const name = state.pos.moveName(m);
  const from = mFrom(m), to = mTo(m);
  const captured = state.pos.board[to] !== EMPTY;
  state.pos.make(m);
  state.moves.push(m); state.names.push(name);
  state.lastMove = m; state.selected = -1; state.targets = []; state.hint = 0;
  state.over = state.pos.status();
  sound(captured);
  if (animate) animateMove(from, to, () => { renderAll(); afterMove(); });
  else { renderAll(); afterMove(); }
  save();
}

function afterMove() {
  if (state.over) { showResult(); return; }
  if (state.mode === 'watch') { setTimeout(() => { if (state.mode === 'watch' && !state.thinking && !state.over) requestAI(); }, 500); return; }
  if (state.mode === 'ai' && state.pos.side !== state.humanSide) requestAI();
  else setStatus(state.pos.inCheck() ? 'Check! Your move.' : (state.mode === 'human' ? (state.pos.side ? 'Black' : 'White') + ' to move.' : 'Your move.'));
}

function newGame(side) {
  makeWorker();
  state.pos = Position.initial(); state.moves = []; state.names = [];
  state.selected = -1; state.targets = []; state.over = null; state.lastMove = 0; state.hint = 0;
  state.thinking = false; state.evalWhite = 0;
  if (side !== undefined) state.humanSide = side;
  $('#result').hidden = true;
  orientCamera();
  renderAll();
  save();
  afterMove();
}

function undo() {
  if (!state.moves.length) return;
  makeWorker(); state.thinking = false;
  if (state.mode === 'watch') state.mode = 'human';
  const back = state.mode === 'ai' ? (state.pos.side === state.humanSide ? 2 : 1) : 1;
  const moves = state.moves.slice(0, Math.max(0, state.moves.length - back));
  replay(moves);
  $('#result').hidden = true;
  renderAll(); save(); afterMove();
}

function replay(moves) {
  state.pos = Position.initial(); state.moves = []; state.names = [];
  for (const m of moves) { state.names.push(state.pos.moveName(m)); state.pos.make(m); state.moves.push(m); }
  state.lastMove = moves.length ? moves[moves.length - 1] : 0;
  state.selected = -1; state.targets = []; state.hint = 0;
  state.over = state.pos.status();
}

function onSquare(s) {
  if (!humanToMove() || state.thinking || animating) return;
  const p = state.pos.board[s];
  if (state.selected >= 0) {
    const cands = state.targets.filter((m) => mTo(m) === s);
    if (cands.length) {
      if (cands.length > 1) { askPromotion(cands); return; }
      playMove(cands[0], true); return;
    }
  }
  if (p !== EMPTY && ((p >> 3) & 1) === state.pos.side) {
    if (state.selected === s) { state.selected = -1; state.targets = []; }
    else { state.selected = s; state.targets = state.pos.legalMoves().filter((m) => mFrom(m) === s); }
  } else { state.selected = -1; state.targets = []; }
  renderAll();
}

function askPromotion(cands) {
  const box = $('#promo'); box.innerHTML = '';
  for (const t of [QUEEN, ROOK, BISHOP, KNIGHT]) {
    const m = cands.find((c) => mPromo(c) === t);
    const b = document.createElement('button');
    b.className = 'promo-btn ' + (state.pos.side ? 'blk' : 'wht');
    b.textContent = GLYPH[t]; b.title = PIECE_NAMES[t];
    b.onclick = () => { box.hidden = true; playMove(m, true); };
    box.appendChild(b);
  }
  box.hidden = false;
}

// ---------------------------------------------------------------- persistence
function save() {
  try { localStorage.setItem('strata-game', JSON.stringify({ moves: state.moves, mode: state.mode, humanSide: state.humanSide, levelIdx: state.levelIdx })); } catch (e) {}
}
function load(snap) {
  let d = snap;
  if (!d) { try { d = JSON.parse(localStorage.getItem('strata-game') || 'null'); } catch (e) { d = null; } }
  if (!d) return;
  state.mode = d.mode || 'ai'; state.humanSide = d.humanSide || 0;
  if (d.levelIdx >= 0 && d.levelIdx < GENERATIONS.length) state.levelIdx = d.levelIdx;
  try { replay(d.moves || []); } catch (e) { replay([]); }
}

// ---------------------------------------------------------------- sound
let actx = null;
function sound(capture) {
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    const t = actx.currentTime, o = actx.createOscillator(), g = actx.createGain();
    o.type = 'triangle'; o.frequency.setValueAtTime(capture ? 180 : 320, t);
    o.frequency.exponentialRampToValueAtTime(capture ? 90 : 160, t + 0.09);
    g.gain.setValueAtTime(0.16, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 0.13);
  } catch (e) {}
}

// ================================================================= 3D SCENE
const GAP = 3.0;
const LEVEL_COLORS = [
  { light: 0x5b7486, dark: 0x34495a, edge: 0x7fa2b8 },  // Low: basalt
  { light: 0xd2a868, dark: 0x9a7140, edge: 0xf0c789 },  // Mid: sandstone
  { light: 0xdfe4dd, dark: 0xa3aea7, edge: 0xffffff },  // High: limestone
];
const view = $('#view');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
view.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
const target = new THREE.Vector3(0, GAP, 0);
const orbit = { az: 0, pol: 1.12, dist: 15 };

scene.add(new THREE.HemisphereLight(0xdbe6ff, 0x2a2016, 1.1));
const sun = new THREE.DirectionalLight(0xfff1dc, 2.2);
sun.position.set(5, 16, 7); sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 40 });
scene.add(sun);
const rim = new THREE.DirectionalLight(0x88aaff, 0.6); rim.position.set(-6, 4, -8); scene.add(rim);

const world = (s) => new THREE.Vector3(SX[s] - 2.5, SZ[s] * GAP, 2.5 - SY[s]);
const squareMeshes = new Map();
const levelGroups = [];
const pickables = [];

for (let z = 0; z < 3; z++) {
  const g = new THREE.Group(); levelGroups.push(g); scene.add(g);
  const c = LEVEL_COLORS[z];
  for (let y = 0; y < 6; y++) for (let x = 0; x < 6; x++) {
    const s = sq(x, y, z);
    const light = (x + y + z) % 2 === 1;
    const mat = new THREE.MeshStandardMaterial({ color: light ? c.light : c.dark, roughness: 0.55, metalness: 0.05, transparent: true, opacity: 0.8 });
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.07, 0.98), mat);
    m.position.copy(world(s)).add(new THREE.Vector3(0, -0.035, 0));
    m.receiveShadow = true;
    m.userData = { sq: s, base: mat.color.clone(), baseOpacity: 0.9 };
    g.add(m); squareMeshes.set(s, m); pickables.push(m);
  }
  const frame = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(6.12, 0.1, 6.12)),
    new THREE.LineBasicMaterial({ color: c.edge, transparent: true, opacity: 0.55 }));
  frame.position.set(0, z * GAP - 0.035, 0); g.add(frame);
  // level label
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const cx = cv.getContext('2d'); cx.fillStyle = '#' + c.edge.toString(16).padStart(6, '0');
  cx.font = '700 92px Syne, Arial, sans-serif'; cx.textAlign = 'center'; cx.textBaseline = 'middle';
  cx.fillText(LEVEL_NAMES[z], 64, 70);
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, opacity: 0.85 }));
  spr.scale.set(0.7, 0.7, 1); spr.position.set(-3.75, z * GAP + 0.1, 3.1); g.add(spr);
}
// corner pillars
for (const [px, pz] of [[-3.06, -3.06], [3.06, -3.06], [-3.06, 3.06], [3.06, 3.06]]) {
  const p = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, GAP * 2, 8),
    new THREE.MeshStandardMaterial({ color: 0x8b98a5, metalness: 0.6, roughness: 0.3 }));
  p.position.set(px, GAP, pz); scene.add(p);
}
// file / rank coordinates on the low level
function coordSprite(text, x, y, z) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d'); c.fillStyle = '#9aa7b2'; c.font = '600 40px "JetBrains Mono", monospace';
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, 32, 34);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, opacity: 0.8 }));
  s.scale.set(0.38, 0.38, 1); s.position.set(x, y, z); scene.add(s);
}
for (let i = 0; i < 6; i++) { coordSprite('abcdef'[i], i - 2.5, -0.05, 3.45); coordSprite(String(i + 1), 3.45, -0.05, 2.5 - i); }

// ---- piece geometry
const V2 = (r, y) => new THREE.Vector2(r, y);
const BASE = [V2(0, 0), V2(0.33, 0), V2(0.33, 0.06), V2(0.27, 0.1)];
const lathe = (pts) => new THREE.LatheGeometry(BASE.concat(pts.map(([r, y]) => V2(r, y))), 28);
const GEO = {};
function buildGeos() {
  GEO[PAWN] = [[lathe([[0.14, 0.28], [0.19, 0.31], [0.12, 0.34], [0, 0.34]])], [new THREE.SphereGeometry(0.15, 20, 14), 0, 0.46, 0]];
  GEO[ROOK] = [[lathe([[0.2, 0.18], [0.2, 0.5], [0.27, 0.53], [0.27, 0.66], [0, 0.66]])]];
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2;
    GEO[ROOK].push([new THREE.BoxGeometry(0.12, 0.1, 0.12), Math.cos(a) * 0.19, 0.7, Math.sin(a) * 0.19]);
  }
  GEO[BISHOP] = [[lathe([[0.14, 0.34], [0.2, 0.37], [0.13, 0.41], [0.17, 0.55], [0.11, 0.69], [0, 0.73]])], [new THREE.SphereGeometry(0.055, 12, 10), 0, 0.77, 0]];
  GEO[QUEEN] = [[lathe([[0.15, 0.36], [0.23, 0.4], [0.15, 0.45], [0.19, 0.7], [0.25, 0.75], [0.12, 0.78], [0, 0.8]])], [new THREE.SphereGeometry(0.08, 14, 10), 0, 0.85, 0]];
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    GEO[QUEEN].push([new THREE.SphereGeometry(0.035, 8, 6), Math.cos(a) * 0.22, 0.78, Math.sin(a) * 0.22]);
  }
  GEO[KING] = [[lathe([[0.16, 0.38], [0.24, 0.42], [0.16, 0.47], [0.2, 0.74], [0.24, 0.79], [0, 0.82]])],
    [new THREE.BoxGeometry(0.07, 0.26, 0.07), 0, 0.95, 0], [new THREE.BoxGeometry(0.2, 0.07, 0.07), 0, 0.97, 0]];
  GEO[KNIGHT] = [[lathe([[0.2, 0.16], [0.2, 0.22], [0, 0.22]])], ['knight']];
}
buildGeos();
const knightHead = (() => {
  const shape = new THREE.Shape();
  shape.moveTo(-0.16, 0); shape.lineTo(0.17, 0); shape.lineTo(0.12, 0.3); shape.lineTo(0.3, 0.38);
  shape.lineTo(0.28, 0.5); shape.lineTo(0.05, 0.62); shape.lineTo(-0.04, 0.68); shape.lineTo(-0.1, 0.56);
  shape.quadraticCurveTo(-0.22, 0.3, -0.16, 0);
  const g = new THREE.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 3 });
  g.translate(0, 0, -0.08); return g;
})();

const MAT = [
  new THREE.MeshStandardMaterial({ color: 0xf2ead8, roughness: 0.32, metalness: 0.02 }),
  new THREE.MeshStandardMaterial({ color: 0x1d2228, roughness: 0.22, metalness: 0.35 }),
];
function makePiece(pc) {
  const t = pc & 7, col = (pc >> 3) & 1;
  const grp = new THREE.Group();
  const mat = MAT[col].clone(); mat.transparent = true;
  for (const part of GEO[t]) {
    let mesh;
    if (part[0] === 'knight') {
      mesh = new THREE.Mesh(knightHead, mat); mesh.position.set(0, 0.2, 0);
      mesh.rotation.y = col === 0 ? Math.PI / 2 - 0.7 : -Math.PI / 2 - 0.7;
    } else {
      mesh = new THREE.Mesh(part[0], mat);
      if (part.length > 1) mesh.position.set(part[1], part[2], part[3]);
    }
    mesh.castShadow = true;
    grp.add(mesh);
  }
  grp.userData.mat = mat;
  return grp;
}

const pieceGroup = new THREE.Group(); scene.add(pieceGroup);
const pieceMeshes = new Map();
const markGroup = new THREE.Group(); scene.add(markGroup);
const dotGeo = new THREE.CylinderGeometry(0.13, 0.13, 0.03, 20);
const ringGeo = new THREE.TorusGeometry(0.4, 0.045, 8, 32); ringGeo.rotateX(Math.PI / 2);
const MARK = {
  move: new THREE.MeshBasicMaterial({ color: 0x8fe0b8, transparent: true, opacity: 0.9 }),
  cap: new THREE.MeshBasicMaterial({ color: 0xff7a5c, transparent: true, opacity: 0.95 }),
  sel: new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, opacity: 0.95 }),
  check: new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.95 }),
  hint: new THREE.MeshBasicMaterial({ color: 0x7ab8ff, transparent: true, opacity: 0.95 }),
};

function rebuildPieces() {
  pieceGroup.clear(); pieceMeshes.clear();
  for (const s of SQUARES) {
    const pc = state.pos.board[s];
    if (pc === EMPTY) continue;
    const g = makePiece(pc);
    g.position.copy(world(s));
    g.userData.sq = s;
    pieceGroup.add(g); pieceMeshes.set(s, g);
  }
}

function addMark(s, kind, ring) {
  const m = new THREE.Mesh(ring ? ringGeo : dotGeo, MARK[kind]);
  m.position.copy(world(s)).add(new THREE.Vector3(0, 0.03, 0));
  markGroup.add(m);
}

function render3D() {
  rebuildPieces();
  markGroup.clear();
  const last = state.lastMove;
  for (const [s, m] of squareMeshes) {
    m.material.color.copy(m.userData.base);
    if (last && (s === mFrom(last) || s === mTo(last))) m.material.color.lerp(new THREE.Color(0xffc861), 0.55);
  }
  if (state.selected >= 0) addMark(state.selected, 'sel', true);
  for (const m of state.targets) {
    const t = mTo(m);
    addMark(t, state.pos.board[t] !== EMPTY ? 'cap' : 'move', state.pos.board[t] !== EMPTY);
  }
  if (state.hint) { addMark(mFrom(state.hint), 'hint', true); addMark(mTo(state.hint), 'hint', true); }
  if (state.pos.inCheck()) addMark(state.pos.king[state.pos.side], 'check', true);
  applyFocus();
}

function applyFocus() {
  for (const [s, m] of squareMeshes) {
    const on = state.focus < 0 || SZ[s] === state.focus;
    m.material.opacity = on ? 0.8 : 0.12;
  }
  levelGroups.forEach((g, z) => g.children.forEach((c) => {
    if (c.isLineSegments) c.material.opacity = (state.focus < 0 || state.focus === z) ? 0.55 : 0.12;
  }));
  for (const [s, g] of pieceMeshes) {
    const on = state.focus < 0 || SZ[s] === state.focus;
    g.userData.mat.opacity = on ? 1 : 0.14;
    g.userData.mat.depthWrite = on;
  }
  for (const m of markGroup.children) {
    const z = Math.round(m.position.y / GAP);
    m.visible = state.focus < 0 || z === state.focus;
  }
}

// ---- move animation
let animating = false;
function animateMove(from, to, done) {
  const g = pieceMeshes.get(from);
  if (!g || matchMedia('(prefers-reduced-motion: reduce)').matches) { done(); return; }
  animating = true;
  const a = world(from), b = world(to), t0 = performance.now(), dur = 380;
  const lift = 0.5 + Math.abs(a.y - b.y) * 0.25;
  const victim = pieceMeshes.get(to);
  (function step(now) {
    const t = Math.min(1, (now - t0) / dur), e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    g.position.lerpVectors(a, b, e); g.position.y += Math.sin(Math.PI * e) * lift;
    if (victim) victim.scale.setScalar(1 - e * 0.9);
    if (t < 1) requestAnimationFrame(step); else { animating = false; done(); }
  })(t0);
}

// ---- camera + input
function orientCamera() { orbit.az = state.mode === 'ai' && state.humanSide === 1 ? Math.PI : 0; }
function updateCamera() {
  const { az, pol, dist } = orbit;
  camera.position.set(target.x + dist * Math.sin(pol) * Math.sin(az), target.y + dist * Math.cos(pol), target.z + dist * Math.sin(pol) * Math.cos(az));
  camera.lookAt(target);
}
function resize() {
  const r = view.getBoundingClientRect();
  renderer.setSize(r.width, r.height, false);
  camera.aspect = r.width / Math.max(1, r.height);
  // keep the whole board (about 8.4 units wide) in frame on narrow screens
  orbit.dist = Math.max(15, 4.2 / (Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect));
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(view);

const pointers = new Map();
let dragStart = null, pinch0 = 0, dist0 = 0;
const canvas = renderer.domElement;
canvas.style.touchAction = 'none';
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) dragStart = { x: e.clientX, y: e.clientY, az: orbit.az, pol: orbit.pol, moved: false };
  if (pointers.size === 2) { const [p, q] = [...pointers.values()]; pinch0 = Math.hypot(p.x - q.x, p.y - q.y); dist0 = orbit.dist; dragStart = null; }
});
canvas.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) { hover(e); return; }
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [p, q] = [...pointers.values()];
    orbit.dist = Math.min(36, Math.max(7, dist0 * pinch0 / Math.max(1, Math.hypot(p.x - q.x, p.y - q.y))));
  } else if (dragStart) {
    const dx = e.clientX - dragStart.x, dy = e.clientY - dragStart.y;
    if (Math.hypot(dx, dy) > 5) dragStart.moved = true;
    if (dragStart.moved) {
      orbit.az = dragStart.az - dx * 0.008;
      orbit.pol = Math.min(1.45, Math.max(0.18, dragStart.pol - dy * 0.006));
    }
  }
});
const endPointer = (e) => {
  if (pointers.size === 1 && dragStart && !dragStart.moved) pick(e);
  pointers.delete(e.pointerId);
  if (!pointers.size) dragStart = null;
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', (e) => { pointers.delete(e.pointerId); dragStart = null; });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); orbit.dist = Math.min(36, Math.max(7, orbit.dist * (1 + Math.sign(e.deltaY) * 0.08))); }, { passive: false });

const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
function castAt(e) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const objs = pickables.concat(pieceGroup.children);
  const hits = ray.intersectObjects(objs, true);
  for (const h of hits) {
    let o = h.object;
    while (o && o.userData.sq === undefined) o = o.parent;
    if (!o) continue;
    const s = o.userData.sq;
    if (state.focus >= 0 && SZ[s] !== state.focus) continue;
    return s;
  }
  return -1;
}
function pick(e) { const s = castAt(e); if (s >= 0) onSquare(s); }
let hoverSq = -1;
function hover(e) {
  if (e.pointerType !== 'mouse') return;
  const s = castAt(e);
  if (s === hoverSq) return;
  hoverSq = s;
  canvas.style.cursor = s >= 0 ? 'pointer' : 'grab';
  $('#hover').textContent = s >= 0 ? describeSq(s) : '';
}
function describeSq(s) {
  const p = state.pos.board[s];
  const lvl = ['Low', 'Mid', 'High'][SZ[s]];
  return sqName(s) + ' · ' + lvl + (p ? ' · ' + (p & 8 ? 'Black ' : 'White ') + PIECE_NAMES[p & 7] : '');
}

function loop() {
  updateCamera();
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

// ================================================================= PANEL
function buildFlatBoards() {
  const wrap = $('#flat'); wrap.innerHTML = '';
  for (let z = 2; z >= 0; z--) {
    const lv = document.createElement('div'); lv.className = 'flat-level lv' + z;
    lv.innerHTML = `<button class="flat-label" data-z="${z}" title="Focus this level in 3D">${['Low', 'Mid', 'High'][z]}</button>`;
    const grid = document.createElement('div'); grid.className = 'flat-grid';
    for (let r = 0; r < 6; r++) for (let x = 0; x < 6; x++) {
      const cell = document.createElement('button');
      cell.className = 'cell'; cell.dataset.r = r; cell.dataset.x = x; cell.dataset.z = z;
      cell.onclick = () => onSquare(Number(cell.dataset.sq));
      grid.appendChild(cell);
    }
    lv.appendChild(grid); wrap.appendChild(lv);
  }
  wrap.querySelectorAll('.flat-label').forEach((b) => b.onclick = () => setFocus(state.focus === +b.dataset.z ? -1 : +b.dataset.z));
}
function renderFlat() {
  const flip = state.mode === 'ai' && state.humanSide === 1;
  const tset = new Map(state.targets.map((m) => [mTo(m), m]));
  const last = state.lastMove, chk = state.pos.inCheck() ? state.pos.king[state.pos.side] : -1;
  document.querySelectorAll('#flat .cell').forEach((c) => {
    const r = +c.dataset.r, x0 = +c.dataset.x, z = +c.dataset.z;
    const y = flip ? r : 5 - r, x = flip ? 5 - x0 : x0;
    const s = sq(x, y, z); c.dataset.sq = s;
    const p = state.pos.board[s];
    c.textContent = p ? GLYPH[p & 7] : '';
    c.className = 'cell ' + ((x + y + z) % 2 ? 'l' : 'd') + (p ? (p & 8 ? ' blk' : ' wht') : '');
    if (last && (s === mFrom(last) || s === mTo(last))) c.classList.add('last');
    if (s === state.selected) c.classList.add('sel');
    if (tset.has(s)) c.classList.add(p ? 'cap' : 'tgt');
    if (s === chk) c.classList.add('chk');
    if (state.hint && (s === mFrom(state.hint) || s === mTo(state.hint))) c.classList.add('hint');
    c.setAttribute('aria-label', describeSq(s));
  });
  document.querySelectorAll('#flat .flat-level').forEach((lv) => lv.classList.toggle('dim', state.focus >= 0 && !lv.classList.contains('lv' + state.focus)));
}

function renderMoves() {
  const ol = $('#moves'); ol.innerHTML = '';
  for (let i = 0; i < state.names.length; i += 2) {
    const li = document.createElement('li');
    li.innerHTML = `<span class="n">${i / 2 + 1}.</span><span>${state.names[i]}</span><span>${state.names[i + 1] || ''}</span>`;
    ol.appendChild(li);
  }
  ol.scrollTop = ol.scrollHeight;
}

function renderPanel() {
  const lvl = GENERATIONS[state.levelIdx];
  $('#opp-name').textContent = lvl.title;
  $('#opp-elo').textContent = lvl.elo.toLocaleString('en-US');
  $('#opp-desc').textContent = lvl.blurb;
  document.querySelectorAll('.lvl').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.i === state.levelIdx)));
  $('#mode-ai').setAttribute('aria-pressed', String(state.mode === 'ai'));
  $('#mode-human').setAttribute('aria-pressed', String(state.mode === 'human'));
  $('#mode-watch').setAttribute('aria-pressed', String(state.mode === 'watch'));
  $('#opp-box').classList.toggle('off', state.mode === 'human');
  const ev = Math.max(-1, Math.min(1, state.evalWhite / 800));
  $('#evalfill').style.height = (50 + ev * 50) + '%';
  $('#evaltxt').textContent = Math.abs(state.evalWhite) >= 9999 ? 'mate' : (state.evalWhite / 100 >= 0 ? '+' : '') + (state.evalWhite / 100).toFixed(1);
  $('#thinking').hidden = !state.thinking;
  $('#hint').disabled = !humanToMove() || state.thinking;
  $('#undo').disabled = !state.moves.length;
  document.querySelectorAll('.focus-btn').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.f === state.focus)));
}

function renderAll() { render3D(); renderFlat(); renderMoves(); renderPanel(); }

function setStatus(t) { $('#status').textContent = t; }
function showThinking(depth, nodes, sc) {
  const lvl = GENERATIONS[state.levelIdx];
  setStatus(`${lvl.short} is thinking · depth ${depth} · ${(nodes / 1000).toFixed(0)}k positions`);
}
function showResult() {
  const o = state.over;
  let head;
  if (o.result === '1/2-1/2') head = 'Draw';
  else {
    const winner = o.result === '1-0' ? 0 : 1;
    head = state.mode === 'ai' ? (winner === state.humanSide ? 'You won' : GENERATIONS[state.levelIdx].short + ' wins') : (winner ? 'Black wins' : 'White wins');
  }
  $('#result-head').textContent = head;
  $('#result-sub').textContent = `${o.reason} after ${Math.ceil(state.moves.length / 2)} moves`;
  $('#result').hidden = false;
  setStatus(head + ' by ' + o.reason + '.');
}
function setFocus(f) { state.focus = f; applyFocus(); renderFlat(); renderPanel(); }

function buildLevelPicker() {
  const box = $('#levels'); box.innerHTML = '';
  GENERATIONS.forEach((g, i) => {
    if (g.curve && !g.lineage) return;
    const b = document.createElement('button');
    b.className = 'lvl'; b.dataset.i = i; b.title = `${g.title} · Elo ${g.elo}`;
    b.innerHTML = `<span class="lvl-g">${g.tag}</span><span class="lvl-e">${g.elo}</span>`;
    b.onclick = () => { state.levelIdx = i; save(); renderPanel(); };
    box.appendChild(b);
  });
}

function drawCurve() {
  const all = GENERATIONS.filter((g) => g.curve), pts = all.filter((g) => g.lineage);
  const W = 520, H = 230, L = 46, R = 14, T = 14, B = 34;
  const top = GENERATIONS.find((g) => g.tag === 'MAX');
  const maxX = (Math.max(...all.map((p) => p.minutes)) || 1) + (top ? 4 : 0);
  const maxY = Math.max(500, Math.ceil(Math.max(...GENERATIONS.map((p) => p.elo)) / 500) * 500);
  const X = (v) => L + (v / maxX) * (W - L - R), Y = (v) => T + (1 - v / maxY) * (H - T - B);
  let g = '';
  for (let v = 0; v <= maxY; v += 500) g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" class="grid"/><text x="${L - 8}" y="${Y(v) + 4}" class="ax" text-anchor="end">${v}</text>`;
  const step = maxX > 60 ? 15 : 10;
  for (let v = 0; v <= maxX; v += step) g += `<text x="${X(v)}" y="${H - 12}" class="ax" text-anchor="middle">${v}</text>`;
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.minutes).toFixed(1)},${Y(p.elo).toFixed(1)}`).join('');
  const area = path + `L${X(pts[pts.length - 1].minutes)},${Y(0)}L${X(0)},${Y(0)}Z`;
  const faded = all.filter((g) => !g.lineage).map((p) => `<circle cx="${X(p.minutes)}" cy="${Y(p.elo)}" r="3" class="dot faded"><title>${p.short}: ${p.elo} Elo (did not beat its parent)</title></circle>`).join('');
  const topMark = top ? `<line x1="${X(pts[pts.length - 1].minutes)}" y1="${Y(pts[pts.length - 1].elo)}" x2="${X(maxX)}" y2="${Y(top.elo)}" class="line dashed"/><circle cx="${X(maxX)}" cy="${Y(top.elo)}" r="5" class="dot top"><title>Full strength: ${top.elo} Elo</title></circle>` : '';
  const dots = faded + topMark + pts.map((p) => `<circle cx="${X(p.minutes)}" cy="${Y(p.elo)}" r="3.5" class="dot"><title>${p.title}: ${p.elo} Elo at ${p.minutes} min</title></circle>`).join('');
  const last = top ? { minutes: maxX, elo: top.elo } : pts[pts.length - 1];
  $('#curve').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Elo rating by minutes of self-play training">${g}
    <path d="${area}" class="area"/><path d="${path}" class="line"/>${dots}
    <text x="${X(last.minutes) - 6}" y="${Y(last.elo) - 10}" class="lbl" text-anchor="end">${last.elo} Elo</text>
    <text x="${(L + W - R) / 2}" y="${H - 1}" class="ax" text-anchor="middle">minutes of self-play training</text></svg>`;
}

// ---- wire up
$('#new-w').onclick = () => { state.mode = 'ai'; newGame(0); };
$('#new-b').onclick = () => { state.mode = 'ai'; newGame(1); };
$('#mode-ai').onclick = () => { state.mode = 'ai'; newGame(state.humanSide); };
$('#mode-human').onclick = () => { state.mode = 'human'; newGame(0); };
$('#mode-watch').onclick = () => { state.mode = 'watch'; newGame(0); };
$('#undo').onclick = undo;
$('#hint').onclick = () => { if (humanToMove() && !state.thinking) { setStatus('Looking for a good move…'); requestAI('hint'); } };
$('#again').onclick = () => newGame(state.humanSide);
$('#result-close').onclick = () => { $('#result').hidden = true; };
document.querySelectorAll('.focus-btn').forEach((b) => b.onclick = () => setFocus(+b.dataset.f));
document.querySelectorAll('[data-open]').forEach((b) => b.onclick = () => { $('#' + b.dataset.open).hidden = false; });
document.querySelectorAll('[data-close]').forEach((b) => b.onclick = () => { b.closest('.sheet').hidden = true; });
$('#reset-cam').onclick = () => { orientCamera(); orbit.pol = 1.12; resize(); };
addEventListener('keydown', (e) => {
  if (e.target.closest('input,textarea')) return;
  if (e.key === 'Escape') { document.querySelectorAll('.sheet').forEach((s) => s.hidden = true); state.selected = -1; state.targets = []; renderAll(); }
  if (['0', '1', '2', '3'].includes(e.key)) setFocus(e.key === '0' ? -1 : +e.key - 1);
});

function start(snap) {
  buildLevelPicker(); buildFlatBoards(); drawCurve();
  load(snap && snap.moves ? snap : null);
  if (location.hash === '#watch') { state.mode = 'watch'; replay([]); }
  if (location.hash === '#film') { replay([]); resize(); renderAll(); return; }
  orientCamera(); resize(); renderAll(); loop();
  if (state.over) showResult(); else afterMove();
}
// ---- film mode (used to render the promo video frame by frame: index.html#film)
if (location.hash === '#film') {
  document.body.classList.add('film');
  window.__film = {
    moves: [], caption: '',
    setup(moves, caption, sub, per) {
      this.moves = moves; this.per = per || 1150;
      $('#film-cap').textContent = caption || '';
      $('#film-sub').textContent = sub || '';
      state.focus = -1; replay([]); render3D(); resize();
    },
    frame(t) {
      const START = 1200, PER = this.per, ANIM = Math.min(420, PER * 0.5);
      const k = Math.max(0, Math.min(this.moves.length, Math.floor((t - START) / PER) + 1));
      const into = t - START - (k - 1) * PER;
      const cur = k > 0 && into < ANIM ? k - 1 : k;  // moves fully shown
      if (state.moves.length !== cur) { replay(this.moves.slice(0, cur)); render3D(); renderFilmMoves(); }
      if (k > 0 && into < ANIM && k - 1 < this.moves.length) {
        const m = this.moves[k - 1], g = pieceMeshes.get(mFrom(m)), v = pieceMeshes.get(mTo(m));
        const e0 = Math.max(0, into) / ANIM, e = e0 < 0.5 ? 2 * e0 * e0 : 1 - Math.pow(-2 * e0 + 2, 2) / 2;
        const a = world(mFrom(m)), b = world(mTo(m));
        if (g) { g.position.lerpVectors(a, b, e); g.position.y += Math.sin(Math.PI * e) * (0.5 + Math.abs(a.y - b.y) * 0.25); }
        if (v) v.scale.setScalar(1 - e * 0.9);
      }
      orbit.az = -0.55 + t * 0.000045; orbit.pol = 1.05 - 0.08 * Math.sin(t / 9000);
      orbit.dist = 19; target.set(0, GAP * 1.12, 0);
      updateCamera(); renderer.render(scene, camera);
      return state.over ? state.over.result : null;
    },
  };
  function renderFilmMoves() {
    const n = state.names.length;
    $('#film-move').textContent = n ? `${Math.ceil(n / 2)}${n % 2 ? '.' : '...'} ${state.names[n - 1]}${state.over && state.over.reason === 'checkmate' ? '  checkmate' : ''}` : '';
  }
}
window.claude?.hot?.snapshot?.(() => ({ moves: state.moves, mode: state.mode, humanSide: state.humanSide, levelIdx: state.levelIdx }));
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
