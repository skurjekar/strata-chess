// Logistic-regression fit of evaluation weights to game results ("Texel tuning").
import { NF } from '../js/engine.js';
const K = Math.LN10 / 400; // eval (centipawn-ish) -> win probability

export function tune(rows, ys, init, epochs = 800) {
  const n = ys.length;
  // per-feature RMS scaling so one learning rate fits all features
  const sc = new Float64Array(NF);
  for (const r of rows) for (let i = 0; i < NF; i++) sc[i] += r[i] * r[i];
  for (let i = 0; i < NF; i++) sc[i] = Math.sqrt(sc[i] / n) || 1;
  const X = new Float64Array(n * NF);
  rows.forEach((r, j) => { for (let i = 0; i < NF; i++) X[j * NF + i] = r[i] / sc[i]; });
  const v = new Float64Array(NF), m = new Float64Array(NF), s2 = new Float64Array(NF);
  for (let i = 0; i < NF; i++) v[i] = init[i] * sc[i];
  const g = new Float64Array(NF);
  const lam = 1e-4, b1 = 0.9, b2 = 0.999;
  let loss = 0;
  for (let ep = 1; ep <= epochs; ep++) {
    g.fill(0); loss = 0;
    for (let j = 0; j < n; j++) {
      let e = 0; const o = j * NF;
      for (let i = 0; i < NF; i++) e += v[i] * X[o + i];
      const p = 1 / (1 + Math.exp(-K * e)), y = ys[j];
      loss -= y * Math.log(p + 1e-12) + (1 - y) * Math.log(1 - p + 1e-12);
      const d = (p - y) * K;
      for (let i = 0; i < NF; i++) g[i] += d * X[o + i];
    }
    const lr = 8 * (1 - 0.8 * ep / epochs);
    for (let i = 0; i < NF; i++) {
      const gi = g[i] / n + lam * v[i] * K;
      m[i] = b1 * m[i] + (1 - b1) * gi; s2[i] = b2 * s2[i] + (1 - b2) * gi * gi;
      const mh = m[i] / (1 - b1 ** ep), sh = s2[i] / (1 - b2 ** ep);
      v[i] -= lr * mh / (Math.sqrt(sh) + 1e-12);
    }
  }
  const w = Array.from(v, (x, i) => +(x / sc[i]).toFixed(3));
  return { w, loss: loss / n };
}

