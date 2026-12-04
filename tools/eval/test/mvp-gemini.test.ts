import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import type { PreparedImage } from '@mathtwin/reader';
import { readProblem } from '@mathtwin/reader';
import { solve } from '@mathtwin/core';
import { gradeWork } from '@mathtwin/work';
import type { GeminiFetch } from '@mathtwin/reader-gemini';
import { assertGeminiImagePath, atomicGeminiJson, authorizeGemini, countGeminiConfidenceSources, createGeminiEvalReaders, GeminiRateLimiter } from '../src/mvp-gemini.js';
import { createSession, sessionReducer } from '../../../apps/mobile/src/flow/sessionReducer.js';

const folders: string[] = [];
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'mathtwin-gemini-test-')); folders.push(root);
  const path = join(root, 'testdata/images-synthetic-hw/example/1.png');
  await mkdir(join(root, 'testdata/images-synthetic-hw/example'), { recursive: true });
  await writeFile(path, 'test fixture');
  return { root, path, cache: join(root, 'cache'), image: { source: path, width: 2, height: 2, pixels: new Uint8ClampedArray(16).fill(255) } satisfies PreparedImage };
}
afterEach(async () => {
  for (const folder of folders.splice(0)) {
    if (!resolve(folder).startsWith(resolve(tmpdir()) + sep + 'mathtwin-gemini-test-')) throw new Error('Unexpected fixture path');
    await rm(folder, { recursive: true, force: true });
  }
});
const key = 'AIza-do-not-persist-this-secret';
const draft = { representation: 'figure', directed: false, vertices: [{ label: 'A', conf: 0 }], edges: [], statedFacts: { vertexCount: null, edgeCount: null, weightUnit: null }, question: null, unreadable: [] };
const response = (value: unknown) => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(value) }] } }] });
const textResponse = response({ lines: [{ text: '1 + 3 = 2', box: [10, 10, 100, 30], region: 'solution', struck: false, alternatives: [] }] });

describe('Gemini evaluation boundary', () => {
  it('requires BOTH explicit confirmation and an environment key', () => {
    expect(() => authorizeGemini(false, key)).toThrow('--confirm');
    expect(() => authorizeGemini(true, undefined)).toThrow('GEMINI_API_KEY');
    expect(authorizeGemini(true, key)).toBe(key);
  });
  it('allows only canonical synthetic/generated image paths', async () => {
    const { root, path } = await fixture();
    await expect(assertGeminiImagePath(root, path)).resolves.toBeUndefined();
    for (const dir of ['testdata/New folder', '.ai/data/real-01', 'mathtwin-real-private', 'testdata/images', 'testdata/images-synthetic-hw/real-01']) {
      const folder = join(root, dir); await mkdir(folder, { recursive: true }); const file = join(folder, '1.png'); await writeFile(file, 'private');
      await expect(assertGeminiImagePath(root, file)).rejects.toThrow();
    }
    const generated = join(root, '.ai/data/generated-dung/generated-01'); await mkdir(generated, { recursive: true }); await writeFile(join(generated, 'bai-1.jpg'), 'generated');
    await expect(assertGeminiImagePath(root, join(generated, 'bai-1.jpg'))).resolves.toBeUndefined();
  });
  it('rejects a junction from the allowlist to real data', async () => {
    const { root } = await fixture(), real = join(root, 'private-real');
    await mkdir(real); await writeFile(join(real, '1.png'), 'private');
    await symlink(real, join(root, 'testdata/images-synthetic-link'), 'junction');
    await expect(assertGeminiImagePath(root, join(root, 'testdata/images-synthetic-link/1.png'))).rejects.toThrow();
  });
  it('persists per-image reads, resumes without another fetch and invalidates changed inputs/config/code', async () => {
    const { root, image, cache } = await fixture();
    const fetch = vi.fn<GeminiFetch>().mockResolvedValue({ status: 200, json: async () => textResponse });
    const base = { root, cache, apiKey: key, revision: 'rev1', rpm: 1_000_000, fetch };
    const reader = await createGeminiEvalReaders(base);
    const first = await reader.text.readLines([image]);
    expect(first.lines[0]?.text).toBe('1 + 3 = 2');
    expect(first.lines[0]?.conf).toBe(0);
    const resumed = await createGeminiEvalReaders(base);
    expect(await resumed.text.readLines([image])).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(resumed.audit).toMatchObject({ requests: 0, cacheHits: 1 });
    expect(countGeminiConfidenceSources(Object.values(resumed.audit.confidenceByImage))).toEqual({ token_logprobs: 0, avg_logprobs: 0, offline_h2: 0, unavailable: 1 });
    await (await createGeminiEvalReaders({ ...base, revision: 'rev2' })).text.readLines([image]);
    await (await createGeminiEvalReaders({ ...base, model: 'gemini-different-flash' })).text.readLines([image]);
    const changed = { ...image, pixels: new Uint8ClampedArray(image.pixels) }; changed.pixels[0] = 1;
    await reader.text.readLines([changed]);
    expect(fetch).toHaveBeenCalledTimes(4);
    const sent = JSON.parse(fetch.mock.calls[0]![1].body).contents[0].parts[1].inlineData;
    expect(sent.mimeType).toBe('image/jpeg'); expect(Buffer.from(sent.data, 'base64').subarray(0, 2)).toEqual(Buffer.from([255, 216]));
    const { readdir } = await import('node:fs/promises');
    for (const file of await readdir(cache)) expect(await readFile(join(cache, file), 'utf8')).not.toContain(key);
    expect(await readFile(join(root, 'reports/.debug/gemini-request-ledger.json'), 'utf8')).not.toContain(key);
  });
  it('passes logprobs to the request and separates enabled/disabled cache entries', async () => {
    const { root, cache, image } = await fixture();
    const raw = textResponse.candidates[0]!.content.parts[0]!.text;
    const fetch = vi.fn<GeminiFetch>().mockImplementation(async (_url, request) => ({ status: 200, json: async () => {
      const config = JSON.parse(request.body).generationConfig;
      return { candidates: [{ ...textResponse.candidates[0], ...(config.responseLogprobs ? {
        logprobsResult: { chosenCandidates: [{ token: raw, logProbability: Math.log(.95) }] },
      } : {}) }] };
    } }));
    const base = { root, cache, apiKey: key, revision: 'same-revision', rpm: 1_000_000, fetch };
    const disabled = await createGeminiEvalReaders(base);
    expect((await disabled.text.readLines([image])).lines[0]?.conf).toBe(0);
    const enabled = await createGeminiEvalReaders({ ...base, responseLogprobs: true });
    expect((await enabled.text.readLines([image])).lines[0]?.conf).toBeCloseTo(.95);
    expect(JSON.parse(fetch.mock.calls[0]![1].body).generationConfig).not.toHaveProperty('responseLogprobs');
    expect(JSON.parse(fetch.mock.calls[1]![1].body).generationConfig.responseLogprobs).toBe(true);
    const resumed = await createGeminiEvalReaders({ ...base, responseLogprobs: true });
    await resumed.text.readLines([image]); await resumed.text.readLines([image]);
    await disabled.text.readLines([image]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(countGeminiConfidenceSources(Object.values(resumed.audit.confidenceByImage))).toEqual({ token_logprobs: 1, avg_logprobs: 0, offline_h2: 0, unavailable: 0 });
  });
  it('counts every confidence source including zeros, excluding problem fields', () => {
    const counts = countGeminiConfidenceSources([{ passes: 1, latencyMs: 0, engine: 'gemini', gemini: { model: 'gemini-test', calls: 1, confidence: [
      { line: 0, source: 'token_logprobs' }, { line: 1, source: 'avg_logprobs' },
      { line: 2, source: 'offline_h2' }, { line: 3, source: 'unavailable' },
      { line: 4, source: 'token_logprobs' }, { line: null, source: 'token_logprobs' },
    ] } }]);
    expect(counts).toEqual({ token_logprobs: 2, avg_logprobs: 1, offline_h2: 1, unavailable: 1 });
    expect(countGeminiConfidenceSources([])).toEqual({ token_logprobs: 0, avg_logprobs: 0, offline_h2: 0, unavailable: 0 });
  });
  it('caches the vision read shared by problem normalization and graph draft', async () => {
    const { root, cache, image } = await fixture();
    const fetch = vi.fn<GeminiFetch>().mockResolvedValue({ status: 200, json: async () => response(draft) });
    const reader = await createGeminiEvalReaders({ root, cache, apiKey: key, revision: 'v', fetch });
    expect((await reader.vision.read([image], 'edges')).draft).toMatchObject(draft);
    await reader.vision.read([image], 'edges');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it('keeps Gemini drafts unsolved until the explicit user confirmation event', async () => {
    const { root, cache, image } = await fixture();
    const fetch = vi.fn<GeminiFetch>().mockResolvedValue({ status: 200, json: async () => response({ ...draft,
      question: { rawText: 'Liệt kê đỉnh và cạnh', format: 'tu_luan', task: { type: 'elements' }, options: [], conf: 1 },
    }) });
    const readers = await createGeminiEvalReaders({ root, cache, apiKey: key, revision: 'v', fetch });
    const outcome = await readProblem([image], { reader: readers.vision, passes: 1 });
    const solver = vi.fn(solve);
    let session = createSession('gemini-confirmation', '2026-12-04');
    session = sessionReducer(session, { type: 'problem_photos', photos: [{ id: 'p', width: image.width, height: image.height, page: 0 }] }, { solve: solver, gradeWork });
    session = sessionReducer(session, { type: 'problem_read_request' }, { solve: solver, gradeWork });
    session = sessionReducer(session, { type: 'problem_read', outcome, ms: 1 }, { solve: solver, gradeWork });
    expect(session.stage).toBe('problem_confirm'); expect(session.solution).toBeUndefined(); expect(solver).not.toHaveBeenCalled();
    expect(JSON.stringify(session)).not.toContain(key);
    expect(outcome.spec).not.toBeNull();
    session = sessionReducer(session, { type: 'spec_confirmed', spec: { ...outcome.spec!, uncertain: [] } }, { solve: solver, gradeWork });
    expect(session.stage).toBe('solution'); expect(solver).toHaveBeenCalledTimes(1);
  });
  it('blocks upload before fetch for a real path or missing provenance', async () => {
    const { root, cache, image } = await fixture();
    const fetch = vi.fn<GeminiFetch>();
    const reader = await createGeminiEvalReaders({ root, cache, apiKey: key, revision: 'v', fetch });
    const path = join(root, 'private.png'); await writeFile(path, 'real');
    await expect(reader.text.readLines([{ ...image, source: path }])).rejects.toThrow();
    const { source: _source, ...withoutSource } = image;
    await expect(reader.text.readLines([withoutSource])).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('does not cache failed uploads; successful earlier images remain reusable', async () => {
    const { root, cache, image } = await fixture();
    const fetch = vi.fn<GeminiFetch>().mockResolvedValueOnce({ status: 200, json: async () => textResponse }).mockResolvedValueOnce({ status: 429, json: async () => ({ error: key }) });
    const reader = await createGeminiEvalReaders({ root, cache, apiKey: key, revision: 'v', fetch, rpm: 1_000_000 });
    await reader.text.readLines([image]);
    const other = { ...image, pixels: new Uint8ClampedArray(16) };
    await expect(reader.text.readLines([other])).rejects.toHaveProperty('code', 'quota');
    await reader.text.readLines([image]);
    expect(fetch).toHaveBeenCalledTimes(2);
    const { readdir } = await import('node:fs/promises'); expect(await readdir(cache)).toHaveLength(1);
  });
});

describe('persistent free-tier rate budget', () => {
  it('spaces calls and counts attempts across limiter instances', async () => {
    const { root } = await fixture(); const ledger = join(root, 'ledger.json');
    let clock = 1_000_000;
    const wait = vi.fn(async (ms: number) => { clock += ms; });
    const rate = new GeminiRateLimiter(ledger, 2, 3, () => clock, wait);
    await rate.acquire(); await rate.acquire();
    expect(wait).toHaveBeenLastCalledWith(30_100, undefined);
    const resumed = new GeminiRateLimiter(ledger, 2, 3, () => clock, wait);
    await resumed.acquire();
    await expect(resumed.acquire()).rejects.toHaveProperty('code', 'quota');
    expect(JSON.parse(await readFile(ledger, 'utf8'))).toHaveLength(3);
    clock += 86_400_001;
    await expect(resumed.acquire()).resolves.toBeUndefined();
  });
  it('refuses a corrupted ledger rather than resetting the quota', async () => {
    const { root } = await fixture(), ledger = join(root, 'ledger.json');
    await atomicGeminiJson(ledger, ['invalid']);
    await expect(new GeminiRateLimiter(ledger).acquire()).rejects.toThrow('hỏng');
  });
  it('cancels a rate wait without counting or starting a request', async () => {
    const { root } = await fixture(), ledger = join(root, 'ledger.json');
    await atomicGeminiJson(ledger, [Date.now()]);
    const controller = new AbortController(); controller.abort();
    await expect(new GeminiRateLimiter(ledger).acquire(controller.signal)).rejects.toBeDefined();
    expect(JSON.parse(await readFile(ledger, 'utf8'))).toHaveLength(1);
  });
});
