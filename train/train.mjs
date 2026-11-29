// STRATA self-play training.
// Generation 0 knows only the rules (all evaluation weights = 0).
// Each generation: play self-play games with the current weights, then fit the
// weights so the evaluation predicts the eventual game result (logistic
// regression over positions, "Texel" style). Repeat.
import fs from 'node:fs';
import { NF, FEATURES } from '../js/engine.js';
import { match, shutdown, summarize, NUM_WORKERS } from './pool.mjs';
import { tune } from './tune.mjs';

const OUT = new URL('./out/', import.meta.url);
fs.mkdirSync(OUT, { recursive: true });

const GENS = +process.env.GENS || 10;
const SELFPLAY_PAIRS = +process.env.PAIRS || 600;   // x2 games per generation
const NODES = +process.env.NODES || 3000;            // search budget per move during training

const log = (...a) => {
  const line = `[${new Date().toISOString().slice(11, 19)}] ` + a.join(' ');
  console.log(line);
  fs.appendFileSync(new URL('train.log', OUT), line + '\n');
};

const t0 = Date.now();
const minutes = () => +((Date.now() - t0) / 60000).toFixed(2);
let weights = new Array(NF).fill(0);
fs.writeFileSync(new URL('gen0.json', OUT), JSON.stringify({ gen: 0, minutes: 0, weights }, null, 1));
log(`start: ${GENS} generations, ${SELFPLAY_PAIRS * 2} self-play games/gen, ${NODES} nodes/move, ${NUM_WORKERS} workers`);

const buffer = []; // recent generations' samples
for (let gen = 1; gen <= GENS; gen++) {
  const player = { w: weights, nodes: NODES, noise: gen === 1 ? 100 : 20 };
  const res = await match(player, player, { pairs: SELFPLAY_PAIRS, seed: 7000 + gen, collect: true, openPlies: 4 });
  const rows = [], ys = [];
  let decisive = 0, plies = 0;
  for (const r of res) {
    if (r.whiteScore !== 0.5) decisive++;
    plies += r.plies;
    for (const s of r.samples) { rows.push(s); ys.push(r.whiteScore); }
  }
  buffer.push({ rows, ys });
  if (buffer.length > 3) buffer.shift();
  const allRows = buffer.flatMap((b) => b.rows), allY = buffer.flatMap((b) => b.ys);
  log(`gen ${gen - 1} self-play: ${res.length} games, ${(100 * decisive / res.length).toFixed(0)}% decisive, avg ${(plies / res.length).toFixed(0)} plies, ${rows.length} positions (train set ${allRows.length})`);
  const { w, loss } = tune(allRows, allY, weights);
  const prev = weights;
  weights = w;
  // quick progress check: new vs previous generation
  const chk = summarize(await match({ w: weights, nodes: NODES }, { w: prev, nodes: NODES }, { pairs: 40, seed: 900 + gen }));
  const mins = minutes();
  log(`gen ${gen}: loss ${loss.toFixed(4)} | vs gen ${gen - 1}: ${(100 * chk.pct).toFixed(1)}% (+${chk.w} =${chk.d} -${chk.l}) | ${mins} min`);
  log(`  material P/N/B/R/Q = ${w.slice(0, 5).map((x) => x.toFixed(0)).join(' / ')}`);
  fs.writeFileSync(new URL(`gen${gen}.json`, OUT), JSON.stringify({ gen, minutes: mins, loss, vsPrev: chk, weights,
    named: Object.fromEntries(FEATURES.map((f, i) => [f, w[i]])) }, null, 1));
}
log('done');
shutdown();
