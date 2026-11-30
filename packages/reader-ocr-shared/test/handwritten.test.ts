import { expect, it, vi } from 'vitest';
import { HandwrittenLineReader, detectTextLines, normalizedRotatedBox, rotatedLineTensor } from '../src/index.js';
import type { OrtLike, OrtSession, OrtTensor } from '../src/index.js';
import type { PreparedImage } from '@mathtwin/reader';

const image: PreparedImage = { width: 40, height: 40, pixels: new Uint8ClampedArray(40 * 40 * 4).fill(255) };
for (let index = 3; index < image.pixels.length; index += 4) image.pixels[index] = 255;
const makeTensor = (data: Float32Array | BigInt64Array, dims: readonly number[]): OrtTensor => ({ type: data instanceof Float32Array ? 'float32' : 'int64', data, dims, dispose: vi.fn() });
const map = (): OrtTensor => { const data = new Float32Array(10 * 10); for (let y = 2; y < 5; y++) for (let x = 1; x < 8; x++) data[y * 10 + x] = .9; return makeTensor(data, [1, 1, 10, 10]); };
const probabilityMap = (width: number, height: number, rectangles: readonly [number, number, number, number][]): OrtTensor => {
  const data = new Float32Array(width * height);
  for (const [left, top, right, bottom] of rectangles) for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) data[y * width + x] = .9;
  return makeTensor(data, [1, 1, height, width]);
};

function runtime(options: { noEos?: boolean; nan?: boolean; eosFirst?: boolean; invalidToken?: boolean; token?: string } = {}): OrtLike {
  let next = 0;
  const session = (inputNames: string[], outputNames: string[], run: OrtSession['run']): OrtSession => ({ inputNames, outputNames, run, release: vi.fn(async () => {}) });
  const sessions = [
    session(['image'], ['map'], async () => ({ map: map() })),
    session(['image'], ['memory'], async () => ({ memory: makeTensor(Float32Array.of(0), [1, 1, 1]) })),
    session(['tokens', 'memory'], ['logits'], async (feeds) => {
      const ids = feeds.tokens?.data as BigInt64Array;
      const values = options.nan ? Float32Array.of(NaN, 0, 0, 0, 0) : options.eosFirst ? Float32Array.of(-4, -4, 4, -4, -4)
        : options.invalidToken ? Float32Array.of(4, -4, -4, -4, -4) : options.noEos || ids.length === 1 ? Float32Array.of(-4, -4, -4, 4, 1) : Float32Array.of(-4, -4, 4, -4, -4);
      return { logits: makeTensor(values, [1, 5]) };
    }),
  ];
  return { createSession: async () => sessions[next++]!, tensor: (type, data, dims) => makeTensor(data, dims) };
}

it('detects and reads an H line without inventing a region, using raw logits and an enclosing normalized box', async () => {
  const reader = await HandwrittenLineReader.create(runtime(), { detector: 'd', encoder: 'e', decoder: 'x' }, ['<pad>', '<sos>', '<eos>', 'A', ' ']);
  const result = await reader.readLines([image]);
  expect(result.lines).toHaveLength(1); expect(result.lines[0]).toMatchObject({ text: 'A', alternatives: [' '] }); expect(result.lines[0]?.region).toBeUndefined();
  expect(result.lines[0]!.conf).toBeGreaterThan(.9); expect(result.lines[0]!.box?.every((value) => value >= 0 && value <= 1000)).toBe(true);
  expect(result.usage).toMatchObject({ engine: 'offline:vietocr-hw-onnx', lineCount: 1 }); await reader.close();
});
it('marks a decoder limit uncertain and rejects invalid logits instead of returning confident text', async () => {
  const limited = await HandwrittenLineReader.create(runtime({ noEos: true }), { detector: 'd', encoder: 'e', decoder: 'x' }, ['<pad>', '<sos>', '<eos>', 'A', ' ']);
  const lines = await limited.readLines([image]); expect(lines.lines[0]).toMatchObject({ conf: 0, truncated: true, truncationReason: 'decode_limit' }); await limited.close();
  const invalid = await HandwrittenLineReader.create(runtime({ nan: true }), { detector: 'd', encoder: 'e', decoder: 'x' }, ['<pad>', '<sos>', '<eos>', 'A', ' ']);
  await expect(invalid.readLines([image])).rejects.toMatchObject({ code: 'invalid_output' }); await invalid.close();
});
it('rejects concurrent reads and reads after close', async () => {
  const reader = await HandwrittenLineReader.create(runtime(), { detector: 'd', encoder: 'e', decoder: 'x' }, ['<pad>', '<sos>', '<eos>', 'A', ' ']);
  const first = reader.readLines([image]);
  await expect(reader.readLines([image])).rejects.toMatchObject({ code: 'busy' });
  await first; await reader.close();
  await expect(reader.readLines([image])).rejects.toMatchObject({ code: 'read_failed' });
});
it('keeps sloped rows ordered and samples rotated RGB at 32px with an explicit width limit', () => {
  const rows = detectTextLines(map(), 100, 100, { ratio: 1.8, gap: 2.5, threshold: .3 }); expect(rows).toHaveLength(1);
  const sampled = rotatedLineTensor(image, { left: -4, right: 80, top: 0, bottom: 8, angle: .1 }, 64); expect(sampled.width).toBe(64); expect(sampled.data).toHaveLength(3 * 32 * 64);
});

it('detects separate and merged reading rows, including sloped rows and labels', () => {
  const separated = probabilityMap(100, 60, [[5, 5, 38, 12], [45, 7, 82, 14], [5, 24, 84, 31], [5, 43, 10, 49]]);
  const rows = detectTextLines(separated, 100, 60);
  expect(rows).toHaveLength(3);
  expect(rows.map((row) => (row.top + row.bottom) / 2)).toEqual([...rows.map((row) => (row.top + row.bottom) / 2)].sort((a, b) => a - b));
  expect(rows[0]!.right - rows[0]!.left).toBeGreaterThan(60); // two fragments on one row merge
  expect(rows[2]!.right - rows[2]!.left).toBeLessThan(25); // a one-character label stays separate
  const sloped = new Float32Array(100 * 60);
  for (const angle of [3, -8]) for (let x = 5; x < 90; x++) {
    const y = Math.round((angle === 3 ? 14 : 43) + Math.tan(angle * Math.PI / 180) * (x - 45));
    for (let dy = -2; dy <= 2; dy++) sloped[(y + dy) * 100 + x] = .9;
  }
  const tilted = detectTextLines(makeTensor(sloped, [1, 1, 60, 100]), 100, 60);
  expect(tilted).toHaveLength(2);
  const angles = tilted.map((row) => row.angle * 180 / Math.PI);
  expect(angles.some((angle) => Math.abs(angle - 3) <= 1.5)).toBe(true);
  expect(angles.some((angle) => Math.abs(angle + 8) <= 1.5)).toBe(true);
  expect(detectTextLines(probabilityMap(10, 10, []), 10, 10)).toEqual([]);
  expect(() => detectTextLines(makeTensor(Float32Array.of(NaN), [1, 1, 1, 1]), 1, 1)).toThrowError(expect.objectContaining({ code: 'invalid_output' }));
  expect(() => detectTextLines(makeTensor(new Float32Array(3), [1, 1, 2, 2]), 2, 2)).toThrowError(expect.objectContaining({ code: 'invalid_output' }));
});

it('drops empty decoder output and marks reserved or invalid tokens uncertain without leaking control text', async () => {
  const vocab = ['<pad>', '<sos>', '<eos>', 'A\u0301', ' '];
  const empty = await HandwrittenLineReader.create(runtime({ eosFirst: true }), { detector: 'd', encoder: 'e', decoder: 'x' }, vocab);
  expect((await empty.readLines([image])).lines).toEqual([]); await empty.close();
  const reserved = await HandwrittenLineReader.create(runtime({ invalidToken: true }), { detector: 'd', encoder: 'e', decoder: 'x' }, vocab);
  expect((await reserved.readLines([image])).lines).toEqual([expect.objectContaining({ text: '', conf: 0, truncated: true, truncationReason: 'invalid_output' })]); await reserved.close();
  for (const options of [{ noEos: true }]) {
    const reader = await HandwrittenLineReader.create(runtime(options), { detector: 'd', encoder: 'e', decoder: 'x' }, vocab);
    const line = (await reader.readLines([image])).lines[0]!;
    expect(line).toMatchObject({ conf: 0, truncated: true }); expect(line.text).not.toMatch(/<pad>|<sos>/u); await reader.close();
  }
});

it('samples rotated RGB without channel reversal, clamping edges and width bounds', () => {
  const patterned: PreparedImage = { width: 8, height: 8, pixels: new Uint8ClampedArray(8 * 8 * 4) };
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const offset = (y * 8 + x) * 4; patterned.pixels[offset] = x * 30; patterned.pixels[offset + 1] = y * 30; patterned.pixels[offset + 2] = 240; patterned.pixels[offset + 3] = 255; }
  for (const angle of [0, 8 * Math.PI / 180]) {
    const sampled = rotatedLineTensor(patterned, { left: -2, right: 10, top: -1, bottom: 7, angle }, 48);
    expect(sampled.width).toBe(48); expect(sampled.data[0]).toBeLessThan(sampled.data[32 * 48 * 2]!); // R is not B
    expect(sampled.data.every(Number.isFinite)).toBe(true);
  }
  expect(rotatedLineTensor(patterned, { left: 1, right: 2, top: 1, bottom: 20, angle: 0 }, 48).width).toBe(32);
  expect(rotatedLineTensor(patterned, { left: 0, right: 1000, top: 0, bottom: 1, angle: 0 }, 48).width).toBe(48);
});

it('normalizes rotated bounds inside the page in conventional box order', () => {
  const box = normalizedRotatedBox({ left: -10, right: 80, top: -5, bottom: 30, angle: .2 }, image);
  expect(box).toEqual(expect.arrayContaining([expect.any(Number), expect.any(Number)]));
  expect(box.every((value) => value >= 0 && value <= 1000)).toBe(true);
  expect(box[0]).toBeLessThanOrEqual(box[2]); expect(box[1]).toBeLessThanOrEqual(box[3]);
});

/** Detector returns two rows; the decoder walks `script` token ids. Every tensor handed out is counted. */
function scripted(script: readonly number[], vocabularySize: number, hook: (event: 'encode' | 'decode', call: number) => void = () => {}) {
  const tensors: OrtTensor[] = [], track = (data: Float32Array | BigInt64Array, dims: readonly number[]): OrtTensor => { const tensor = makeTensor(data, dims); tensors.push(tensor); return tensor; };
  const releases: ReturnType<typeof vi.fn>[] = []; let next = 0, encodes = 0, decodes = 0;
  const session = (inputNames: string[], outputNames: string[], run: OrtSession['run']): OrtSession => { const release = vi.fn(async () => {}); releases.push(release); return { inputNames, outputNames, run, release }; };
  const rowMap = (): OrtTensor => { const data = new Float32Array(20 * 20); for (const top of [2, 12]) for (let y = top; y < top + 4; y++) for (let x = 2; x < 18; x++) data[y * 20 + x] = .9; return track(data, [1, 1, 20, 20]); };
  const sessions = [
    session(['image'], ['map'], async () => ({ map: rowMap() })),
    session(['image'], ['memory'], async () => { hook('encode', ++encodes); return { memory: track(Float32Array.of(0), [1, 1, 1]) }; }),
    session(['tokens', 'memory'], ['logits'], async (feeds) => {
      hook('decode', ++decodes);
      const step = (feeds.tokens?.data as BigInt64Array).length - 1, values = new Float32Array(vocabularySize).fill(-6);
      values[script[step] ?? 2] = 4; values[3] = Math.max(values[3]!, 0); values[4] = Math.max(values[4]!, 0.5);
      return { logits: track(values, [1, vocabularySize]) };
    }),
  ];
  const ort: OrtLike = { createSession: async () => sessions[next++]!, tensor: (_type, data, dims) => track(data as Float32Array | BigInt64Array, dims) };
  return { ort, tensors, releases };
}
const models = { detector: 'd', encoder: 'e', decoder: 'x' };
const twoRows: PreparedImage = { width: 60, height: 60, pixels: new Uint8ClampedArray(60 * 60 * 4).fill(255) };

it('keeps one confidence per NFC character, keeps the space token and offers only different readings', async () => {
  const fake = scripted([3, 4, 5], 6);
  const reader = await HandwrittenLineReader.create(fake.ort, models, ['<pad>', '<sos>', '<eos>', 'A', ' ', '5']);
  const { lines, usage } = await reader.readLines([twoRows]);
  expect(lines).toHaveLength(2); expect(usage.lineCount).toBe(2); expect(usage.lineMs).toHaveLength(2);
  for (const line of lines) {
    expect(line.text).toBe('A 5'); expect(line.charConf).toHaveLength(3); expect(line.conf).toBeCloseTo(Math.min(...line.charConf!), 6);
    expect(line.alternatives.length).toBeLessThanOrEqual(3); expect(line.alternatives).not.toContain(line.text);
  }
  expect(lines[0]!.box![1]).toBeLessThan(lines[1]!.box![1]);
  await reader.close();
  expect(fake.tensors.every((tensor) => vi.mocked(tensor.dispose).mock.calls.length === 1)).toBe(true);
  expect(fake.releases.every((release) => release.mock.calls.length === 1)).toBe(true);
});
it.each(['between lines', 'between decoder steps'] as const)('stops on abort %s, frees every tensor and stays usable', async (when) => {
  const controller = new AbortController();
  const fake = scripted([3, 4, 5, 3, 4, 5], 6, (event, call) => {
    if (when === 'between lines' ? event === 'encode' && call === 2 : event === 'decode' && call === 2) controller.abort();
  });
  const reader = await HandwrittenLineReader.create(fake.ort, models, ['<pad>', '<sos>', '<eos>', 'A', ' ', '5']);
  await expect(reader.readLines([twoRows], controller.signal)).rejects.toMatchObject({ code: 'aborted' });
  expect(fake.tensors.length).toBeGreaterThan(0);
  expect(fake.tensors.every((tensor) => vi.mocked(tensor.dispose).mock.calls.length === 1)).toBe(true);
  await expect(reader.readLines([twoRows], controller.signal)).rejects.toMatchObject({ code: 'aborted' });
  expect((await reader.readLines([twoRows])).lines).toHaveLength(2);
  await reader.close();
});
