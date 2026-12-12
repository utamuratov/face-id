// FMR / FNMR of descriptor sets at the library thresholds (ISO/IEC 19795 terms).
//
//   node compare.cjs <name>=<dir/prefix> [<name>=<dir/prefix> ...]
//   e.g. node compare.cjs v2=out/v2- v3=out/v3-
//
// Every <prefix>*.json in <dir> is merged (one per shard). The first set is the baseline.
// Genuine pairs: every two images of the same person (folder). Impostor pairs: 2 million random
// pairs of different people (the same pairs for every set). Images present in all sets only.
// FNMR counts a genuine pair with no face found in either image as rejected: in the app that is
// "Yuz topilmadi", the person does not pass either. Distances: plain euclidean, as in the library.
const fs = require('fs');
const path = require('path');

// 0.5 / 0.6: 2.x verify$ chegaralari, taqqoslash uchun
const THRESHOLDS = { 'PASS < 0.45': 0.45, 'SHUBHALI < 0.52': 0.52, 'strange 0.55': 0.55, '2.x verify$ PASS < 0.5': 0.5, '2.x verify$ < 0.6': 0.6 };
const IMPOSTORS = 2_000_000;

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

const genuine = [];
for (let i = 0; i < images.length; i++)
  for (let j = i + 1; j < images.length && person[j] === person[i]; j++) genuine.push([i, j]);
let seed = 42;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const impostor = [];
while (impostor.length < IMPOSTORS && new Set(person).size > 1) {
  const i = Math.floor(rnd() * images.length);
  const j = Math.floor(rnd() * images.length);
  if (person[i] !== person[j]) impostor.push([i, j]);
}

const dist = (a, b) => {
  let s = 0;
  for (let k = 0; k < a.length; k++) s += (a[k] - b[k]) ** 2;
  return Math.sqrt(s);
};
function scores({ emb }) {
  const v = images.map((f) => emb[f]);
  const g = Float64Array.from(genuine.filter(([i, j]) => v[i] && v[j]).map(([i, j]) => dist(v[i], v[j]))).sort();
  const im = Float64Array.from(impostor.filter(([i, j]) => v[i] && v[j]).map(([i, j]) => dist(v[i], v[j]))).sort();
  return { noFace: v.filter((x) => !x).length, g, im };
}
function below(a, t) {
  let lo = 0, hi = a.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < t) lo = m + 1; else hi = m; }
  return lo;
}
const fmr = (s, t) => below(s.im, t) / s.im.length;
const fnmr = (s, t) => 1 - below(s.g, t) / genuine.length;
const atFmr = (s, f) => s.im[Math.max(0, Math.floor(f * s.im.length) - 1)] + 1e-12;
function eer(s) {
  let lo = 0, hi = 4;
  for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (fmr(s, m) < fnmr(s, m)) lo = m; else hi = m; }
  return fmr(s, lo);
}
const pct = (x) => (x * 100).toFixed(x < 0.01 ? 4 : 2) + '%';

console.log(`${images.length} images, ${genuine.length} genuine pairs, ${impostor.length} impostor pairs\n`);
const all = sets.map((s) => ({ name: s.name, s: scores(s) }));
for (const { name, s } of all) {
  console.log(`${name}: no face in ${s.noFace} images, EER ${pct(eer(s))}`);
  for (const [label, t] of Object.entries(THRESHOLDS)) {
    console.log(`  ${label.padEnd(20)} FMR ${pct(fmr(s, t)).padStart(9)}   FNMR ${pct(fnmr(s, t)).padStart(8)}`);
  }
}
const base = all[0].s;
for (const { name, s } of all.slice(1)) {
  console.log(`\n${name}: threshold with the same FMR as ${all[0].name} at each library threshold`);
  for (const [label, t] of Object.entries(THRESHOLDS)) {
    const tt = atFmr(s, fmr(base, t));
    console.log(`  ${label.padEnd(20)} -> ${tt.toFixed(4)}  FNMR ${pct(fnmr(s, tt))} (${all[0].name} ${pct(fnmr(base, t))})`);
  }
}
