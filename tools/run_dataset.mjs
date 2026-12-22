// Veri seti koşturucu. Kullanım:
//   node run_dataset.mjs text   <modülDizini> <girdi.jsonl> <çıktı.jsonl>   (satır: {id, text})
//   node run_dataset.mjs engine <modülDizini> <girdi.jsonl> <çıktı.jsonl>   (satır: {id, case})
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';

const [mode, dir, inp, outp] = process.argv.slice(2);
const P = await import(pathToFileURL(path.resolve(dir, 'pipeline.js')).href);
const E = await import(pathToFileURL(path.resolve(dir, 'engine.js')).href);

const brief = (R) => ({
  urgency: R.urgency,
  rrt: R.rrt,
  flags: R.flags.map((f) => f.level + ':' + f.rule),
  warn: R.warnings.filter((w) => !w.soft).map((w) => w.code),
  missing: (R.missing || []).map((m) => m.key),
  pending: (R.pending || []).map((m) => m.key),
});

const out = fs.createWriteStream(outp);
const rl = readline.createInterface({ input: fs.createReadStream(inp), crlfDelay: Infinity });
let n = 0;
for await (const line of rl) {
  if (!line.trim()) continue;
  const row = JSON.parse(line);
  let res;
  if (mode === 'engine') {
    res = { id: row.id, ...brief(E.evaluate(row.case)) };
  } else {
    const { S, F0, R, R2, bulk } = P.runText(row.text);
    const labs = S.labs.map((l) => ({
      key: l.key,
      value: l.value,
      unit: l.unit,
      v: l.value != null ? E.toDefault(l.key, l.value, l.unit || E.ANALYTES[l.key]?.def) : null,
      hemolysis: !!l.hemolysis, stale: !!l.stale, unverified: !!l.unverified, foreign: !!l.foreign, pretreatment: !!l.pretreatment,
    }));
    const F = {};
    for (const [k, f] of Object.entries(F0 ?? S.F)) F[k] = f.nd ? 'nd' : f.state === 'unknown' && f.explicit ? 'unknown' : f.state + (f.lab ? '*' : '');
    res = {
      id: row.id,
      ext: {
        labs, F, age: S.age, group: S.group, vitals: S.vitals, urineMl: S.urineMl, urineHours: S.urineHours, weightKg: S.weightKg,
        issues: (S.issues || []).map((i) => i.code), suspected: Object.keys(S.suspected || {}), hints: Object.keys(S.hints || {}),
      },
      A: brief(R),
      B: brief(R2),
      bulk,
    };
  }
  out.write(JSON.stringify(res) + '\n');
  n++;
}
out.end();
await new Promise((r) => out.on('finish', r));
console.log(`${mode}: ${n} satır → ${outp}`);
