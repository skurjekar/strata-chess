// Builds the single-file web app.
//   index.html        – full page for GitHub Pages (Three.js from ./vendor)
//   dist/strata.html  – same app, Three.js from jsDelivr (for hosts that only allow CDN scripts)
import fs from 'node:fs';

const rd = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const REPO = process.env.REPO_URL || '';
const engine = rd('./js/engine.js').replace(/^export\s+/gm, '');
const app = rd('./src/app.js');
const tpl = rd('./src/template.html');

const workerHandler = `
let eng = null, lastW = '';
self.onmessage = (e) => {
  const { id, purpose, moves, weights, opts } = e.data;
  const pos = Position.initial();
  for (const m of moves) pos.make(m);
  const key = weights.join(',');
  if (!eng) eng = new Engine(weights, 20);
  else if (key !== lastW) eng.setWeights(weights);
  lastW = key;
  const r = eng.search(pos, Object.assign({}, opts, {
    onInfo: (i) => self.postMessage({ id, type: 'info', depth: i.depth, score: i.score, nodes: i.nodes }),
  }));
  self.postMessage({ id, type: 'done', purpose, move: r.move, score: r.score, depth: r.depth, nodes: r.nodes });
};`;

// ---- generations + measured Elo
const OUT = new URL('./train/out/', import.meta.url);
const gens = [];
for (let g = 0; fs.existsSync(new URL(`gen${g}.json`, OUT)); g++) gens.push(JSON.parse(fs.readFileSync(new URL(`gen${g}.json`, OUT))));
const ratings = fs.existsSync(new URL('ratings.json', OUT)) ? JSON.parse(fs.readFileSync(new URL('ratings.json', OUT))) : { elo: {}, se: {} };
const title = (e) => e < 150 ? 'Newborn' : e < 500 ? 'Toddler' : e < 900 ? 'Schoolkid' : e < 1300 ? 'Club player'
  : e < 1700 ? 'Tournament player' : e < 2100 ? 'Expert' : e < 2400 ? 'Master' : 'Grandmaster';
const G = ratings.bestGen ?? gens.length - 1; // strongest generation
// lineage: the chain of accepted generations leading to the strongest one
const parentOf = (g) => (g.parent !== undefined ? g.parent : g.gen - 1);
const lineage = new Set();
for (let g = G; g >= 0; g = parentOf(gens[g])) lineage.add(g);
const GENS = gens.map((g) => {
  const elo = ratings.elo['g' + g.gen] ?? 0;
  return {
    gen: g.gen, tag: 'G' + g.gen, elo, minutes: g.minutes, curve: true, lineage: lineage.has(g.gen),
    title: `${title(elo)} · Gen ${g.gen}`, short: `Gen ${g.gen}`,
    blurb: g.gen === 0 ? 'Knows the rules and nothing else. It only spots checkmates.'
      : `After ${g.minutes.toFixed(0)} minutes of self-play training. Looks at ${(3000).toLocaleString('en-US')} positions per move.`,
    nodes: 3000, weights: g.weights,
  };
});
for (const [key, tag, nodes, label] of [['top30k', '30K', 30000, '30,000'], ['top300k', '300K', 300000, '300,000'], ['top1m', 'MAX', 1000000, '1,000,000']]) {
  if (ratings.elo[key] === undefined) continue;
  const e = ratings.elo[key];
  GENS.push({ gen: G, tag, key, elo: e, minutes: gens[G].minutes, curve: false,
    title: tag === 'MAX' ? `${title(e)} · full strength` : `${title(e)} · Gen ${G}, deeper`, short: tag === 'MAX' ? 'STRATA' : `Gen ${G}`,
    blurb: tag === 'MAX' ? `Generation ${G}, thinking about ${label} positions per move. Its strongest setting.`
      : `Generation ${G}, thinking about ${label} positions per move.`,
    nodes, weights: gens[G].weights });
}

const fmt = (x) => (Math.round(x)).toString();
const table = `<table class="gens"><thead><tr><th>Player</th><th>Training</th><th>Elo</th><th>±</th><th>Learned weights for P / N / B / R / Q</th></tr></thead><tbody>${
  GENS.map((g) => `<tr><td>${g.key ? `Gen ${G} at ${g.nodes.toLocaleString('en-US')} positions` : g.short + (g.lineage ? '' : ' (not kept)')}</td><td>${g.minutes.toFixed(0)} min</td><td>${g.elo}</td><td>${(g.key ? ratings.se[g.key] : ratings.se['g' + g.gen]) ?? '–'}</td><td>${g.weights.slice(0, 5).map(fmt).join(' / ')}</td></tr>`).join('')
}</tbody></table>`;

function render(threeImport) {
  return tpl
    .replace('{{REPO_LINK}}', () => REPO ? `<a class="chip" href="${REPO}" target="_blank" rel="noopener">Source code</a>` : '')
    .replace('{{GEN_TABLE}}', () => table)
    .replace('{{WORKER}}', () => engine + workerHandler)
    .replace('{{THREE_IMPORT}}', () => threeImport)
    .replace('{{ENGINE}}', () => engine)
    .replace('{{GENERATIONS}}', () => JSON.stringify(GENS))
    .replace('{{APP}}', () => app);
}

const head = `<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n<style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)} body{margin:0} [hidden]{display:none!important}</style>\n`;
fs.writeFileSync(new URL('./index.html', import.meta.url),
  head + render(`import * as THREE from './vendor/three.module.min.js';`).replace('<div class="app">', '</head>\n<body>\n<div class="app">') + '\n</body>\n</html>\n');
fs.mkdirSync(new URL('./dist/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('./dist/strata.html', import.meta.url),
  render(`import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';`));
// README results table
if (ratings.results) {
  const md = '| Player | Training time | Elo | ± |\n|---|---|---|---|\n' + GENS.map((g) =>
    `| ${g.key ? `Gen ${G} at ${g.nodes.toLocaleString('en-US')} positions/move` : `Gen ${g.gen}${g.lineage ? '' : ' (not kept)'}`} | ${g.minutes.toFixed(0)} min | ${g.elo} | ${(g.key ? ratings.se[g.key] : ratings.se['g' + g.gen]) ?? ''} |`).join('\n')
    + `\n\nTotal: ${ratings.results.reduce((a, r) => a + r.n, 0).toLocaleString('en-US')} rated games. Raw results are in \`train/out/matches.json\`.`;
  const rp = new URL('./README.md', import.meta.url);
  fs.writeFileSync(rp, fs.readFileSync(rp, 'utf8').replace(/<!-- ELO -->[\s\S]*<!-- \/ELO -->/, `<!-- ELO -->\n${md}\n<!-- /ELO -->`));
}
console.log(`built:${GENS.length} opponents, top Elo ${Math.max(...GENS.map((g) => g.elo))}`);
