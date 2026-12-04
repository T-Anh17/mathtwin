// 8.2 only. Local images/text never leave this machine. No model training.
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as runtime from 'onnxruntime-node';
import { HandwrittenLineReader, detectTextLines, normalizedRotatedBox, parseHandwrittenVocabulary, rotatedLineTensor } from '../../packages/reader-ocr-shared/dist/index.js';
import { alignWorkLines } from '../eval/dist/mvp/tools/eval/src/work-alignment.js';
import { pairWorkLines } from '../eval/dist/mvp/tools/eval/src/pair-data.js';
import { ALIGNMENT_POLICY, DATA_SEED, alignmentDecision, assertSplit, assertTrainId, cleanText } from './src/data-policy.ts';

if (process.argv.length !== 2) throw new Error('No input overrides: sources are fixed to the reviewed allowlists');
const here = dirname(fileURLToPath(import.meta.url)), repo = resolve(here, '../..');
const trainRoot = resolve(process.env.MATHTWIN_TRAIN_ROOT ?? 'D:/work_place/mathtwin-train');
if (trainRoot.toLowerCase() !== resolve('D:/work_place/mathtwin-train').toLowerCase()) throw new Error('Use the approved training root');
const output = join(trainRoot, 'data', 'lo-8.2'), original = join(trainRoot, 'original');
const splitBytes = await readFile(join(here, 'split.json'));
const split = JSON.parse(splitBytes.toString('utf8')); assertSplit(split);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
async function safe(path, base) {
  const [actual, root] = await Promise.all([realpath(path), realpath(base)]);
  if (!actual.toLowerCase().startsWith(root.toLowerCase() + sep)) throw new Error('Input escaped its permitted root');
  return actual;
}
// The base directories themselves must not redirect to another dataset.
for (const base of [split.allowedRoot, join(repo, '.ai/data/generated-dung'), join(repo, 'testdata/work-text/dev'), original]) {
  if ((await realpath(base)).toLowerCase() !== resolve(base).toLowerCase()) throw new Error('Dataset root is redirected');
}
const models = JSON.parse(await readFile(join(repo, 'tools/models/manifest.json'), 'utf8'));
for (const file of models.files.filter((entry) => entry.model === 'h')) {
  const bytes = await readFile(await safe(join(original, file.filename), original));
  if (bytes.length !== file.bytes || hash(bytes) !== file.sha256) throw new Error('Baseline model integrity failure');
}
const vocabulary = parseHandwrittenVocabulary(await readFile(join(original, 'vocab.txt'), 'utf8'));
const options = { ratio: 1.8, gap: 2.5, threshold: .3 };
await mkdir(join(output, 'raw'), { recursive: true });
if ((await realpath(output)).toLowerCase() !== resolve(output).toLowerCase()) throw new Error('Output is redirected');
let image, rows, captured;
const ort = {
  tensor: (type, data, dims) => new runtime.Tensor(type, data, dims),
  createSession: async (model) => {
    const session = await runtime.InferenceSession.create(model, { executionProviders: ['cpu'], intraOpNumThreads: 2 });
    return { inputNames: session.inputNames, outputNames: session.outputNames, release: () => session.release(), run: async (feeds) => {
      // Capture the exact tensor passed by the production reader, before disposal.
      if (model.endsWith('encoder_fp16.onnx')) captured.push({ data: feeds.image.data.slice(), width: feeds.image.dims[3] });
      const outputs = await session.run(feeds);
      if (model.endsWith('det.onnx')) rows = detectTextLines(outputs[session.outputNames[0]], image.width, image.height, options);
      return outputs;
    } };
  },
};
const reader = await HandwrittenLineReader.create(ort, { detector: join(original, 'det.onnx'), encoder: join(original, 'encoder_fp16.onnx'), decoder: join(original, 'decoder_fp16.onnx') }, vocabulary, undefined, options);
const generatedBase = join(repo, '.ai/data/generated-dung');
const generatedIds = (await readdir(generatedBase, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
if (generatedIds.length !== 38 || generatedIds.some((id) => !/^generated-\d{2}$/u.test(id))) throw new Error('Expected exactly 38 permitted generated pairs');
const cases = [...split.trainDev.map((id) => ({ id, source: 'real', base: split.allowedRoot })),
  ...generatedIds.map((id) => ({ id, source: 'generated', base: generatedBase }))];
const pages = [], corpus = [];
try {
  for (const item of cases) {
    if (item.source === 'real') assertTrainId(item.id);
    const folder = await safe(join(item.base, item.id), item.base);
    if (folder.toLowerCase() !== resolve(item.base, item.id).toLowerCase()) throw new Error('Pair folder redirects to another pair');
    const names = (await readdir(folder)).filter((name) => /^bai-\d+\.(png|jpe?g)$/iu.test(name)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    if (!names.length) throw new Error(`Missing permitted images: ${item.id}`);
    const files = await Promise.all(names.map((name) => safe(join(folder, name), folder)));
    const reference = await pairWorkLines(JSON.parse(await readFile(await safe(join(folder, 'lines.json'), folder), 'utf8')), files);
    if (item.source === 'real') for (const line of reference) if (!line.struck && ['solution', 'table'].includes(line.region) && line.text.trim()) {
      corpus.push({ text: cleanText(line.text), origin: 'real', pair: item.id, truth: [line.index] });
    }
    for (const [page, file] of files.entries()) {
      const key = `${item.id}-p${page}`, imageHash = hash(await readFile(file));
      const cacheFile = join(output, 'raw', `${key}.json`);
      let cached;
      try { cached = JSON.parse(await readFile(cacheFile, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (cached) {
        if (cached.imageHash !== imageHash || cached.splitHash !== hash(splitBytes) || JSON.stringify(cached.policy) !== JSON.stringify(ALIGNMENT_POLICY)) throw new Error('Stale page cache; use a fresh reviewed output directory');
        for (const crop of cached.accepted) {
          const expected = reference.filter((line) => crop.truth.includes(line.index));
          if (crop.pair !== item.id || crop.source !== item.source || crop.page !== page || expected.some((line) => line.page !== page || line.struck || !['solution', 'table'].includes(line.region))
            || expected.length !== crop.truth.length || cleanText(expected.map((line) => line.text).join(' ')) !== crop.text
            || hash(await readFile(await safe(join(output, crop.image), join(output, 'raw')))) !== crop.imageHash) throw new Error('Cached crop/label integrity failure');
        }
        pages.push(cached); console.log(`${key}: resumed ${cached.accepted.length} crops`); continue;
      }
      const { data, info } = await sharp(file).rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      image = { pixels: new Uint8ClampedArray(data), width: info.width, height: info.height }; captured = []; rows = [];
      const read = await reader.readLines([image]);
      if (rows.length !== captured.length) throw new Error('Reader crop count differs from detector');
      const observed = read.lines.map((line, index) => ({ ...line, page, index }));
      const truth = reference.filter((line) => line.page === page);
      const accepted = [], rejected = [], matchedTruth = new Set();
      for (const group of alignWorkLines(observed, truth).groups) {
        const reason = alignmentDecision(observed, truth, group);
        if (reason) { rejected.push({ ...group, reason }); continue; }
        const line = observed.find((entry) => entry.index === group.observed[0]);
        const matches = rows.map((row, index) => ({ box: normalizedRotatedBox(row, image), index }))
          .filter((row) => JSON.stringify(row.box) === JSON.stringify(line.box));
        if (matches.length !== 1) { rejected.push({ ...group, reason: 'ambiguous-crop' }); continue; }
        const rowIndex = matches[0].index, tensor = captured[rowIndex];
        if (tensor.width > ALIGNMENT_POLICY.maxWidth) { rejected.push({ ...group, reason: 'width' }); continue; }
        // Independent call proves the crop is the exported production sampler's output.
        const sampled = rotatedLineTensor(image, rows[rowIndex]);
        if (sampled.width !== tensor.width || hash(Buffer.from(sampled.data.buffer)) !== hash(Buffer.from(tensor.data.buffer))) throw new Error('Crop differs from reader input');
        const pixels = Buffer.alloc(tensor.width * 32 * 3);
        for (let y = 0; y < 32; y++) for (let x = 0; x < tensor.width; x++) for (let c = 0; c < 3; c++) pixels[(y * tensor.width + x) * 3 + c] = Math.round(tensor.data[c * 32 * tensor.width + y * tensor.width + x] * 255);
        const name = `${key}-r${rowIndex}.png`, cropPath = join(output, 'raw', name);
        await sharp(pixels, { raw: { width: tensor.width, height: 32, channels: 3 } }).png().toFile(cropPath);
        const text = cleanText(truth.filter((entry) => group.truth.includes(entry.index)).map((entry) => entry.text).join(' '));
        accepted.push({ id: `${key}-r${rowIndex}`, source: item.source, pair: item.id, page, truth: group.truth, text,
          image: `raw/${name}`, imageHash: hash(await readFile(cropPath)), box: line.box, width: tensor.width, tensorHash: hash(Buffer.from(tensor.data.buffer)) });
        for (const index of group.truth) matchedTruth.add(index);
      }
      const solutionTruth = truth.filter((line) => !line.struck && ['solution', 'table'].includes(line.region));
      const record = { source: item.source, pair: item.id, page, imageHash, splitHash: hash(splitBytes), policy: ALIGNMENT_POLICY,
        detected: rows.length, solutionTruth: solutionTruth.length, acceptedTruth: solutionTruth.filter((line) => matchedTruth.has(line.index)).length, accepted, rejected };
      await writeFile(cacheFile, JSON.stringify(record, null, 2)); pages.push(record);
      console.log(`${key}: ${accepted.length} accepted; ${record.acceptedTruth}/${record.solutionTruth} solution truth fragments`);
    }
  }
} finally { await reader.close(); }
// Only the dev subtree is enumerated. Never traverse testdata/work-text as a whole.
const devRoot = join(repo, 'testdata/work-text/dev');
const devIds = (await readdir(devRoot, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const seen = new Set(corpus.map((entry) => entry.text));
for (const id of devIds) {
  // lines.json contains deliberate OCR corruption. Use the authoritative claim.raw,
  // not the noisy observation, so synthetic targets do not teach those corruptions.
  const work = JSON.parse(await readFile(await safe(join(devRoot, id, 'work.json'), devRoot), 'utf8'));
  for (const claim of work.claims) if (typeof claim.raw === 'string') {
    const text = cleanText(claim.raw);
    if (text && !seen.has(text)) { seen.add(text); corpus.push({ text, origin: 'work-text-dev', fixture: id, step: claim.step }); }
  }
}
// This shared JSON is filtered immediately; no other textbook rows are inspected or emitted.
const sgkDev = [1, 2, 4, 5, 6, 8, 11, 13, 15, 16, 17, 19, 20, 21, 22, 24, 26, 27, 29, 31, 33, 34, 36, 37, 39];
const sgkPath = 'C:/Users/arthur.anh/Documents/Codex/2026-11-18/b-n-l-gi-o-vi/outputs/handwriting-prompts/labels.json';
const sgk = JSON.parse(await readFile(sgkPath, 'utf8')).filter((row) => sgkDev.includes(row.bai_id));
if (new Set(sgk.map((row) => row.bai_id)).size !== sgkDev.length) throw new Error('Missing SGK dev sources');
for (const row of sgk) for (const fragment of row.solution_part.split('\n')) {
  const text = cleanText(fragment);
  if (text) corpus.push({ text, origin: 'sgk-dev', textbook: row.bai_id });
}
await writeFile(join(output, 'corpus.jsonl'), corpus.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
await writeFile(join(output, 'crops.jsonl'), pages.flatMap((page) => page.accepted).map((entry) => JSON.stringify(entry)).join('\n') + '\n');
await writeFile(join(output, 'crop-summary.json'), JSON.stringify({ complete: true, seed: DATA_SEED, splitHash: hash(splitBytes), policy: ALIGNMENT_POLICY,
  corpusEntries: corpus.length, devFixtures: devIds.length, sgkDev,
  sources: Object.fromEntries(['real', 'generated'].map((source) => {
    const selected = pages.filter((page) => page.source === source), reasons = {};
    for (const page of selected) for (const rejected of page.rejected) reasons[rejected.reason] = (reasons[rejected.reason] ?? 0) + 1;
    return [source, { pairs: new Set(selected.map((page) => page.pair)).size, pages: selected.length,
      detected: selected.reduce((n, page) => n + page.detected, 0), solutionTruth: selected.reduce((n, page) => n + page.solutionTruth, 0),
      acceptedTruth: selected.reduce((n, page) => n + page.acceptedTruth, 0), crops: selected.reduce((n, page) => n + page.accepted.length, 0), reasons }];
  })) }, null, 2));
console.log('Crops/corpus complete; validation data was not opened. Stop before fine-tuning.');
