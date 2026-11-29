// STRATA training, phase 2: continue from the best phase-1 generation with
// a richer evaluation (36 features), deeper self-play, and gating: a candidate
// only becomes the next generation if it beats the current best in a match.
import fs from 'node:fs';
import { NF, FEATURES } from '../js/engine.js';
import { match, shutdown, summarize, NUM_WORKERS } from './pool.mjs';
import { tune } from './tune.mjs';

const OUT = new URL('./out/', import.meta.url);
const SP_NODES = +process.env.SP_NODES || 6000;     // self-play search budget
const GATE_NODES = +process.env.GATE_NODES || 3000; // same budget the Elo ladder uses
const PAIRS = +process.env.PAIRS || 600;
const ATTEMPTS = +process.env.ATTEMPTS || 8;
const GATE = +process.env.GATE || 0.55;
const FROM = +(process.env.FROM ?? JSON.parse(fs.readFileSync(new URL('ratings.json', OUT))).bestGen);

const log = (...a) => {
  const line = `[${new Date().toISOString().slice(11, 19)}] ` + a.join(' ');
  console.log(line); fs.appendFileSync(new URL('train.log', OUT), line + '\n');
};
let last = 0;
while (fs.existsSync(new URL(`gen${last + 1}.json`, OUT))) last++;
const base = JSON.parse(fs.readFileSync(new URL(`gen${last}.json`, OUT))).minutes; // training minutes so far
const t0 = Date.now();
const minutes = () => +(base + (Date.now() - t0) / 60000).toFixed(2);

let best = Array.from({ length: NF }, (_, i) => JSON.parse(fs.readFileSync(new URL(`gen${FROM}.json`, OUT))).weights[i] ?? 0);
let bestGen = FROM, next = last + 1;
log(`phase 2: from gen ${FROM}, ${NF} features, self-play ${SP_NODES} nodes, gate ${GATE * 100}% at ${GATE_NODES} nodes, ${NUM_WORKERS} workers`);

const buffer = [];
for (let a = 1; a <= ATTEMPTS; a++) {
  const res = await match({ w: best, nodes: SP_NODES, noise: 20 }, { w: best, nodes: SP_NODES, noise: 20 },
    { pairs: PAIRS, seed: 50000 + a, collect: true, openPlies: 4 });
  const rows = [], ys = [];
  for (const r of res) for (const s of r.samples) { rows.push(s); ys.push(r.whiteScore); }
  buffer.push({ rows, ys }); if (buffer.length > 4) buffer.shift();
  const allRows = buffer.flatMap((b) => b.rows), allY = buffer.flatMap((b) => b.ys);
  const { w, loss } = tune(allRows, allY, best);
  const chk = summarize(await match({ w, nodes: GATE_NODES }, { w: best, nodes: GATE_NODES }, { pairs: 100, seed: 60000 + a }));
  const ok = chk.pct >= GATE;
  log(`phase 2 attempt ${a}: ${allRows.length} positions, loss ${loss.toFixed(4)} | candidate vs gen ${bestGen}: ${(100 * chk.pct).toFixed(1)}% (+${chk.w} =${chk.d} -${chk.l}) -> ${ok ? 'ACCEPTED as gen ' + next : 'rejected'} | ${minutes()} min`);
  if (ok) {
    best = w;
    fs.writeFileSync(new URL(`gen${next}.json`, OUT), JSON.stringify({ gen: next, phase: 2, parent: bestGen, minutes: minutes(), loss, vsPrev: chk, weights: w,
      named: Object.fromEntries(FEATURES.map((f, i) => [f, w[i]])) }, null, 1));
    bestGen = next++;
  }
}
log('phase 2 done');
shutdown();
