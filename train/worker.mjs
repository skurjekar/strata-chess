// Worker thread: plays games between two weight sets and reports results
// (and, for self-play, training samples).
import { parentPort } from 'node:worker_threads';
import { Position, Engine, features, NF, mTo, EMPTY } from '../js/engine.js';

function mulberry(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const engines = new Map();
function engineFor(key, w) {
  let e = engines.get(key);
  if (!e) { e = new Engine(w, 18); engines.set(key, e); } else e.setWeights(w);
  return e;
}

// Play one game. white/black: { w, nodes, noise }. Returns { score (white pov), plies, samples }
function playGame(white, black, { seed, openPlies = 4, maxPlies = 300, collect = false }) {
  const rng = mulberry(seed);
  const pos = Position.initial();
  const eW = engineFor('W', white.w), eB = engineFor('B', black.w);
  const samples = [];
  let st = null, ply = 0;
  // random opening for diversity (same opening reused with colours swapped)
  for (; ply < openPlies; ply++) {
    const lm = pos.legalMoves();
    pos.make(lm[Math.floor(rng() * lm.length)]);
  }
  const f = new Float64Array(NF);
  while (ply < maxPlies && !(st = pos.status())) {
    const side = pos.side === 0 ? white : black;
    const eng = pos.side === 0 ? eW : eB;
    const r = eng.search(pos, { maxNodes: side.nodes, noise: side.noise || 0, rng });
    if (collect && !pos.inCheck() && pos.board[mTo(r.move)] === EMPTY && Math.abs(r.score) < 2000) {
      features(pos, f);
      samples.push(Float32Array.from(f));
    }
    pos.make(r.move);
    ply++;
  }
  let score = 0.5;
  if (st && st.result === '1-0') score = 1;
  else if (st && st.result === '0-1') score = 0;
  return { score, plies: ply, reason: st ? st.reason : 'move limit', samples };
}

parentPort.on('message', (job) => {
  const out = [];
  for (const g of job.games) {
    const white = g.flip ? job.b : job.a, black = g.flip ? job.a : job.b;
    const r = playGame(white, black, { seed: g.seed, openPlies: job.openPlies, collect: job.collect });
    const aScore = g.flip ? 1 - r.score : r.score;
    out.push({ aScore, whiteScore: r.score, plies: r.plies, reason: r.reason,
      samples: job.collect ? r.samples.map((s) => Array.from(s)) : undefined });
  }
  parentPort.postMessage(out);
});
