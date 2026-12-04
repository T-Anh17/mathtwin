import { readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import * as runtime from 'onnxruntime-web/wasm';
import { createNodeHandwrittenReader } from '@mathtwin/reader-ocr';
import { editDistance } from '@mathtwin/reader';
import { readOcr } from '../../../apps/mobile/src/ocr-runtime.js';

// Opt-in desktop integration check. Uses installed local models only, never downloads.
const { values } = parseArgs({ options: { pages: { type: 'string', default: '3' }, model: { type: 'string', default: 'h' } } });
if (!/^[1-9]\d*$/u.test(values.pages!) || !['h', 'h2'].includes(values.model!)) throw new Error('Usage: eval:h-web -- --pages 3 --model h|h2');
const model = values.model as 'h' | 'h2';
const count = Number(values.pages), root = resolve('.'), modelRoot = join(root, model === 'h2' ? '.models/h2' : '.models/c-hw');
const dataRoot = join(root, 'testdata/images-synthetic-hw');
const names = (await readdir(dataRoot, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort().slice(0, count);
if (names.length !== count) throw new Error('Not enough synthetic pages.');
// Same runtime, adapter, fp16 models, vocabulary and line options as the app worker.
const assets = {
  wasm: fileURLToPath(import.meta.resolve('onnxruntime-web/ort-wasm-simd-threaded.wasm')),
  mjs: import.meta.resolve('onnxruntime-web/ort-wasm-simd-threaded.mjs'),
};
// ORT Web's Node bundle fetches string model paths. Supply local bytes instead;
// inference and WASM settings still go through the production readOcr adapter.
const localRuntime = { ...runtime, InferenceSession: { create: async (model: string) =>
  runtime.InferenceSession.create(new Uint8Array(await readFile(model)), { executionProviders: ['wasm'] }) } } as unknown as Parameters<typeof readOcr>[1];
const rows: { id: string; exact: boolean; nodeMs: number; wasmMs: number; nodeCer: number; wasmCer: number; deltaPoints: number; passed: boolean }[] = [];
const cpu = await createNodeHandwrittenReader({ model }); // verifies all four local SHA-256 values first
try {
  for (const id of names) {
    const folder = join(dataRoot, id);
    const { data, info } = await sharp(join(folder, '1.png')).rotate().toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const image = { pixels: new Uint8ClampedArray(data), width: info.width, height: info.height };
    const reference = (JSON.parse(await readFile(join(folder, 'lines.json'), 'utf8')) as { text: string }[]).map((line) => line.text).join('\n').normalize('NFC');
    const began = performance.now(), node = await cpu.readLines([image]);
    const nodeMs = performance.now() - began, started = performance.now();
    const web = await readOcr({ model, image, models: { detector: join(modelRoot, 'det.onnx'),
      encoder: join(modelRoot, 'encoder_fp16.onnx'), decoder: join(modelRoot, 'decoder_fp16.onnx'),
      config: null, vocabulary: await readFile(join(modelRoot, 'vocab.txt'), 'utf8'), verifyMs: 0 }, passes: 1, threads: 1 }, localRuntime, assets, false);
    const wasmMs = performance.now() - started;
    const nodeText = node.lines.map((line) => line.text).join('\n').normalize('NFC');
    const wasmText = web.linePasses[0]!.lines.map((line) => line.text).join('\n').normalize('NFC');
    const cer = (text: string) => editDistance([...reference], [...text]) / Math.max(1, [...reference].length);
    const nodeCer = cer(nodeText), wasmCer = cer(wasmText), deltaPoints = Math.abs(nodeCer - wasmCer) * 100;
    const exact = nodeText === wasmText;
    rows.push({ id, exact, nodeMs, wasmMs, nodeCer, wasmCer, deltaPoints, passed: exact || deltaPoints <= 1 });
    console.log(`${id}: exact=${exact}; CER delta=${deltaPoints.toFixed(3)} pp; CPU=${(nodeMs / 1000).toFixed(2)} s; WASM=${(wasmMs / 1000).toFixed(2)} s (including sessions)`);
  }
} finally { await cpu.close(); }
await writeFile(join(root, `reports/${model}-web-check.json`), JSON.stringify({ model, engine: 'offline:vietocr-hw-onnx', backend: 'WASM', numThreads: runtime.env.wasm.numThreads,
  crossOriginIsolated: false, rows }, null, 2) + '\n');
if (rows.some((row) => !row.passed)) process.exitCode = 1;
