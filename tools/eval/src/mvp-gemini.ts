import { createHash } from 'node:crypto';
import { mkdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import sharp from 'sharp';
import { GeminiTextReader, GeminiVisionReader, defaultGeminiModel, GeminiReadError } from '@mathtwin/reader-gemini';
import type { ConfidenceSource, GeminiFetch, GeminiOptions } from '@mathtwin/reader-gemini';
import type { PreparedImage, ReadUsage, TextReader, VisionReader } from '@mathtwin/reader';

/** Count work lines only. Problem field evidence has line=null, not an OCR row. */
export function countGeminiConfidenceSources(usages: readonly ReadUsage[]): Record<ConfidenceSource, number> {
  const counts = { token_logprobs: 0, avg_logprobs: 0, offline_h2: 0, unavailable: 0 };
  for (const usage of usages) for (const { line, source } of usage.gemini?.confidence ?? []) {
    if (line !== null) counts[source]++;
  }
  return counts;
}

export async function atomicGeminiJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path + '.tmp', JSON.stringify(value, null, 2) + '\n');
  await rename(path + '.tmp', path);
}
export function authorizeGemini(confirm: boolean, key: string | undefined): string {
  if (!confirm) throw new Error('Gọi Gemini thật cần --confirm.');
  if (!key?.trim()) throw new Error('Cần đặt GEMINI_API_KEY trong môi trường.');
  return key.trim();
}
const within = (path: string, parent: string) => { const part = relative(parent, path); return part === '' || !part.startsWith('..') && !part.startsWith(sep) && !/^[A-Za-z]:/u.test(part); };
/** Resolve junctions/symlinks before allowlisting. An arbitrary --dir or a
 * generated meta.json does not grant permission to upload a real photograph. */
export async function assertGeminiImagePath(root: string, path: string): Promise<void> {
  const actual = await realpath(path), canonicalRoot = await realpath(root);
  if (!within(actual, canonicalRoot)) throw new Error('Gemini chỉ được đọc ảnh tổng hợp trong repo.');
  const rel = relative(canonicalRoot, actual).replaceAll('\\', '/');
  if (/(?:^|\/)(?:mathtwin-real-[^/]*|real[^/]*|New folder)(?:\/|$)/iu.test(rel)
    || !/^(?:testdata\/images-synthetic[^/]*\/|\.ai\/data\/generated-dung\/)/u.test(rel)) throw new Error('Gemini chỉ được đọc ảnh tổng hợp/AI sinh đã cho phép.');
}

export interface GeminiEvalOptions {
  root: string; cache: string; apiKey: string; model?: string;
  rpm?: number; dailyLimit?: number; maxImageSide?: number; responseLogprobs?: boolean;
  /** SHA-256 of reader/evaluator source used to invalidate old OCR. */
  revision: string;
  offlineH2?: TextReader;
  fetch?: GeminiFetch;
}

/** Sequential calls, persisted rolling quota accounting (stricter than a daily
 * reset). The file is shared across runs/models; no key or request is persisted. */
export class GeminiRateLimiter {
  constructor(private readonly ledger: string, private readonly rpm = 1, private readonly dailyLimit = 20,
    private readonly now = Date.now, private readonly wait: (ms: number, signal?: AbortSignal) => Promise<void> = async (ms, signal) => { await delay(ms, undefined, { ...(signal ? { signal } : {}) }); }) {
    if (!Number.isInteger(rpm) || rpm < 1 || !Number.isInteger(dailyLimit) || dailyLimit < 1) throw new Error('Giới hạn lượt gọi phải là số nguyên dương.');
  }
  async acquire(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    let times: number[] = [];
    try {
      const saved: unknown = JSON.parse(await readFile(this.ledger, 'utf8'));
      if (!Array.isArray(saved) || !saved.every((time) => typeof time === 'number' && Number.isFinite(time))) throw new Error('Sổ lượt gọi Gemini hỏng.');
      times = saved as number[];
    } catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error; }
    times = times.filter((time) => time > this.now() - 86_400_000);
    if (times.length >= this.dailyLimit) throw new GeminiReadError('quota');
    const last = times.at(-1);
    if (last !== undefined) await this.wait(Math.max(0, last + Math.ceil(60_000 / this.rpm) + 100 - this.now()), signal);
    signal?.throwIfAborted();
    times.push(this.now());
    // Count attempts before sending, including requests interrupted after upload.
    await atomicGeminiJson(this.ledger, times);
  }
}

export async function createGeminiEvalReaders(options: GeminiEvalOptions): Promise<{ text: TextReader; vision: VisionReader; audit: { requests: number; cacheHits: number; confidenceByImage: Record<string, ReadUsage> } }> {
  const audit = { requests: 0, cacheHits: 0, confidenceByImage: {} as Record<string, ReadUsage> };
  const limiter = new GeminiRateLimiter(join(options.root, 'reports/.debug/gemini-request-ledger.json'), options.rpm, options.dailyLimit);
  const model = options.model ?? defaultGeminiModel;
  const config = { model, maxImageSide: options.maxImageSide ?? 1600, responseLogprobs: options.responseLogprobs ?? false,
    revision: options.revision, h2: options.offlineH2?.engine ?? null };
  const deps: GeminiOptions = {
    apiKey: options.apiKey, model, maxImageSide: config.maxImageSide, responseLogprobs: config.responseLogprobs,
    runtime: { now: () => performance.now(), controller: () => new AbortController(), schedule: (action, ms) => {
      const timer = setTimeout(action, ms); return () => clearTimeout(timer);
    } },
    // Rate wait happens outside the reader deadline via the cache wrapper below.
    fetch: async (url, request) => { audit.requests++; return (options.fetch ?? fetch)(url, request); },
    encodeJpeg: async (image) => (await sharp(Buffer.from(image.pixels), { raw: { width: image.width, height: image.height, channels: 4 } })
      .flatten({ background: '#ffffff' }).jpeg({ quality: 90 }).toBuffer()).toString('base64'),
    ...(options.offlineH2 ? { offlineH2: options.offlineH2 } : {}),
  };
  const text = new GeminiTextReader(deps), vision = new GeminiVisionReader(deps);
  async function cached<T extends { usage: ReadUsage }>(images: PreparedImage[], kind: string, action: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    // Validate source paths at the last boundary, including every resumed crop.
    for (const image of images) {
      if (!image.source) throw new Error('Ảnh đo Gemini phải có đường dẫn nguồn đã cho phép.');
      await assertGeminiImagePath(options.root, image.source);
    }
    const hash = createHash('sha256').update(JSON.stringify({ config, kind }));
    for (const image of images) hash.update(JSON.stringify([image.width, image.height])).update(image.pixels);
    const id = `${kind}-${hash.digest('hex')}`, path = join(options.cache, `${id}.json`);
    const track = (result: T): T => {
      if (kind === 'text') audit.confidenceByImage[id] = result.usage;
      return result;
    };
    try { const result = JSON.parse(await readFile(path, 'utf8')) as T; audit.cacheHits++; return track(result); }
    catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error; }
    await limiter.acquire(signal);
    const result = await action();
    // Client validation has already removed response echoes of credentials.
    await atomicGeminiJson(path, result);
    return track(result);
  }
  return {
    audit,
    text: { engine: 'gemini', wholePage: true, readLines: (images, signal, readOptions) => cached(images, 'text', () => text.readLines(images, signal, readOptions), signal) },
    vision: { engine: 'gemini', read: (images, pass, signal) => cached(images, pass, () => vision.read(images, pass, signal), signal) },
  };
}
