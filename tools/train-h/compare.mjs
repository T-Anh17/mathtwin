// Opt-in integration measurement, not part of npm test. No network, no text in reports.
// Run npm run build and npm run build:mvp -w @mathtwin/eval first.
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as runtime from 'onnxruntime-node';
import { HandwrittenLineReader, parseHandwrittenVocabulary } from '../../packages/reader-ocr-shared/dist/index.js';
import { editDistance, stripDiacritics } from '../../packages/reader/dist/index.js';
import { alignWorkLines, joinedText, readingText } from '../eval/dist/mvp/tools/eval/src/work-alignment.js';
import { pairWorkLines } from '../eval/dist/mvp/tools/eval/src/pair-data.js';

const here = dirname(fileURLToPath(import.meta.url));
const split = JSON.parse(await readFile(join(here, 'split.json'), 'utf8'));
if (createHash('sha256').update(await readFile(join(here, 'split.json'))).digest('hex') !== '8738356115dad72d24d17d48ede37c297b03b8808f23fbfd0fc571fead7c8577') throw new Error('Frozen validation split changed: STOP');
const root = resolve(process.env.MATHTWIN_TRAIN_ROOT ?? 'D:/work_place/mathtwin-train');
if (!/^D:\\/iu.test(root)) throw new Error('Artifacts must stay on D:');
const args = process.argv.slice(2);
let synthetic = false, fineTuned = false, candidate = join(root, 'export'), outputPath;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--synthetic') synthetic = true;
  else if (args[i] === '--fine-tuned') fineTuned = true;
  else if (args[i] === '--candidate' && args[i + 1]) candidate = resolve(args[++i]);
  else if (args[i] === '--output' && args[i + 1]) outputPath = resolve(args[++i]);
  else throw new Error('Use [--synthetic] [--fine-tuned] [--candidate <D: directory>] [--output <D: JSON>]. Real input stays fixed to split.json.');
}
for (const path of [candidate, outputPath].filter(Boolean)) if (!/^D:\\/iu.test(path)) throw new Error('Artifacts must stay on D:');
const original = join(root, 'original');
const manifest = JSON.parse(await readFile(join(here, '../models/manifest.json'), 'utf8'));
for (const entry of manifest.files.filter((file) => file.model === 'h')) {
  const data = await readFile(join(original, entry.filename));
  if (data.length !== entry.bytes || createHash('sha256').update(data).digest('hex') !== entry.sha256) throw new Error(`Baseline integrity failure: ${entry.filename}`);
}
const vocabularyBytes = await readFile(join(original, 'vocab.txt'));
if (!vocabularyBytes.equals(await readFile(join(candidate, 'vocab.txt')))) throw new Error('Vocabulary changed: STOP');
const vocabulary = parseHandwrittenVocabulary(vocabularyBytes.toString('utf8'));
const ort = {
  createSession: async (model) => {
    console.log(`Loading local ONNX: ${model}`);
    const session = await runtime.InferenceSession.create(model, { executionProviders: ['cpu'], intraOpNumThreads: 2 });
    console.log('Session ready');
    return { inputNames: session.inputNames, outputNames: session.outputNames, run: (feeds) => session.run(feeds), release: () => session.release() };
  },
  tensor: (type, data, dims) => new runtime.Tensor(type, data, dims),
};
const create = (directory) => HandwrittenLineReader.create(ort, { detector: join(original, 'det.onnx'),
  encoder: join(directory, 'encoder_fp16.onnx'), decoder: join(directory, 'decoder_fp16.onnx') }, vocabulary,
  undefined, { ratio: 1.8, gap: 2.5, threshold: .3 });

function metrics(observed, reference) {
  const score = { errors: 0, reference: 0, foldedErrors: 0, foldedReference: 0,
    digitLinesWrong: 0, confidentWrong: 0, confidentLines: 0, alignedGroups: 0, extraObserved: 0, missingTruth: 0 };
  const thresholds = [.5, .6, .7, .8, .85, .9, .95, .97, .99, .995, .999, 1];
  const confidence = thresholds.map((threshold) => ({ threshold, accepted: 0, wrong: 0 }));
  for (const group of alignWorkLines(observed, reference).groups) {
    const truth = reference.filter((line) => group.truth.includes(line.index) && !line.struck && ['solution', 'table'].includes(line.region));
    if (!group.truth.length) score.extraObserved += group.observed.length;
    if (!truth.length) continue;
    const actual = readingText(joinedText(observed, group.observed));
    const expected = readingText(truth.map((line) => line.text).join(' '));
    score.errors += editDistance([...expected], [...actual]); score.reference += [...expected].length;
    score.foldedErrors += editDistance([...stripDiacritics(expected)], [...stripDiacritics(actual)]);
    score.foldedReference += [...stripDiacritics(expected)].length;
    if (!group.observed.length) score.missingTruth += truth.length;
    if (/\d/u.test(expected) && actual.match(/\d+/gu)?.join(',') !== expected.match(/\d+/gu)?.join(',')) score.digitLinesWrong++;
    // Group-level confidence is the minimum: merges are trusted only if all observed lines are trusted.
    const lines = observed.filter((line) => group.observed.includes(line.index));
    if (lines.length) for (const bin of confidence) if (lines.every((line) => line.conf >= bin.threshold)) {
      bin.accepted++; if (actual !== expected) bin.wrong++;
    }
    if (lines.length && lines.every((line) => line.conf >= .85)) {
      score.confidentLines++;
      if (actual !== expected) score.confidentWrong++;
    }
    score.alignedGroups++;
  }
  return { ...score, confidence };
}

async function safeFile(path, allowed) {
  const actual = await realpath(path), base = await realpath(allowed);
  if (!actual.toLowerCase().startsWith(base.toLowerCase() + sep)) throw new Error('Input resolves outside the permitted root');
  return actual;
}

async function inputs() {
  if (synthetic) {
    const directory = resolve(here, '../../testdata/images-synthetic-hw');
    const names = (await readdir(directory, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort().slice(0, 3);
    return Promise.all(names.map(async (id) => ({ id, files: [join(directory, id, '1.png')],
      lines: JSON.parse(await readFile(join(directory, id, 'lines.json'), 'utf8')) })));
  }
  const directory = resolve(split.allowedRoot);
  // Only the frozen six validation IDs can be opened. No fallback into real-pairs*.
  return Promise.all(split.valDev.map(async (id) => {
    const folder = await safeFile(join(directory, id), directory);
    const files = (await readdir(folder)).filter((name) => /^bai-\d+\.(jpg|jpeg|png)$/iu.test(name)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    if (!files.length) throw new Error(`Missing permitted val-dev images: ${id}; no fallback to sealed directories`);
    const paths = await Promise.all(files.map((file) => safeFile(join(folder, file), directory)));
    const lines = JSON.parse(await readFile(await safeFile(join(folder, 'lines.json'), directory), 'utf8'));
    return { id, files: paths, lines };
  }));
}

const cases = await inputs(); // Fail before creating sessions or recording partial CER.
const readers = [await create(original)];
const rows = [];
const output = outputPath ?? join(root, 'logs', synthetic ? 'synthetic-comparison.json' : 'val-comparison.json');
const modelHashes = await Promise.all([original, candidate].map(async (directory) => {
  const entries = await Promise.all(['encoder_fp16.onnx', 'decoder_fp16.onnx', 'vocab.txt'].map(async (name) =>
    [name, createHash('sha256').update(await readFile(join(directory, name))).digest('hex')]));
  return Object.fromEntries(entries);
}));
try {
  readers.push(await create(candidate));
  for (const item of cases) {
    const reference = await pairWorkLines(item.lines, item.files);
    const outputs = [[], []], elapsed = [0, 0];
    const hashes = [];
    for (const [page, file] of item.files.entries()) {
      hashes.push(createHash('sha256').update(await readFile(file)).digest('hex'));
      const { data, info } = await sharp(file).rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const image = { pixels: new Uint8ClampedArray(data), width: info.width, height: info.height };
      for (const [index, reader] of readers.entries()) {
        const start = performance.now();
        const result = await reader.readLines([image]);
        elapsed[index] += performance.now() - start;
        for (const line of result.lines) outputs[index].push({ ...line, page, index: outputs[index].length });
      }
    }
    rows.push({ id: item.id, pages: item.files.length, imageHashes: hashes,
      baseline: { ...metrics(outputs[0], reference), ms: elapsed[0], lines: outputs[0].length },
      exported: { ...metrics(outputs[1], reference), ms: elapsed[1], lines: outputs[1].length },
      exactText: JSON.stringify(outputs[0].map((line) => line.text)) === JSON.stringify(outputs[1].map((line) => line.text)) });
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify({ synthetic, complete: false, rows }, null, 2));
    console.log(`${item.id}: exactText=${rows.at(-1).exactText}; pages=${item.files.length}`);
  }
} finally { await Promise.allSettled(readers.map((reader) => reader.close())); }
const aggregate = (key) => rows.reduce((sum, row) => {
  for (const [name, value] of Object.entries(row[key])) {
    if (name === 'confidence') {
      sum.confidence ??= value.map(({ threshold }) => ({ threshold, accepted: 0, wrong: 0 }));
      value.forEach((bin, i) => { sum.confidence[i].accepted += bin.accepted; sum.confidence[i].wrong += bin.wrong; });
    } else sum[name] = (sum[name] ?? 0) + value;
  }
  return sum;
}, {});
const baseline = aggregate('baseline'), exported = aggregate('exported');
if (!baseline.reference || !exported.reference) throw new Error('No reference characters; cannot claim CER parity');
const deltaPoints = 100 * (exported.errors / exported.reference - baseline.errors / baseline.reference);
const result = { synthetic, fineTuned, modelHashes, complete: true, baseline, exported, deltaPoints,
  equivalent: Math.abs(deltaPoints) <= .3, stopGate: Math.abs(deltaPoints) > 1, rows };
await writeFile(output, JSON.stringify(result, null, 2));
console.log(JSON.stringify({ output, deltaPoints, equivalent: result.equivalent, stopGate: result.stopGate }));
if (result.stopGate && !fineTuned) process.exitCode = 1;
