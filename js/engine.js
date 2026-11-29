// STRATA — three-level chess. Rules + AI engine.
// Pure ES module: runs in the browser (Web Worker) and in Node (training).
// MIT License.

// ---------------------------------------------------------------------------
// Board geometry: 6 files (a-f) x 6 ranks (1-6) x 3 levels (L, M, H).
// Stored in a padded 10 x 10 x 7 mailbox so knight leaps never fall off.
// ---------------------------------------------------------------------------
export const FILES = 6, RANKS = 6, LEVELS = 3;
export const NSQ = 700;
export const EMPTY = 0, PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
export const BLACK = 8, OFF = 16;
export const LEVEL_NAMES = ['L', 'M', 'H'];
export const PIECE_LETTERS = ['', 'P', 'N', 'B', 'R', 'Q', 'K'];

export const sq = (x, y, z) => (x + 2) + (y + 2) * 10 + (z + 2) * 100;
export const SX = new Int8Array(NSQ).fill(-1);
export const SY = new Int8Array(NSQ).fill(-1);
export const SZ = new Int8Array(NSQ).fill(-1);
const sqList = [];
for (let z = 0; z < LEVELS; z++)
  for (let y = 0; y < RANKS; y++)
    for (let x = 0; x < FILES; x++) {
      const s = sq(x, y, z);
      SX[s] = x; SY[s] = y; SZ[s] = z;
      sqList.push(s);
    }
export const SQUARES = Int16Array.from(sqList);
const CEN = new Int8Array(NSQ);
for (const s of SQUARES) CEN[s] = Math.min(SX[s], 5 - SX[s]) + Math.min(SY[s], 5 - SY[s]);

export const sqName = (s) => 'abcdef'[SX[s]] + (SY[s] + 1) + LEVEL_NAMES[SZ[s]];
export function parseSq(name) {
  const x = 'abcdef'.indexOf(name[0]), y = +name[1] - 1, z = LEVEL_NAMES.indexOf(name[2]);
  return sq(x, y, z);
}

const o = (dx, dy, dz) => dx + dy * 10 + dz * 100;
export const ROOK_DIRS = [], BISHOP_DIRS = [], TRI_DIRS = [], ALL_DIRS = [], KNIGHT_JUMPS = [];
for (let dz = -1; dz <= 1; dz++)
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const n = (dx !== 0) + (dy !== 0) + (dz !== 0);
      if (!n) continue;
      ALL_DIRS.push(o(dx, dy, dz));
      (n === 1 ? ROOK_DIRS : n === 2 ? BISHOP_DIRS : TRI_DIRS).push(o(dx, dy, dz));
    }
for (let dz = -2; dz <= 2; dz++)
  for (let dy = -2; dy <= 2; dy++)
    for (let dx = -2; dx <= 2; dx++) {
      const a = [Math.abs(dx), Math.abs(dy), Math.abs(dz)].sort().join('');
      if (a === '012') KNIGHT_JUMPS.push(o(dx, dy, dz));
    }
const SLIDE_DIRS = [];
SLIDE_DIRS[BISHOP] = BISHOP_DIRS; SLIDE_DIRS[ROOK] = ROOK_DIRS; SLIDE_DIRS[QUEEN] = ALL_DIRS;

// Move encoding: from | to << 10 | promo << 20
export const mFrom = (m) => m & 1023;
export const mTo = (m) => (m >> 10) & 1023;
export const mPromo = (m) => (m >> 20) & 7;
const mk = (f, t, p) => f | (t << 10) | (p << 20);

// ---------------------------------------------------------------------------
// Zobrist hashing (deterministic PRNG so hashes match across workers)
// ---------------------------------------------------------------------------
let seed = 0x9e3779b9 | 0;
function rnd32() { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed | 0; }
const ZLO = new Int32Array(16 * NSQ), ZHI = new Int32Array(16 * NSQ);
for (let i = 0; i < ZLO.length; i++) { ZLO[i] = rnd32(); ZHI[i] = rnd32(); }
const ZSIDE_LO = rnd32(), ZSIDE_HI = rnd32();

// ---------------------------------------------------------------------------
// Starting position. White on ranks 1-2, Black mirrored on ranks 5-6.
//   High:  . B . . B .   /  . . P P . .
//   Mid:   R N Q K N R   /  P P P P P P
//   Low:   . B . . B .   /  . . P P . .
// ---------------------------------------------------------------------------
const START = {
  0: { back: [0, BISHOP, 0, 0, BISHOP, 0], pawns: [0, 0, 1, 1, 0, 0] },
  1: { back: [ROOK, KNIGHT, QUEEN, KING, KNIGHT, ROOK], pawns: [1, 1, 1, 1, 1, 1] },
  2: { back: [0, BISHOP, 0, 0, BISHOP, 0], pawns: [0, 0, 1, 1, 0, 0] },
};

const MAXPLY = 2048;

export class Position {
  constructor() {
    this.board = new Int8Array(NSQ).fill(OFF);
    for (const s of SQUARES) this.board[s] = EMPTY;
    this.side = 0;
    this.king = [0, 0];
    this.cnt = new Int8Array(16);
    this.hlo = 0; this.hhi = 0;
    this.half = 0;
    this.ply = 0;
    this.histLo = new Int32Array(MAXPLY);
    this.histHi = new Int32Array(MAXPLY);
    this.capStack = new Int8Array(MAXPLY);
    this.halfStack = new Int16Array(MAXPLY);
    this.moveStack = new Int32Array(MAXPLY);
  }

  static initial() {
    const p = new Position();
    for (let z = 0; z < 3; z++)
      for (let x = 0; x < 6; x++) {
        const b = START[z].back[x];
        if (b) { p.put(sq(x, 0, z), b); p.put(sq(x, 5, z), b | BLACK); }
        if (START[z].pawns[x]) { p.put(sq(x, 1, z), PAWN); p.put(sq(x, 4, z), PAWN | BLACK); }
      }
    return p;
  }

  put(s, pc) {
    this.board[s] = pc;
    this.cnt[pc]++;
    this.hlo ^= ZLO[pc * NSQ + s]; this.hhi ^= ZHI[pc * NSQ + s];
    if ((pc & 7) === KING) this.king[(pc >> 3) & 1] = s;
  }

  clone() {
    const p = new Position();
    p.board.set(this.board); p.side = this.side; p.king = this.king.slice();
    p.cnt.set(this.cnt); p.hlo = this.hlo; p.hhi = this.hhi; p.half = this.half; p.ply = this.ply;
    p.histLo.set(this.histLo); p.histHi.set(this.histHi); p.capStack.set(this.capStack);
    p.halfStack.set(this.halfStack); p.moveStack.set(this.moveStack);
    return p;
  }

  make(m) {
    const b = this.board, from = m & 1023, to = (m >> 10) & 1023, promo = (m >> 20) & 7;
    const pc = b[from], cap = b[to], ply = this.ply;
    this.histLo[ply] = this.hlo; this.histHi[ply] = this.hhi;
    this.capStack[ply] = cap; this.halfStack[ply] = this.half; this.moveStack[ply] = m;
    let lo = this.hlo ^ ZLO[pc * NSQ + from] ^ ZSIDE_LO, hi = this.hhi ^ ZHI[pc * NSQ + from] ^ ZSIDE_HI;
    if (cap) { lo ^= ZLO[cap * NSQ + to]; hi ^= ZHI[cap * NSQ + to]; this.cnt[cap]--; }
    let np = pc;
    if (promo) { np = promo | (pc & BLACK); this.cnt[pc]--; this.cnt[np]++; }
    lo ^= ZLO[np * NSQ + to]; hi ^= ZHI[np * NSQ + to];
    b[to] = np; b[from] = EMPTY;
    if ((pc & 7) === KING) this.king[this.side] = to;
    this.half = (cap || (pc & 7) === PAWN) ? 0 : this.half + 1;
    this.hlo = lo; this.hhi = hi;
    this.side ^= 1; this.ply = ply + 1;
  }

  unmake() {
    const ply = --this.ply;
    const m = this.moveStack[ply], b = this.board;
    const from = m & 1023, to = (m >> 10) & 1023, promo = (m >> 20) & 7;
    this.side ^= 1;
    let pc = b[to];
    if (promo) { this.cnt[pc]--; pc = PAWN | (pc & BLACK); this.cnt[pc]++; }
    const cap = this.capStack[ply];
    b[from] = pc; b[to] = cap;
    if (cap) this.cnt[cap]++;
    if ((pc & 7) === KING) this.king[this.side] = from;
    this.half = this.halfStack[ply];
    this.hlo = this.histLo[ply]; this.hhi = this.histHi[ply];
  }

  makeNull() {
    const ply = this.ply;
    this.histLo[ply] = this.hlo; this.histHi[ply] = this.hhi;
    this.halfStack[ply] = this.half; this.moveStack[ply] = 0; this.capStack[ply] = 0;
    this.hlo ^= ZSIDE_LO; this.hhi ^= ZSIDE_HI; this.side ^= 1; this.ply++; this.half = 0;
  }
  unmakeNull() {
    const ply = --this.ply;
    this.side ^= 1; this.half = this.halfStack[ply];
    this.hlo = this.histLo[ply]; this.hhi = this.histHi[ply];
  }

  // Is square s attacked by side `by`?
  attacked(s, by) {
    const b = this.board, bb = by << 3;
    if (by === 0) {
      if (b[s - 11] === PAWN || b[s - 9] === PAWN || b[s - 110] === PAWN || b[s + 90] === PAWN) return true;
    } else {
      const bp = PAWN | BLACK;
      if (b[s + 11] === bp || b[s + 9] === bp || b[s + 110] === bp || b[s - 90] === bp) return true;
    }
    const kn = KNIGHT | bb, kg = KING | bb, rk = ROOK | bb, bs = BISHOP | bb, qn = QUEEN | bb;
    for (let i = 0; i < 24; i++) if (b[s + KNIGHT_JUMPS[i]] === kn) return true;
    for (let i = 0; i < 26; i++) if (b[s + ALL_DIRS[i]] === kg) return true;
    for (let i = 0; i < 6; i++) {
      const d = ROOK_DIRS[i]; let t = s + d;
      while (b[t] === EMPTY) t += d;
      if (b[t] === rk || b[t] === qn) return true;
    }
    for (let i = 0; i < 12; i++) {
      const d = BISHOP_DIRS[i]; let t = s + d;
      while (b[t] === EMPTY) t += d;
      if (b[t] === bs || b[t] === qn) return true;
    }
    for (let i = 0; i < 8; i++) {
      const d = TRI_DIRS[i]; let t = s + d;
      while (b[t] === EMPTY) t += d;
      if (b[t] === qn) return true;
    }
    return false;
  }

  inCheck() { return this.attacked(this.king[this.side], this.side ^ 1); }
  // After make(): did the mover leave their own king in check?
  illegal() { return this.attacked(this.king[this.side ^ 1], this.side); }

  // Pseudo-legal move generation into buf starting at n. Returns new length.
  gen(buf, n, capsOnly) {
    const b = this.board, side = this.side;
    for (let i = 0; i < 108; i++) {
      const s = SQUARES[i], p = b[s];
      if (p === EMPTY || ((p >> 3) & 1) !== side) continue;
      const t = p & 7;
      if (t === PAWN) {
        const fwd = side ? -10 : 10, last = side ? 0 : 5;
        let to = s + fwd;
        if (b[to] === EMPTY && (!capsOnly || SY[to] === last)) n = this.addPawn(buf, n, s, to, last, capsOnly);
        for (let k = 0; k < 4; k++) {
          to = s + fwd + (k === 0 ? 1 : k === 1 ? -1 : k === 2 ? 100 : -100);
          const q = b[to];
          if (q !== EMPTY && q !== OFF && ((q >> 3) & 1) !== side) n = this.addPawn(buf, n, s, to, last, capsOnly);
        }
      } else if (t === KNIGHT || t === KING) {
        const J = t === KNIGHT ? KNIGHT_JUMPS : ALL_DIRS;
        for (let k = 0; k < J.length; k++) {
          const to = s + J[k], q = b[to];
          if (q === OFF) continue;
          if (q === EMPTY) { if (!capsOnly) buf[n++] = mk(s, to, 0); }
          else if (((q >> 3) & 1) !== side) buf[n++] = mk(s, to, 0);
        }
      } else {
        const D = SLIDE_DIRS[t];
        for (let k = 0; k < D.length; k++) {
          const d = D[k]; let to = s + d;
          while (b[to] === EMPTY) { if (!capsOnly) buf[n++] = mk(s, to, 0); to += d; }
          const q = b[to];
          if (q !== OFF && ((q >> 3) & 1) !== side) buf[n++] = mk(s, to, 0);
        }
      }
    }
    return n;
  }

  addPawn(buf, n, s, to, last, capsOnly) {
    if (SY[to] === last) {
      buf[n++] = mk(s, to, QUEEN);
      if (!capsOnly) { buf[n++] = mk(s, to, KNIGHT); buf[n++] = mk(s, to, ROOK); buf[n++] = mk(s, to, BISHOP); }
    } else buf[n++] = mk(s, to, 0);
    return n;
  }

  legalMoves() {
    const buf = new Int32Array(512), n = this.gen(buf, 0, false), out = [];
    for (let i = 0; i < n; i++) {
      this.make(buf[i]);
      if (!this.illegal()) out.push(buf[i]);
      this.unmake();
    }
    return out;
  }

  repetitions() {
    let c = 0;
    for (let p = this.ply - 2; p >= 0 && p >= this.ply - this.half; p -= 2)
      if (this.histLo[p] === this.hlo && this.histHi[p] === this.hhi) c++;
    return c;
  }

  insufficient() {
    const c = this.cnt;
    if (c[PAWN] || c[PAWN | BLACK] || c[ROOK] || c[ROOK | BLACK] || c[QUEEN] || c[QUEEN | BLACK]) return false;
    return c[KNIGHT] + c[BISHOP] + c[KNIGHT | BLACK] + c[BISHOP | BLACK] <= 1;
  }

  // Game status: null if ongoing, else { result: '1-0'|'0-1'|'1/2-1/2', reason }
  status() {
    const moves = this.legalMoves();
    if (moves.length === 0) {
      if (this.inCheck()) return { result: this.side ? '1-0' : '0-1', reason: 'checkmate' };
      return { result: '1/2-1/2', reason: 'stalemate' };
    }
    if (this.repetitions() >= 2) return { result: '1/2-1/2', reason: 'threefold repetition' };
    if (this.half >= 100) return { result: '1/2-1/2', reason: '50-move rule' };
    if (this.insufficient()) return { result: '1/2-1/2', reason: 'insufficient material' };
    return null;
  }

  moveName(m) {
    const f = mFrom(m), t = mTo(m), p = this.board[f] & 7, cap = this.board[t] !== EMPTY;
    let s = (p === PAWN ? '' : PIECE_LETTERS[p]) + sqName(f) + (cap ? 'x' : '-') + sqName(t);
    if (mPromo(m)) s += '=' + PIECE_LETTERS[mPromo(m)];
    return s;
  }
}

// ---------------------------------------------------------------------------
// Evaluation: a linear function of 32 hand-picked *features*.
// The weights are NOT hand-set: they start at zero and are learned by self-play
// (see train/). The engine knows the rules and nothing else at generation 0.
// ---------------------------------------------------------------------------
export const FEATURES = [
  'mat_pawn', 'mat_knight', 'mat_bishop', 'mat_rook', 'mat_queen',
  'center_pawn', 'center_knight', 'center_bishop', 'center_rook', 'center_queen', 'center_king_mg', 'center_king_eg',
  'midlevel_knight', 'midlevel_bishop', 'midlevel_rook', 'midlevel_queen', 'midlevel_king',
  'pawn_rank3', 'pawn_rank4', 'pawn_rank5',
  'passed_pawn', 'passed_pawn_adv_eg',
  'mob_knight', 'mob_bishop', 'mob_rook', 'mob_queen',
  'king_shelter_mg', 'king_attack_mg',
  'bishop_both_colors', 'doubled_pawn', 'protected_pawn', 'tempo',
  // added for training phase 2 (earlier generations have weight 0 here)
  'king_exposure_mg', 'hanging_theirs_stm', 'hanging_ours_stm', 'pawn_threat',
];
export const NF = FEATURES.length;

const wpX = new Int8Array(16), wpY = new Int8Array(16), wpZ = new Int8Array(16);
const bpX = new Int8Array(16), bpY = new Int8Array(16), bpZ = new Int8Array(16);
const ATK = [new Int8Array(NSQ), new Int8Array(NSQ)], PATK = [new Int8Array(NSQ), new Int8Array(NSQ)];
export const padWeights = (w) => { const o = new Float64Array(NF); for (let i = 0; i < NF && i < w.length; i++) o[i] = w[i]; return o; };

// Fill f (Float64Array(NF)) with White-minus-Black feature values.
export function features(pos, f) {
  f.fill(0);
  const b = pos.board, c = pos.cnt;
  const phase = c[KNIGHT] + c[KNIGHT | 8] + c[BISHOP] + c[BISHOP | 8] + 2 * (c[ROOK] + c[ROOK | 8]) + 4 * (c[QUEEN] + c[QUEEN | 8]);
  const mg = Math.min(phase, 28) / 28, eg = 1 - mg;
  const kx = [SX[pos.king[0]], SX[pos.king[1]]], ky = [SY[pos.king[0]], SY[pos.king[1]]], kz = [SZ[pos.king[0]], SZ[pos.king[1]]];
  const att = [0, 0];
  const A0 = ATK[0], A1 = ATK[1], P0 = PATK[0], P1 = PATK[1];
  A0.fill(0); A1.fill(0); P0.fill(0); P1.fill(0);
  let nwp = 0, nbp = 0, bpar = [0, 0, 0, 0];
  for (let i = 0; i < 108; i++) {
    const s = SQUARES[i], p = b[s];
    if (p === EMPTY) continue;
    const col = (p >> 3) & 1, sg = col ? -1 : 1, t = p & 7, cen = CEN[s], z = SZ[s];
    if (t === PAWN) {
      f[0] += sg; f[5] += sg * cen;
      const rel = col ? 5 - SY[s] : SY[s];
      if (rel >= 2) f[17 + rel - 2] += sg;
      if (col === 0) {
        A0[s + 11]++; A0[s + 9]++; A0[s + 110]++; A0[s - 90]++;
        P0[s + 11]++; P0[s + 9]++; P0[s + 110]++; P0[s - 90]++;
        wpX[nwp] = SX[s]; wpY[nwp] = SY[s]; wpZ[nwp++] = z;
        if (b[s - 11] === PAWN || b[s - 9] === PAWN || b[s - 110] === PAWN || b[s + 90] === PAWN) f[30] += 1;
      } else {
        A1[s - 11]++; A1[s - 9]++; A1[s - 110]++; A1[s + 90]++;
        P1[s - 11]++; P1[s - 9]++; P1[s - 110]++; P1[s + 90]++;
        bpX[nbp] = SX[s]; bpY[nbp] = SY[s]; bpZ[nbp++] = z;
        const bp = PAWN | 8;
        if (b[s + 11] === bp || b[s + 9] === bp || b[s + 110] === bp || b[s - 90] === bp) f[30] -= 1;
      }
      continue;
    }
    if (t === KING) {
      f[10] += sg * cen * mg; f[11] += sg * cen * eg;
      if (z === 1) f[16] += sg;
      let sh = 0, ex = 0;
      const AK = ATK[col];
      for (let k = 0; k < 26; k++) {
        const d = ALL_DIRS[k], q = b[s + d];
        if (q !== OFF) AK[s + d]++;
        if (q !== EMPTY && q !== OFF && ((q >> 3) & 1) === col) sh++;
        let t2 = s + d;
        while (b[t2] === EMPTY) { ex++; t2 += d; }
      }
      f[26] += sg * sh * mg;
      f[32] += sg * ex * mg;
      continue;
    }
    f[t - 1] += sg; f[t + 4] += sg * cen;
    if (z === 1) f[t + 10] += sg;
    const ex = kx[col ^ 1], ey = ky[col ^ 1], ez = kz[col ^ 1];
    let mob = 0, a = 0;
    const AC = ATK[col];
    if (t === KNIGHT) {
      for (let k = 0; k < 24; k++) {
        const to = s + KNIGHT_JUMPS[k], q = b[to];
        if (q === OFF) continue;
        AC[to]++;
        if (q !== EMPTY && ((q >> 3) & 1) === col) continue;
        mob++;
        if (Math.abs(SX[to] - ex) <= 1 && Math.abs(SY[to] - ey) <= 1 && Math.abs(SZ[to] - ez) <= 1) a++;
      }
    } else {
      if (t === BISHOP) bpar[col * 2 + ((SX[s] + SY[s] + z) & 1)] = 1;
      const D = SLIDE_DIRS[t];
      for (let k = 0; k < D.length; k++) {
        const d = D[k]; let to = s + d;
        for (;;) {
          const q = b[to];
          if (q === OFF) break;
          AC[to]++;
          if (q !== EMPTY && ((q >> 3) & 1) === col) break;
          mob++;
          if (Math.abs(SX[to] - ex) <= 1 && Math.abs(SY[to] - ey) <= 1 && Math.abs(SZ[to] - ez) <= 1) a++;
          if (q !== EMPTY) break;
          to += d;
        }
      }
    }
    f[t + 20] += sg * mob;
    att[col] += a;
  }
  f[27] = (att[0] - att[1]) * mg;
  f[28] = (bpar[0] & bpar[1]) - (bpar[2] & bpar[3]);
  // pawn structure
  for (let i = 0; i < nwp; i++) {
    let passed = true;
    for (let j = 0; j < nbp; j++)
      if (bpY[j] > wpY[i] && Math.abs(bpX[j] - wpX[i]) <= 1 && Math.abs(bpZ[j] - wpZ[i]) <= 1) { passed = false; break; }
    if (passed) { f[20] += 1; f[21] += wpY[i] * eg; }
    for (let j = i + 1; j < nwp; j++) if (wpX[j] === wpX[i] && wpZ[j] === wpZ[i]) f[29] += 1;
  }
  for (let i = 0; i < nbp; i++) {
    let passed = true;
    for (let j = 0; j < nwp; j++)
      if (wpY[j] < bpY[i] && Math.abs(wpX[j] - bpX[i]) <= 1 && Math.abs(wpZ[j] - bpZ[i]) <= 1) { passed = false; break; }
    if (passed) { f[20] -= 1; f[21] -= (5 - bpY[i]) * eg; }
    for (let j = i + 1; j < nbp; j++) if (bpX[j] === bpX[i] && bpZ[j] === bpZ[i]) f[29] -= 1;
  }
  f[31] = pos.side === 0 ? 1 : -1;
  // hanging pieces (attacked, undefended) and pieces attacked by pawns
  const hang = [0, 0];
  let pt = 0;
  for (let i = 0; i < 108; i++) {
    const s = SQUARES[i], p = b[s];
    if (p === EMPTY || (p & 7) === KING) continue;
    const col = (p >> 3) & 1;
    if (ATK[col ^ 1][s] && !ATK[col][s]) hang[col]++;
    if ((p & 7) !== PAWN && PATK[col ^ 1][s]) pt += col ? 1 : -1;
  }
  const stm = pos.side, ssg = stm === 0 ? 1 : -1;
  f[33] = ssg * hang[stm ^ 1];
  f[34] = ssg * hang[stm];
  f[35] = pt;
  return f;
}

const fbuf = new Float64Array(NF);
export function evaluate(pos, w) {
  features(pos, fbuf);
  let s = 0;
  for (let i = 0; i < NF; i++) s += w[i] * fbuf[i];
  s = Math.round(s);
  if (s > 20000) s = 20000; else if (s < -20000) s = -20000;
  return pos.side === 0 ? s : -s;
}

// ---------------------------------------------------------------------------
// Search: iterative deepening PVS alpha-beta with transposition table,
// null-move pruning, late-move reductions, killers, history, quiescence.
// ---------------------------------------------------------------------------
export const MATE = 30000;
const INF = 32000;
const MAXDEPTH = 64;
const TT_EXACT = 1, TT_LOWER = 2, TT_UPPER = 3;

export class Engine {
  constructor(weights, ttBits = 20) {
    this.w = padWeights(weights);
    this.ttSize = 1 << ttBits; this.ttMask = this.ttSize - 1;
    this.ttKey = new Int32Array(this.ttSize);
    this.ttMove = new Int32Array(this.ttSize);
    this.ttScore = new Int16Array(this.ttSize);
    this.ttDepth = new Int8Array(this.ttSize);
    this.ttFlag = new Int8Array(this.ttSize);
    this.moveBuf = new Int32Array(MAXDEPTH * 2 * 512);
    this.scoreBuf = new Int32Array(MAXDEPTH * 2 * 512);
    this.killers = new Int32Array(MAXDEPTH * 2 * 2);
    this.history = new Int32Array(16 * NSQ);
    const pv = [8, 1, 3, 3, 5, 9, 0]; // only used for capture ORDERING (MVV-LVA), not evaluation
    this.ordVal = new Int32Array(16);
    for (let i = 0; i < 16; i++) this.ordVal[i] = pv[i & 7] || 0;
    this.ordVal[PAWN] = this.ordVal[PAWN | 8] = 1;
  }

  setWeights(w) { this.w = padWeights(w); this.clearTT(); }
  clearTT() { this.ttFlag.fill(0); this.history.fill(0); }

  // opts: { maxDepth, maxNodes, timeMs, noise, rng, onInfo }
  search(pos, opts = {}) {
    this.pos = pos;
    this.nodes = 0; this.stop = false;
    this.maxNodes = opts.maxNodes || Infinity;
    this.deadline = opts.timeMs ? Date.now() + opts.timeMs : Infinity;
    this.killers.fill(0);
    for (let i = 0; i < this.history.length; i++) this.history[i] >>= 2;
    const maxDepth = opts.maxDepth || MAXDEPTH - 4;
    const rng = opts.rng || Math.random;

    // Root moves (legal), with optional per-move noise for variety.
    const root = pos.legalMoves();
    if (root.length === 0) return { move: 0, score: pos.inCheck() ? -MATE : 0, depth: 0, nodes: 0, pv: [] };
    const noise = new Map();
    for (const m of root) noise.set(m, opts.noise ? Math.floor(rng() * opts.noise) : 0);
    let best = root[0], bestScore = -INF, depthDone = 0, pv = [best];
    if (root.length === 1 && !opts.analyze) return { move: best, score: 0, depth: 0, nodes: 0, pv };

    let order = root.slice();
    for (let d = 1; d <= maxDepth; d++) {
      let alpha = -INF, curBest = 0, curScore = -INF;
      const scored = [];
      for (let i = 0; i < order.length; i++) {
        const m = order[i];
        pos.make(m);
        let sc;
        const nz = noise.get(m);
        if (i === 0 || opts.noise) sc = -this.negamax(d - 1, -INF, -(alpha - nz), 1, true) + nz;
        else {
          sc = -this.negamax(d - 1, -alpha - 1, -alpha, 1, true);
          if (sc > alpha && !this.stop) sc = -this.negamax(d - 1, -INF, -alpha, 1, true);
        }
        pos.unmake();
        if (this.stop) break;
        scored.push([m, sc]);
        if (sc > curScore) { curScore = sc; curBest = m; }
        if (sc > alpha) alpha = sc;
      }
      if (this.stop && !curBest) break;
      if (curBest) {
        best = curBest; bestScore = curScore; depthDone = d;
        // order: best first, then others by score
        const seen = new Set(scored.map((x) => x[0]));
        scored.sort((a, b) => b[1] - a[1]);
        order = scored.map((x) => x[0]).concat(order.filter((m) => !seen.has(m)));
        pv = this.extractPV(pos, best);
        if (opts.onInfo) opts.onInfo({ depth: d, score: bestScore, nodes: this.nodes, pv });
      }
      if (this.stop) break;
      if (Math.abs(bestScore) > MATE - 100 && d > 2) break;
      // don't start an iteration we likely can't finish
      if (opts.timeMs && (this.deadline - Date.now()) < opts.timeMs * 0.55) break;
    }
    return { move: best, score: bestScore, depth: depthDone, nodes: this.nodes, pv };
  }

  extractPV(pos, first) {
    const pv = [first]; let made = 0;
    pos.make(first); made++;
    const seen = new Set();
    while (pv.length < 12) {
      const i = pos.hlo & this.ttMask;
      if (this.ttFlag[i] === 0 || this.ttKey[i] !== pos.hhi) break;
      const m = this.ttMove[i];
      if (!m || seen.has(pos.hlo)) break;
      seen.add(pos.hlo);
      const legal = pos.legalMoves();
      if (!legal.includes(m)) break;
      pv.push(m); pos.make(m); made++;
    }
    while (made--) pos.unmake();
    return pv;
  }

  checkStop() {
    if (this.nodes >= this.maxNodes || ((this.nodes & 1023) === 0 && Date.now() > this.deadline)) this.stop = true;
  }

  negamax(depth, alpha, beta, ply, canNull) {
    const pos = this.pos;
    if (pos.half >= 100 || pos.repetitions() > 0) return 0;
    if (ply >= MAXDEPTH - 2) return evaluate(pos, this.w);
    const inCheck = pos.inCheck();
    if (inCheck) depth++;
    if (depth <= 0) return this.qsearch(alpha, beta, ply, 0);
    this.nodes++; this.checkStop(); if (this.stop) return 0;

    // mate distance pruning
    if (alpha < -MATE + ply) alpha = -MATE + ply;
    if (beta > MATE - ply - 1) beta = MATE - ply - 1;
    if (alpha >= beta) return alpha;

    const pvNode = beta - alpha > 1;
    const ti = pos.hlo & this.ttMask;
    let ttMove = 0;
    if (this.ttFlag[ti] && this.ttKey[ti] === pos.hhi) {
      ttMove = this.ttMove[ti];
      if (!pvNode && this.ttDepth[ti] >= depth) {
        let s = this.ttScore[ti];
        if (s > MATE - 200) s -= ply; else if (s < -MATE + 200) s += ply;
        const fl = this.ttFlag[ti];
        if (fl === TT_EXACT || (fl === TT_LOWER && s >= beta) || (fl === TT_UPPER && s <= alpha)) return s;
      }
    }

    let staticEval = 0;
    if (!inCheck && !pvNode) {
      staticEval = evaluate(pos, this.w);
      // reverse futility
      if (depth <= 3 && staticEval - 110 * depth >= beta && Math.abs(beta) < MATE - 200) return staticEval;
      // null move
      if (canNull && depth >= 3 && staticEval >= beta && this.hasPieces(pos.side)) {
        const R = depth >= 6 ? 3 : 2;
        pos.makeNull();
        const s = -this.negamax(depth - 1 - R, -beta, -beta + 1, ply + 1, false);
        pos.unmakeNull();
        if (this.stop) return 0;
        if (s >= beta) return s > MATE - 200 ? beta : s;
      }
    }

    const base = ply * 512, mb = this.moveBuf, sb = this.scoreBuf, b = pos.board;
    const n = pos.gen(mb, base, false);
    const k0 = this.killers[ply * 2], k1 = this.killers[ply * 2 + 1];
    for (let i = base; i < n; i++) {
      const m = mb[i], to = (m >> 10) & 1023, cap = b[to];
      if (m === ttMove) sb[i] = 1 << 30;
      else if (cap || (m >> 20)) sb[i] = (1 << 28) + this.ordVal[cap] * 64 - this.ordVal[b[m & 1023]] + ((m >> 20) === QUEEN ? 1000 : 0);
      else if (m === k0) sb[i] = (1 << 27) + 1;
      else if (m === k1) sb[i] = 1 << 27;
      else sb[i] = this.history[b[m & 1023] * NSQ + to];
    }

    let legal = 0, bestScore = -INF, bestMove = 0, flag = TT_UPPER;
    for (let i = base; i < n; i++) {
      // selection sort step
      let bi = i, bs = sb[i];
      for (let j = i + 1; j < n; j++) if (sb[j] > bs) { bs = sb[j]; bi = j; }
      const m = mb[bi]; mb[bi] = mb[i]; mb[i] = m; sb[bi] = sb[i]; sb[i] = bs;
      const quiet = b[(m >> 10) & 1023] === EMPTY && !(m >> 20);
      const mover = b[m & 1023];
      pos.make(m);
      if (pos.illegal()) { pos.unmake(); continue; }
      legal++;
      let s;
      if (legal === 1) s = -this.negamax(depth - 1, -beta, -alpha, ply + 1, true);
      else {
        let r = 0;
        if (depth >= 3 && legal > 3 && quiet && !inCheck && !pos.inCheck()) {
          r = 1 + (legal > 8 ? 1 : 0) + (depth > 7 ? 1 : 0);
          if (pvNode) r--;
        }
        s = -this.negamax(depth - 1 - r, -alpha - 1, -alpha, ply + 1, true);
        if (s > alpha && r > 0) s = -this.negamax(depth - 1, -alpha - 1, -alpha, ply + 1, true);
        if (s > alpha && s < beta) s = -this.negamax(depth - 1, -beta, -alpha, ply + 1, true);
      }
      pos.unmake();
      if (this.stop) return 0;
      if (s > bestScore) {
        bestScore = s; bestMove = m;
        if (s > alpha) {
          alpha = s; flag = TT_EXACT;
          if (s >= beta) {
            flag = TT_LOWER;
            if (quiet) {
              if (this.killers[ply * 2] !== m) { this.killers[ply * 2 + 1] = this.killers[ply * 2]; this.killers[ply * 2] = m; }
              this.history[mover * NSQ + ((m >> 10) & 1023)] += depth * depth;
            }
            break;
          }
        }
      }
    }
    if (legal === 0) return inCheck ? -MATE + ply : 0;

    let ts = bestScore;
    if (ts > MATE - 200) ts += ply; else if (ts < -MATE + 200) ts -= ply;
    this.ttKey[ti] = pos.hhi; this.ttMove[ti] = bestMove; this.ttScore[ti] = ts;
    this.ttDepth[ti] = depth; this.ttFlag[ti] = flag;
    return bestScore;
  }

  hasPieces(side) {
    const c = this.pos.cnt, o = side << 3;
    return c[KNIGHT | o] + c[BISHOP | o] + c[ROOK | o] + c[QUEEN | o] > 0;
  }

  qsearch(alpha, beta, ply, qd) {
    const pos = this.pos;
    this.nodes++; this.checkStop(); if (this.stop) return 0;
    const inCheck = qd < 3 && pos.inCheck();
    let best = -INF;
    if (!inCheck) {
      const stand = evaluate(pos, this.w);
      if (stand >= beta) return stand;
      if (stand > alpha) alpha = stand;
      best = stand;
      if (ply >= MAXDEPTH * 2 - 2) return stand;
    }
    const base = ply * 512, mb = this.moveBuf, sb = this.scoreBuf, b = pos.board;
    const n = pos.gen(mb, base, !inCheck);
    for (let i = base; i < n; i++) {
      const m = mb[i];
      sb[i] = this.ordVal[b[(m >> 10) & 1023]] * 64 - this.ordVal[b[m & 1023]] + ((m >> 20) ? 500 : 0);
    }
    let legal = 0;
    for (let i = base; i < n; i++) {
      let bi = i, bs = sb[i];
      for (let j = i + 1; j < n; j++) if (sb[j] > bs) { bs = sb[j]; bi = j; }
      const m = mb[bi]; mb[bi] = mb[i]; mb[i] = m; sb[bi] = sb[i]; sb[i] = bs;
      pos.make(m);
      if (pos.illegal()) { pos.unmake(); continue; }
      legal++;
      const s = -this.qsearch(-beta, -alpha, ply + 1, qd + 1);
      pos.unmake();
      if (this.stop) return 0;
      if (s > best) {
        best = s;
        if (s > alpha) { alpha = s; if (s >= beta) break; }
      }
    }
    if (inCheck && legal === 0) return -MATE + ply;
    return best;
  }
}

// Convenience: zero weights = an engine that knows only the rules.
export const ZERO_WEIGHTS = new Array(NF).fill(0);
