// Measure Elo of every generation with head-to-head matches, then fit ratings.
// Generation 0 (rules only) is pinned at 0 Elo.
import fs from 'node:fs';
import { match, shutdown, summarize } from './pool.mjs';

const OUT = new URL('./out/', import.meta.url);
const NODES = +process.env.NODES || 3000;
const PAIRS = +process.env.PAIRS || 100;
const gens = [];
for (let g = 0; fs.existsSync(new URL(`gen${g}.json`, OUT)); g++) gens.push(JSON.parse(fs.readFileSync(new URL(`gen${g}.json`, OUT))));
const G = gens.length - 1;
const log = (...a) => { const l = `[${new Date().toISOString().slice(11, 19)}] ` + a.join(' '); console.log(l); fs.appendFileSync(new URL('elo.log', OUT), l + '\n'); };

const players = {};
gens.forEach((g) => { players['g' + g.gen] = { w: g.weights, nodes: NODES }; });

const pairings = [];
for (let i = 1; i <= G; i++) {
  pairings.push(['g' + i, 'g' + (i - 1), PAIRS]);
  if (i >= 2) pairings.push(['g' + i, 'g' + (i - 2), PAIRS / 2]);
  if (i >= 4 && i % 2 === 0) pairings.push(['g' + i, 'g' + (i - 4), PAIRS / 4]);
  const par = gens[i].parent;  // phase-2 generations descend from the best phase-1 one
  if (par !== undefined && par !== i - 1 && par !== i - 2) pairings.push(['g' + i, 'g' + par, PAIRS]);
}

async function play(list) {
  for (const [a, b, pairs] of list) {
    k++;
    if (done.has(a + ':' + b)) continue;
    const s = summarize(await match(players[a], players[b], { pairs, seed: 31337 + k }));
    results.push({ a, b, ...s });
    fs.writeFileSync(new URL('matches.json', OUT), JSON.stringify(results, null, 1));
    log(`${a} vs ${b}: ${s.score}/${s.n} (${(100 * s.pct).toFixed(1)}%)  +${s.w} =${s.d} -${s.l}  avg ${s.avgPlies.toFixed(0)} plies`);
  }
}
const results = fs.existsSync(new URL('matches.json', OUT)) ? JSON.parse(fs.readFileSync(new URL('matches.json', OUT))) : [];
const done = new Set(results.map((r) => r.a + ':' + r.b));
let k = 0;
await play(pairings);
// phase 2: the best-rated generation, given more thinking time
const pre = fit(Object.keys(players));
let bestGen = 0;
for (const g of gens) if (pre.elo['g' + g.gen] > pre.elo['g' + bestGen]) bestGen = g.gen;
log(`best generation at ${NODES} nodes: gen ${bestGen} (${pre.elo['g' + bestGen]})`);
const top = gens[bestGen].weights;
players.top30k = { w: top, nodes: 30000 };
players.top300k = { w: top, nodes: 300000 };
players.top1m = { w: top, nodes: 1000000 };
await play([['top30k', 'g' + bestGen, 60], ['top300k', 'top30k', 40], ['top1m', 'top300k', 24]]);

function fit(ids) {
// Bradley-Terry fit by minorise-maximise, draws count as half a win,
// plus one virtual draw per pairing (a weak prior that keeps 100% scores finite).
const gamma = Object.fromEntries(ids.map((i) => [i, 1]));
const wins = Object.fromEntries(ids.map((i) => [i, 0]));
const pairs = [];
for (const r of results) {
  pairs.push([r.a, r.b, r.n + 1]);
  wins[r.a] += r.score + 0.5; wins[r.b] += r.n - r.score + 0.5;
}
for (let it = 0; it < 20000; it++) {
  for (const i of ids) {
    let den = 0;
    for (const [a, b, n] of pairs) {
      if (a === i) den += n / (gamma[i] + gamma[b]);
      else if (b === i) den += n / (gamma[i] + gamma[a]);
    }
    if (den > 0) gamma[i] = wins[i] / den;
  }
  const g0 = gamma.g0;
  for (const i of ids) gamma[i] /= g0;
}
const elo = Object.fromEntries(ids.map((i) => [i, Math.round(400 * Math.log10(gamma[i]))]));
// rough standard error from Fisher information
const se = {};
for (const i of ids) {
  let info = 0;
  for (const [a, b, n] of pairs) {
    if (a !== i && b !== i) continue;
    const o = a === i ? b : a;
    const e = 1 / (1 + 10 ** ((elo[o] - elo[i]) / 400));
    info += n * e * (1 - e);
  }
  se[i] = info ? Math.round((400 / Math.LN10) / Math.sqrt(info)) : 0;
}
  return { elo, se };
}
const { elo, se } = fit(Object.keys(players));
const ids = Object.keys(players);
log('ratings: ' + ids.map((i) => `${i}=${elo[i]}±${se[i]}`).join('  '));
fs.writeFileSync(new URL('ratings.json', OUT), JSON.stringify({ elo, se, results, nodes: NODES, bestGen }, null, 1));
shutdown();
