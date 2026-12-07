import { ReadDraftSchema, resizeImage } from '@mathtwin/reader';
import type { PreparedImage, ReadDraft, ReadUsage, TextLine, TextReader, TextReadOptions, VisionReader } from '@mathtwin/reader';
import { BoxSchema, problemInstruction, problemResponseSchema, TextPageSchema, textInstruction, textResponseSchema } from './schema.js';
import { fieldSpans, jsonValueSpans, logprobEvidence, offlineEvidence, record, unknownConfidence } from './confidence.js';
import type { ConfidenceEvidence } from './confidence.js';
import { geminiMessages } from './messages.vi.js';
export type { ConfidenceSource, ConfidenceEvidence } from './confidence.js';

export const defaultGeminiModel = 'gemini-3.5-flash-lite';
export type GeminiErrorCode = 'offline' | 'auth' | 'quota' | 'server' | 'timeout' | 'bad_response' | 'blocked' | 'logprobs_unsupported';
export class GeminiReadError extends Error {
  constructor(readonly code: GeminiErrorCode) { super(geminiMessages[code]); this.name = 'GeminiReadError'; }
}
export class GeminiCancelledError extends Error {
  constructor() { super(geminiMessages.cancelled); this.name = 'AbortError'; }
}
export interface GeminiRequest {
  method: 'POST'; headers: Record<string, string>; body: string; signal: AbortSignal;
  redirect: 'error';
}
export type GeminiFetch = (url: string, request: GeminiRequest) => Promise<{ status: number; json(): Promise<unknown> }>;
/** Platform boundary: the package itself uses no Node, canvas, fetch globals,
 * timers, performance, or AbortController constructors. */
export interface GeminiRuntime {
  now(): number;
  schedule(action: () => void, ms: number): () => void;
  controller(): { signal: AbortSignal; abort(): void };
}
export interface GeminiOptions {
  apiKey: string; fetch: GeminiFetch; runtime: GeminiRuntime;
  /** Encode the supplied (already resized) RGBA image as JPEG, returning base64. */
  encodeJpeg(image: PreparedImage): Promise<string>;
  model?: string; timeoutMs?: number; maxImageSide?: number; maxOutputTokens?: number;
  /** Opt in only for a model/API combination verified to support this field. */
  responseLogprobs?: boolean;
  /** Must be h2 on these same images, with boxes in 0–1000 coordinates. */
  offlineH2?: TextReader;
}
interface Generation {
  raw: string; candidate: Record<string, unknown>; usage: ReadUsage;
}
export class GeminiClient {
  readonly model: string;
  private readonly key: string;
  constructor(private readonly options: GeminiOptions) {
    this.key = options.apiKey.trim();
    this.model = options.model ?? defaultGeminiModel;
    if (!this.key || !/^[A-Za-z0-9._-]+$/.test(this.key)) throw new GeminiReadError('auth');
    if (!/^gemini-[a-z0-9.-]+$/.test(this.model) || this.model.includes(this.key)) throw new GeminiReadError('bad_response');
    if (!Number.isFinite(options.timeoutMs ?? 60_000) || (options.timeoutMs ?? 60_000) <= 0
      || !Number.isSafeInteger(options.maxOutputTokens ?? 8192) || (options.maxOutputTokens ?? 8192) < 1) throw new GeminiReadError('bad_response');
  }
  assertSafePayload(value: unknown): void {
    if (JSON.stringify(value).includes(this.key)) throw new GeminiReadError('bad_response');
  }
  async generate(images: PreparedImage[], instruction: string, schema: unknown, signal?: AbortSignal): Promise<Generation> {
    if (signal?.aborted) throw new GeminiCancelledError();
    const { runtime } = this.options, started = runtime.now(), controller = runtime.controller();
    let timedOut = false, cancelTimer = () => {}, onAbort = () => {};
    // Race even encoders/fetch implementations which ignore the supplied signal.
    const cancelled = new Promise<never>((_resolve, reject) => {
      onAbort = () => { controller.abort(); reject(new GeminiCancelledError()); };
      signal?.addEventListener('abort', onAbort, { once: true });
      cancelTimer = runtime.schedule(() => { timedOut = true; controller.abort(); reject(new GeminiReadError('timeout')); }, this.options.timeoutMs ?? 60_000);
    });
    const action = async (): Promise<Generation> => {
      if (!images.length) throw new GeminiReadError('bad_response');
      const sentImages: NonNullable<ReadUsage['sentImages']> = [];
      const parts: unknown[] = [{ text: instruction }];
      for (const image of images) {
        const scaled = resizeImage(image, this.options.maxImageSide ?? 1600);
        const data = await this.options.encodeJpeg(scaled);
        if (controller.signal.aborted) throw new GeminiCancelledError();
        if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new GeminiReadError('bad_response');
        parts.push({ inlineData: { mimeType: 'image/jpeg', data } });
        sentImages.push({ originalWidth: image.width, originalHeight: image.height, width: scaled.width, height: scaled.height,
          maxImageSide: this.options.maxImageSide ?? 1600 });
      }
      let response: Awaited<ReturnType<GeminiFetch>>;
      try {
        response = await this.options.fetch(`https://generativelanguage.googleapis.com/v1beta/models/${this.model}:generateContent`, {
          method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': this.key }, redirect: 'error', signal: controller.signal,
          body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: {
            responseMimeType: 'application/json', responseSchema: schema, temperature: 0, candidateCount: 1,
            maxOutputTokens: this.options.maxOutputTokens ?? 8192,
            ...(this.options.responseLogprobs ? { responseLogprobs: true } : {}),
          } }),
        });
      } catch { throw new GeminiReadError('offline'); }
      if (response.status === 401 || response.status === 403) throw new GeminiReadError('auth');
      if (response.status === 429) throw new GeminiReadError('quota');
      if (response.status >= 500) throw new GeminiReadError('server');
      if (response.status === 400) {
        const error = record(record(await response.json()).error);
        if (Array.isArray(error.details) && error.details.some((detail) => ['API_KEY_INVALID', 'API_KEY_EXPIRED', 'API_KEY_SERVICE_BLOCKED'].includes(String(record(detail).reason)))) throw new GeminiReadError('auth');
        // Classify only an explicit API statement about unsupported logprobs.
        // A generic INVALID_ARGUMENT/400 is not evidence of model support.
        if (this.options.responseLogprobs && typeof error.message === 'string'
          && /(?:response_?logprobs|logprobs|log probabilities)(?:\s+(?:is|are))?\s+(?:not supported|unsupported|not available|unavailable)|does not support\s+(?:response_?logprobs|logprobs|log probabilities)/iu.test(error.message)) throw new GeminiReadError('logprobs_unsupported');
        throw new GeminiReadError('bad_response');
      }
      if (response.status < 200 || response.status >= 300) throw new GeminiReadError('bad_response');
      const envelope = record(await response.json());
      // Never return a server echo containing the credential, even as OCR text.
      if (JSON.stringify(envelope).includes(this.key)) throw new GeminiReadError('bad_response');
      const feedback = record(envelope.promptFeedback);
      if (typeof feedback.blockReason === 'string' && feedback.blockReason !== 'BLOCK_REASON_UNSPECIFIED') throw new GeminiReadError('blocked');
      if (!Array.isArray(envelope.candidates) || envelope.candidates.length !== 1) throw new GeminiReadError('bad_response');
      const candidate = record(envelope.candidates[0]), finish = candidate.finishReason;
      if (['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'RECITATION', 'SPII', 'IMAGE_SAFETY'].includes(String(finish))
        || Array.isArray(candidate.safetyRatings) && candidate.safetyRatings.some((rating) => record(rating).blocked === true)) throw new GeminiReadError('blocked');
      if (finish !== 'STOP') throw new GeminiReadError('bad_response');
      const content = record(candidate.content);
      if (!Array.isArray(content.parts)) throw new GeminiReadError('bad_response');
      const raw = content.parts.filter((part) => record(part).thought !== true).map((part) => {
        if (typeof record(part).text !== 'string') throw new GeminiReadError('bad_response');
        return record(part).text as string;
      }).join('');
      if (!raw.trim()) throw new GeminiReadError('bad_response');
      return { raw, candidate, usage: { passes: 1, latencyMs: Math.max(0, runtime.now() - started), engine: 'gemini',
        sentImages, finish_reason: ['STOP'], gemini: { model: this.model, confidence: [], calls: 1 } } };
    };
    try { return await Promise.race([action(), cancelled]); }
    catch (error) {
      if (signal?.aborted) throw new GeminiCancelledError();
      if (timedOut) throw new GeminiReadError('timeout');
      if (error instanceof GeminiReadError) throw error;
      throw new GeminiReadError('bad_response');
    } finally { cancelTimer(); signal?.removeEventListener('abort', onAbort); }
  }
}

const unavailable = (): ConfidenceEvidence => ({ source: 'unavailable', conf: unknownConfidence });
/** Optional local corroboration shares the remaining page budget and cannot
 * keep a cancelled online read alive if its implementation ignores signals. */
async function boundedOffline(reader: TextReader, images: PreparedImage[], options: GeminiOptions, remaining: number, signal?: AbortSignal) {
  if (signal?.aborted) throw new GeminiCancelledError();
  if (remaining <= 0) throw new GeminiReadError('timeout');
  const controller = options.runtime.controller();
  let cancel = () => {}, abort = () => {};
  const stopped = new Promise<never>((_resolve, reject) => {
    abort = () => { controller.abort(); reject(new GeminiCancelledError()); };
    signal?.addEventListener('abort', abort, { once: true });
    cancel = options.runtime.schedule(() => { controller.abort(); reject(new GeminiReadError('timeout')); }, remaining);
  });
  try { return await Promise.race([reader.readLines(images, controller.signal), stopped]); }
  finally { cancel(); signal?.removeEventListener('abort', abort); }
}
export class GeminiTextReader implements TextReader {
  readonly engine = 'gemini';
  readonly wholePage = true;
  private readonly client: GeminiClient;
  constructor(private readonly options: GeminiOptions) { this.client = new GeminiClient(options); }
  async readLines(images: PreparedImage[], signal?: AbortSignal, _options?: TextReadOptions) {
    if (images.length !== 1) throw new GeminiReadError('bad_response');
    const started = this.options.runtime.now();
    const generated = await this.client.generate(images, textInstruction, textResponseSchema, signal);
    let lines: TextLine[];
    try { lines = TextPageSchema.parse(JSON.parse(generated.raw)).lines.map((line) => ({ ...line, text: line.text.normalize('NFC'), conf: 0, regionConf: 0 })); }
    catch { throw new GeminiReadError('bad_response'); }
    this.client.assertSafePayload(lines);
    const spans = fieldSpans(generated.raw, 'text'), regions = fieldSpans(generated.raw, 'region');
    const textEvidence = lines.map((_, i) => spans[i] ? logprobEvidence(generated.candidate, generated.raw, spans[i]) : undefined);
    let offline: (ConfidenceEvidence | undefined)[] = [];
    if (this.options.offlineH2 && textEvidence.some((evidence) => !evidence)) {
      try { offline = offlineEvidence(lines, (await boundedOffline(this.options.offlineH2, images, this.options,
        (this.options.timeoutMs ?? 60_000) - (this.options.runtime.now() - started), signal)).lines); }
      catch { if (signal?.aborted) throw new GeminiCancelledError(); }
    }
    if (signal?.aborted) throw new GeminiCancelledError();
    const confidence = lines.map((_, i) => textEvidence[i] ?? offline[i] ?? unavailable());
    lines = lines.map((line, i) => ({ ...line, conf: confidence[i]!.conf,
      regionConf: (regions[i] ? logprobEvidence(generated.candidate, generated.raw, regions[i]) : undefined)?.conf ?? 0 }));
    return { lines, usage: { ...generated.usage, latencyMs: Math.max(0, this.options.runtime.now() - started), lineCount: lines.length,
      gemini: { model: this.client.model, calls: 1, confidence: confidence.map(({ source }, line) => ({ line, source })) } } };
  }
}

export class GeminiVisionReader implements VisionReader {
  readonly engine = 'gemini';
  private readonly client: GeminiClient;
  constructor(options: GeminiOptions) { this.client = new GeminiClient(options); }
  async read(images: PreparedImage[], pass: 'edges' | 'neighbors', signal?: AbortSignal) {
    const generated = await this.client.generate(images, `${problemInstruction} Lượt đọc: ${pass}.`, problemResponseSchema, signal);
    let draft: ReadDraft;
    try {
      draft = ReadDraftSchema.parse(JSON.parse(generated.raw));
      for (const vertex of draft.vertices) if (vertex.box) BoxSchema.parse(vertex.box);
    } catch { throw new GeminiReadError('bad_response'); }
    this.client.assertSafePayload(draft);
    const spans = jsonValueSpans(generated.raw);
    const evidence = (path: string): ConfidenceEvidence => {
      const span = spans.get(path);
      return (span ? logprobEvidence(generated.candidate, generated.raw, span) : undefined) ?? unavailable();
    };
    const confidence: NonNullable<ReadUsage['gemini']>['confidence'] = [];
    const measured = (paths: string[]): number => {
      const values = paths.map(evidence);
      confidence.push(...values.map(({ source }) => ({ line: null, source })));
      return Math.min(...values.map(({ conf }) => conf));
    };
    // Override EVERY model-authored score, including optional endpoint/weight
    // scores; leaving one would allow self-reported certainty to escape review.
    draft.vertices.forEach((vertex, i) => { vertex.conf = measured([`/vertices/${i}/label`]); });
    draft.edges.forEach((edge, i) => {
      edge.uConf = measured([`/edges/${i}/u`]);
      edge.vConf = measured([`/edges/${i}/v`]);
      edge.wConf = measured([`/edges/${i}/w`]);
      // Edge existence/name is independent of its numeric weight.
      edge.conf = Math.min(edge.uConf, edge.vConf, measured([`/edges/${i}/name`]));
    });
    if (draft.question) {
      draft.question.conf = measured(['/question/rawText', '/question/format', '/question/task']);
      draft.question.options.forEach((option, i) => {
        option.conf = measured(['id', 'text', 'check'].map((field) => `/question/options/${i}/${field}`));
      });
    }
    return { draft, usage: { ...generated.usage, gemini: { model: this.client.model, calls: 1, confidence } } };
  }
}

export interface OnlineFirstOptions {
  online: TextReader; offline: TextReader;
  state(): { enabled: boolean; hasKey: boolean; connected: boolean };
}
/** One page at a time. A failed page does not change routing for later pages. */
export class OnlineFirstReader implements TextReader {
  readonly engine = 'online-first';
  readonly wholePage = true;
  constructor(private readonly options: OnlineFirstOptions) {}
  async readLines(images: PreparedImage[], signal?: AbortSignal, options?: TextReadOptions) {
    if (signal?.aborted) throw new GeminiCancelledError();
    const state = this.options.state();
    if (state.enabled && state.hasKey && state.connected) {
      try { return await this.options.online.readLines(images, signal, options); }
      catch (error) {
        if (signal?.aborted || error instanceof GeminiCancelledError) throw new GeminiCancelledError();
        if (!(error instanceof GeminiReadError)) throw error;
        const result = await this.options.offline.readLines(images, signal, options);
        return { ...result, usage: { ...result.usage, fallbackReason: error.code } };
      }
    }
    return this.options.offline.readLines(images, signal, options);
  }
}
