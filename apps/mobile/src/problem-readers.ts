import type { PreparedImage, TextReadOptions, TextReader } from '@mathtwin/reader';
import type { Readers } from './flow/reading.js';
import type { FigureDraftRunner } from './flow/reading.js';
import type { MobilePlugin } from './contracts.js';
import { Benchmark, engineFor } from './benchmark.js';
import { decodeImage } from './images.js';
import { mobile, transport } from './native.js';
import { workerRunner } from './figure-suggest.js';
import { defaultWorkLineStripConfig } from '@mathtwin/reader-llamacpp-shared';
import { runLocalOcr } from './ocr.js';
import { preferredHandwritingModel } from './handwriting-model.js';

function encode(image: PreparedImage): string {
  const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
  const ctx = canvas.getContext('2d'); if (!ctx) throw { code: 'image_invalid' };
  ctx.putImageData(new ImageData(new Uint8ClampedArray(image.pixels), image.width, image.height), 0, 0);
  const data = canvas.toDataURL('image/png'); canvas.width = 0; canvas.height = 0; return data;
}

/** Reuses B's guarded local transport, readProblem/shared parser, cancellation and server lifecycle. */
export function nativeProblemReaders(): Readers {
  const benchmark = new Benchmark(mobile, transport, decodeImage, undefined, runLocalOcr);
  return createProblemReaders(benchmark, mobile, encode, workerRunner);
}

export function createProblemReaders(benchmark: Pick<Benchmark, 'run'>, lifecycle: Pick<MobilePlugin, 'setBenchmarkState'> & Partial<Pick<MobilePlugin, 'models'>>,
  encodeImage: (image: PreparedImage) => string, figure: FigureDraftRunner): Readers {
  let leases = 0;
  const activity = async (running: boolean) => {
    if (running) {
      if (leases++ === 0) {
        try { await lifecycle.setBenchmarkState({ running: true, backgroundIdleMinutes: 5 }); }
        catch (error) { leases--; throw error; }
      }
    } else if (leases > 0 && --leases === 0) await lifecycle.setBenchmarkState({ running: false, backgroundIdleMinutes: 5 });
  };
  const run = async (images: PreparedImage[], mode: 'graph' | 'lines', signal = new AbortController().signal, textOptions?: TextReadOptions) => {
    if (images.length !== 1) throw { code: 'image_invalid' };
    signal.throwIfAborted();
    await activity(true);
    try {
      const result = await benchmark.run({ id: 'problem', dataUrl: encodeImage(images[0]!), imageSource: 'gallery' },
        { model: 'b', passes: 1, mode, threads: 4, minRamGb: 6, allowLowRam: false, backgroundIdleMinutes: 5,
          ...(mode === 'lines' ? { maxImageSide: defaultWorkLineStripConfig.maxLongEdge, maxTokens: 3072, readTimeout: 600_000 } : {}) }, signal, textOptions);
      if (result.errorCode) throw { code: result.errorCode };
      return result;
    } finally { await activity(false); }
  };
  let selected: 'h' | 'h2' = 'h';
  const text: TextReader = { get engine() { return engineFor(selected); }, wholePage: true, readLines: async (images, signal = new AbortController().signal) => {
    if (images.length !== 1) throw { code: 'image_invalid' };
    signal.throwIfAborted();
    const models = lifecycle.models ? (await lifecycle.models()).models : undefined;
    selected = models ? preferredHandwritingModel(models) : 'h';
    signal.throwIfAborted();
    const image = { id: 'work', dataUrl: encodeImage(images[0]!), imageSource: 'gallery' as const };
    const read = () => benchmark.run(image,
      { model: selected, passes: 1, mode: 'lines', threads: 4, minRamGb: 1, allowLowRam: false, backgroundIdleMinutes: 5 }, signal);
    let result = await read();
    // A stale ready marker can be invalidated by full native verification. Only missing/corrupt
    // weights permit fallback; cancellation, OOM and inference failures retain their own cause.
    if (selected === 'h2' && ['checksum', 'model_missing'].includes(result.errorCode ?? '')
      && models?.some((model) => model.model === 'h' && model.ready)) {
      signal.throwIfAborted(); selected = 'h'; result = await read();
    }
    if (result.errorCode) throw { code: result.errorCode };
    if (!result.linePasses?.[0]) throw { code: 'read_failed' };
    return result.linePasses[0];
  } };
  return { text, problem: async (images, signal) => {
    const result = await run(images, 'graph', signal);
    if (!result.outcome) throw { code: 'read_failed' };
    // B's shared parser returns original pixels; the editor/crops use normalized 0..1000.
    const image = images[0]!;
    for (const draft of result.outcome.drafts) for (const vertex of draft.vertices) {
      if (vertex.box) vertex.box = [vertex.box[0] * 1000 / image.width, vertex.box[1] * 1000 / image.height,
        vertex.box[2] * 1000 / image.width, vertex.box[3] * 1000 / image.height];
    }
    const variant = result.memory?.cpuVariant;
    if (variant) result.outcome.usage.engine += `:${variant}`;
    return result.outcome;
  }, activity, workActivity: (running) => lifecycle.setBenchmarkState({ running, backgroundIdleMinutes: 5 }), figure: async (image, signal) => {
    signal.throwIfAborted(); await activity(true);
    try { return await figure(image, signal); } finally { await activity(false); }
  } };
}
