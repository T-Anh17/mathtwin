import type { PreparedImage, ReadUsage, TextReader } from '@mathtwin/reader';
import { normalizeCharConfidence } from '@mathtwin/reader';
import { detectTextLines } from './detection.js';
import { checkAbort, OcrError } from './errors.js';
import { detectorSize, imageTensor, normalizedRotatedBox, rotatedLineTensor, validateImage } from './image.js';
import { dispose, output } from './recognition.js';
import type { HandwrittenLineOptions, HandwrittenModels, OcrTextLine, OrtLike, OrtSession, OrtTensor, RotatedTextLine } from './types.js';

/** A single space is a token. Only the final empty newline is discarded. */
export function parseHandwrittenVocabulary(text: string): string[] {
  const vocabulary = text.replace(/\r/g, '').split('\n');
  if (vocabulary.at(-1) === '' && vocabulary.length > 1) vocabulary.pop();
  if (vocabulary.length < 4 || vocabulary.some((token) => token.length === 0)) throw new OcrError('invalid_output');
  return vocabulary;
}

const MAX_DECODER_STEPS = 128;
/** Vocabulary slots 0..2 are <pad>, <sos> and <eos>: never text. */
const FIRST_TEXT_TOKEN = 3;

function softmax(values: Float32Array): Float64Array {
  let maximum = -Infinity;
  for (const value of values) { if (!Number.isFinite(value)) throw new OcrError('invalid_output'); maximum = Math.max(maximum, value); }
  const result = new Float64Array(values.length); let sum = 0;
  for (let i = 0; i < values.length; i++) { result[i] = Math.exp(values[i]! - maximum); sum += result[i]!; }
  if (!Number.isFinite(sum) || sum === 0) throw new OcrError('invalid_output');
  for (let i = 0; i < result.length; i++) result[i] = result[i]! / sum;
  return result;
}

function logits(tensor: OrtTensor | undefined, count: number): Float32Array {
  if (!tensor || tensor.type !== 'float32' || !(tensor.data instanceof Float32Array) || tensor.dims.length < 1 || tensor.dims.at(-1) !== count
    || tensor.data.length < count || tensor.data.length % count !== 0) throw new OcrError('invalid_output');
  return tensor.data.slice(tensor.data.length - count);
}

function alternatives(chars: readonly string[], choices: readonly { char: string; probability: number }[][], probabilities: readonly number[]): string[] {
  const weakest = probabilities.indexOf(Math.min(...probabilities));
  if (weakest < 0) return [];
  return [...new Set((choices[weakest] ?? []).map(({ char }) => chars.map((value, index) => index === weakest ? char : value).join('').normalize('NFC')))].filter((text) => text !== chars.join('').normalize('NFC')).slice(0, 3);
}

async function recognizeHandwrittenLine(ort: OrtLike, encoder: OrtSession, decoder: OrtSession, input: OrtTensor, vocabulary: readonly string[], signal?: AbortSignal): Promise<Omit<OcrTextLine, 'box'>> {
  const chars: string[] = [], confidence: number[] = [], choices: { char: string; probability: number }[][] = [], ids = [1];
  let encoded: Record<string, OrtTensor> = {};
  try {
    checkAbort(signal); encoded = await encoder.run({ image: input }); checkAbort(signal);
    const memory = output(encoded, 'memory');
    for (let step = 0; step < MAX_DECODER_STEPS; step++) {
      checkAbort(signal);
      const tokens = ort.tensor('int64', BigInt64Array.from(ids, BigInt), [ids.length, 1]); let decoded: Record<string, OrtTensor> = {};
      try {
        decoded = await decoder.run({ tokens, memory }); checkAbort(signal);
        const probabilities = softmax(logits(decoded.logits, vocabulary.length));
        const ranked = Array.from(probabilities, (probability, id) => ({ id, probability })).sort((a, b) => b.probability - a.probability || a.id - b.id), best = ranked[0]!;
        if (best.id === 2) {
          const text = chars.join('').normalize('NFC');
          return { text, conf: confidence.length ? Math.min(...confidence) : best.probability, charConf: normalizeCharConfidence(chars.join(''), confidence)!, logProbs: confidence.map(Math.log), alternatives: alternatives(chars, choices, confidence) };
        }
        const char = best.id < FIRST_TEXT_TOKEN ? undefined : vocabulary[best.id];
        if (char === undefined) {
          const text = chars.join('').normalize('NFC');
          return { text, conf: 0, charConf: normalizeCharConfidence(chars.join(''), confidence)!, logProbs: confidence.map(Math.log), alternatives: alternatives(chars, choices, confidence), truncated: true, truncationReason: 'invalid_output' };
        }
        chars.push(char); confidence.push(best.probability); choices.push(ranked.slice(1).flatMap((entry) => entry.id < FIRST_TEXT_TOKEN || vocabulary[entry.id] === undefined ? [] : [{ char: vocabulary[entry.id]!, probability: entry.probability }])); ids.push(best.id);
      } finally { dispose([tokens, ...Object.values(decoded)]); }
    }
    const text = chars.join('').normalize('NFC');
    return { text, conf: 0, charConf: normalizeCharConfidence(chars.join(''), confidence)!, logProbs: confidence.map(Math.log), alternatives: alternatives(chars, choices, confidence), truncated: true, truncationReason: 'decode_limit' };
  } finally { dispose([input, ...Object.values(encoded)]); }
}

export class HandwrittenLineReader implements TextReader {
  readonly engine = 'offline:vietocr-hw-onnx';
  readonly wholePage = true;
  private busy = false;
  private closed = false;
  private constructor(private readonly ort: OrtLike, private readonly sessions: readonly [OrtSession, OrtSession, OrtSession], private readonly vocabulary: readonly string[], private readonly options: HandwrittenLineOptions) {}

  static async create(ort: OrtLike, models: HandwrittenModels, vocabulary: readonly string[], signal?: AbortSignal, options: HandwrittenLineOptions = {}): Promise<HandwrittenLineReader> {
    if (!vocabulary.length || vocabulary.some((token) => typeof token !== 'string')) throw new OcrError('invalid_output');
    const sessions: OrtSession[] = [];
    try {
      for (const model of [models.detector, models.encoder, models.decoder]) { checkAbort(signal); sessions.push(await ort.createSession(model)); }
      checkAbort(signal);
      const [detector, encoder, decoder] = sessions;
      if (!detector || !encoder || !decoder || detector.inputNames.length !== 1 || detector.outputNames.length !== 1 || !encoder.inputNames.includes('image') || !encoder.outputNames.includes('memory') || !decoder.inputNames.includes('tokens') || !decoder.inputNames.includes('memory') || !decoder.outputNames.includes('logits')) throw new OcrError('invalid_output');
      return new HandwrittenLineReader(ort, [detector, encoder, decoder], [...vocabulary], { ...options });
    } catch (error) { await Promise.allSettled(sessions.map((session) => session.release())); throw error; }
  }

  async readLines(images: PreparedImage[], signal?: AbortSignal): Promise<{ lines: OcrTextLine[]; usage: ReadUsage }> {
    checkAbort(signal); if (this.busy) throw new OcrError('busy'); if (this.closed) throw new OcrError('read_failed'); this.busy = true;
    const started = performance.now(), lines: OcrTextLine[] = [], lineMs: number[] = []; let detectionMs = 0, recognitionMs = 0;
    try {
      for (const image of images) {
        checkAbort(signal); validateImage(image); const [detector, encoder, decoder] = this.sessions, detectionStarted = performance.now(), size = detectorSize(image);
        const input = this.ort.tensor('float32', imageTensor(image, [0, 0, image.width, image.height], size.width, size.height, true), [1, 3, size.height, size.width]); let detected: Record<string, OrtTensor> = {}; let rows: RotatedTextLine[];
        try { detected = await detector.run({ [detector.inputNames[0]!]: input }); checkAbort(signal); rows = detectTextLines(output(detected, detector.outputNames[0]), image.width, image.height, this.options); }
        finally { dispose([input, ...Object.values(detected)]); }
        detectionMs += performance.now() - detectionStarted;
        for (const row of rows) {
          checkAbort(signal); const recognitionStarted = performance.now(), sampled = rotatedLineTensor(image, row), tensor = this.ort.tensor('float32', sampled.data, [1, 3, 32, sampled.width]);
          const line = await recognizeHandwrittenLine(this.ort, encoder, decoder, tensor, this.vocabulary, signal); checkAbort(signal);
          const elapsed = performance.now() - recognitionStarted; recognitionMs += elapsed; lineMs.push(elapsed);
          if (line.text.trim() || line.truncated) lines.push({ ...line, box: normalizedRotatedBox(row, image) });
        }
      }
      return { lines, usage: { engine: this.engine, passes: 1, latencyMs: performance.now() - started, detectionMs, recognitionMs, lineMs, lineCount: lines.length } };
    } catch (error) { checkAbort(signal); if (error instanceof OcrError) throw error; throw new OcrError('read_failed'); }
    finally { this.busy = false; }
  }

  async close(): Promise<void> {
    if (this.busy) throw new OcrError('busy'); if (this.closed) return; this.closed = true;
    const results = await Promise.allSettled(this.sessions.map((session) => session.release())); if (results.some((result) => result.status === 'rejected')) throw new OcrError('read_failed');
  }
}
