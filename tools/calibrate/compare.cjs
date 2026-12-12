// FMR / FNMR of descriptor sets at the library thresholds (ISO/IEC 19795 terms).
//
//   node compare.cjs <name>=<dir/prefix> [<name>=<dir/prefix> ...]
//   e.g. node compare.cjs v2=out/v2- v3=out/v3-
//
// Every <prefix>*.json in <dir> is merged (one per shard). The first set is the baseline.
// Images present in all sets only. Genuine pairs: every two images of the same person (folder).
// Impostor pairs: every two images of different people (all of them, no sampling).
// FNMR counts a genuine pair with no face found in either image as rejected: in the app that is
// "Yuz topilmadi", the person does not pass either. Distances: plain euclidean, as in the library
// (3.0 descriptors are already length 1).
// A set named v2* is judged at the 2.x thresholds, any other at the 3.0 ones.
const fs = require('fs');
const path = require('path');

const THRESHOLDS = {
  v2: { PASS: 0.45, SHUBHALI: 0.52, strange: 0.55, 'verify$ PASS': 0.5, 'verify$ SHUBHALI': 0.6 },
  v3: { PASS: 0.325, SHUBHALI: 0.37, strange: 0.39 },
};
const thresholdsOf = (name) => (name.startsWith('v2') ? THRESHOLDS.v2 : THRESHOLDS.v3);

function load(spec) {
  const dir = path.dirname(spec);
  const prefix = path.basename(spec);
  const out = {};
  for (const f of fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && f.endsWith('.json'))) {
    Object.assign(out, JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  }
  return out;
}

const specs = process.argv.slice(2).map((a) => a.split('='));
if (!specs.length) {
  console.error('usage: node compare.cjs <name>=<dir/prefix> ...');
  process.exit(1);
}
const sets = specs.map(([name, spec]) => ({ name, emb: load(spec) }));
const images = Object.keys(sets[0].emb).filter((f) => sets.every((s) => f in s.emb)).sort();
const person = images.map((f) => f.split('/')[0]);
let genuineTotal = 0;
for (let i = 0; i < images.length; i++)
  for (let j = i + 1; j < images.length && person[j] === person[i]; j++) genuineTotal++;

function scores({ emb }) {
  const idx = images.map((_, i) => i).filter((i) => emb[images[i]]);
  const n = idx.length;
  const D = emb[images[idx[0]]].length;
  const v = new Float32Array(n * D);
  idx.forEach((i, r) => v.set(emb[images[i]], r * D));
  const pid = idx.map((i) => person[i]);
  let impostors = 0;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (pid[a] !== pid[b]) impostors++;
  const im = new Float32Array(impostors);
  const g = [];
  let p = 0;
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      let s = 0;
      for (let k = 0; k < D; k++) {
        const d = v[a * D + k] - v[b * D + k];
        s += d * d;
      }
      if (pid[a] === pid[b]) g.push(Math.sqrt(s));
      else im[p++] = Math.sqrt(s);
    }
  }
  return { noFace: images.length - n, g: Float32Array.from(g).sort(), im: im.sort() };
}
function below(a, t) {
  let lo = 0, hi = a.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < t) lo = m + 1; else hi = m; }
  return lo;
}
const fmr = (s, t) => below(s.im, t) / s.im.length;
const fnmr = (s, t) => 1 - below(s.g, t) / genuineTotal;
const atFmr = (s, f) => s.im[Math.max(0, Math.round(f * s.im.length) - 1)] + 1e-6;
function eer(s) {
  let lo = 0, hi = 4;
  for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (fmr(s, m) < fnmr(s, m)) lo = m; else hi = m; }
  return fmr(s, lo);
}
const pct = (x) => (x * 100).toFixed(x < 0.001 ? 4 : 2) + '%';

const all = sets.map((s) => ({ name: s.name, s: scores(s) }));
console.log(`${images.length} images, ${genuineTotal} genuine pairs, ${all[0].s.im.length} impostor pairs (${all[0].name})\n`);
for (const { name, s } of all) {
  console.log(`${name}: no face in ${s.noFace} images, EER ${pct(eer(s))}`);
  for (const [label, t] of Object.entries(thresholdsOf(name))) {
    console.log(`  ${(label + ' < ' + t).padEnd(24)} FMR ${pct(fmr(s, t)).padStart(9)}   FNMR ${pct(fnmr(s, t)).padStart(8)}`);
  }
}
const [base] = all;
for (const { name, s } of all.slice(1)) {
  console.log(`\n${name}: threshold with the same FMR as ${base.name} at each of its thresholds`);
  for (const [label, t] of Object.entries(thresholdsOf(base.name))) {
    const tt = atFmr(s, fmr(base.s, t));
    console.log(`  ${(label + ' < ' + t).padEnd(24)} -> ${tt.toFixed(4)}  FNMR ${pct(fnmr(s, tt))} (${base.name} ${pct(fnmr(base.s, t))})`);
  }
}
