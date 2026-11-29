// Renders the promo video: strongest generation vs an early one, frame by frame.
// Needs: a local server on :8790 serving this folder, puppeteer-core, ffmpeg.
//   PUPPETEER=/path/to/puppeteer-core node train/film.mjs
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Position, Engine } from '../js/engine.js';

const OUT = new URL('./out/', import.meta.url);
const R = JSON.parse(fs.readFileSync(new URL('ratings.json', OUT)));
const gens = [];
for (let g = 0; fs.existsSync(new URL(`gen${g}.json`, OUT)); g++) gens.push(JSON.parse(fs.readFileSync(new URL(`gen${g}.json`, OUT))));
const G = R.bestGen ?? gens.length - 1, WEAK = +(process.env.WEAK || 1);

// find a short, decisive game: Gen G (White, strong search) mates Gen WEAK (Black)
let best = null;
for (let seed = 1; seed <= 40 && !(best && best.length <= 44); seed++) {
  let x = seed * 9301;
  const rnd = () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const pos = Position.initial(), moves = [];
  const eW = new Engine(gens[G].weights, 18), eB = new Engine(gens[WEAK].weights, 18);
  for (let i = 0; i < 2; i++) { const lm = pos.legalMoves(); const m = lm[Math.floor(rnd() * lm.length)]; pos.make(m); moves.push(m); }
  let st;
  while (!(st = pos.status()) && moves.length < 90) {
    const r = (pos.side ? eB : eW).search(pos, { maxNodes: pos.side ? 3000 : 200000, rng: rnd, noise: pos.side ? 30 : 0 });
    pos.make(r.move); moves.push(r.move);
  }
  if (st && st.result === '1-0' && st.reason === 'checkmate' && moves.length >= 24 && (!best || moves.length < best.length)) best = moves;
  console.log('seed', seed, moves.length, st && st.reason);
}
if (!best) throw new Error('no decisive game found');
console.log('chosen game:', best.length, 'plies');

const puppeteer = (await import(process.env.PUPPETEER)).default;
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--window-size=1080,1080'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1080, height: 1080, deviceScaleFactor: 1 });
await page.goto('http://localhost:8790/index.html#film', { waitUntil: 'networkidle0' });
await page.evaluate(() => document.fonts.ready);
const PER = 800, FPS = 30;
const eloG = R.elo['g' + G], eloW = R.elo['g' + WEAK];
await page.evaluate((m, c, s, per) => window.__film.setup(m, c, s, per), best,
  `The AI taught itself this 3D chess variant from zero. Here generation ${G} plays generation ${WEAK}.`,
  `${Math.round(gens[G].minutes)} min of training vs ${Math.round(gens[WEAK].minutes)} min`, PER);
const total = 1200 + best.length * PER + 3000;
const dir = new URL('./frames/', OUT); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
const n = Math.ceil(total / 1000 * FPS);
for (let f = 0; f < n; f++) {
  await page.evaluate((t) => window.__film.frame(t), f * 1000 / FPS);
  await page.screenshot({ path: fileURLToPath(new URL(`f${String(f).padStart(5, '0')}.jpg`, dir)), type: 'jpeg', quality: 92 });
  if (f % 100 === 0) console.log('frame', f, '/', n);
}
await browser.close();
const assets = new URL('../assets/', import.meta.url); fs.mkdirSync(assets, { recursive: true });
execFileSync('ffmpeg', ['-y', '-framerate', String(FPS), '-i', fileURLToPath(dir) + 'f%05d.jpg', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
  '-crf', '20', '-movflags', '+faststart', fileURLToPath(new URL('strata-gen-vs-gen.mp4', assets))], { stdio: 'inherit' });
fs.copyFileSync(new URL(`f${String(Math.floor(n * 0.45)).padStart(5, '0')}.jpg`, dir), new URL('board-still.jpg', assets));
fs.rmSync(dir, { recursive: true, force: true });
console.log('video written');
