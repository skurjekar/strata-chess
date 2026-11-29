// Tiny worker pool + match runner.
import { Worker } from 'node:worker_threads';
import os from 'node:os';

const N = Math.max(1, (+process.env.WORKERS || os.cpus().length - 1));
const workers = [];
for (let i = 0; i < N; i++) workers.push(new Worker(new URL('./worker.mjs', import.meta.url)));

function runChunk(worker, job) {
  return new Promise((res, rej) => {
    const onMsg = (m) => { worker.off('error', onErr); res(m); };
    const onErr = (e) => { worker.off('message', onMsg); rej(e); };
    worker.once('message', onMsg); worker.once('error', onErr);
    worker.postMessage(job);
  });
}

// Play `pairs` openings, each twice with colours swapped. a,b: { w, nodes, noise }
export async function match(a, b, { pairs = 50, seed = 1, collect = false, openPlies = 4, chunk = 2, onProgress } = {}) {
  const games = [];
  for (let i = 0; i < pairs; i++) {
    games.push({ seed: seed * 100003 + i, flip: false });
    games.push({ seed: seed * 100003 + i, flip: true });
  }
  const chunks = [];
  for (let i = 0; i < games.length; i += chunk) chunks.push(games.slice(i, i + chunk));
  const results = [];
  let next = 0, done = 0;
  await Promise.all(workers.map(async (w) => {
    while (next < chunks.length) {
      const c = chunks[next++];
      const r = await runChunk(w, { a, b, games: c, collect, openPlies });
      results.push(...r);
      done += r.length;
      if (onProgress) onProgress(done, games.length);
    }
  }));
  return results;
}

export function shutdown() { for (const w of workers) w.terminate(); }
export const NUM_WORKERS = N;

export function summarize(results) {
  let s = 0, w = 0, d = 0, l = 0, plies = 0;
  for (const r of results) {
    s += r.aScore; plies += r.plies;
    if (r.aScore === 1) w++; else if (r.aScore === 0) l++; else d++;
  }
  return { n: results.length, score: s, pct: s / results.length, w, d, l, avgPlies: plies / results.length };
}
