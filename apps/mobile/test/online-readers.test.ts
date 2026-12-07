import { afterEach, expect, it, vi } from 'vitest';
import type { PreparedImage, ReadDraft, TextReader } from '@mathtwin/reader';
import { vocabularyOf } from '@mathtwin/work';
import type { ProblemSpec } from '@mathtwin/core';
import { GeminiCancelledError } from '@mathtwin/reader-gemini';
import { OnlineAccess, memoryOnlineStore, nativeOnlineStore } from '../src/online-access.js';
import { withOnlineReaders } from '../src/online-readers.js';
import { previewReaders } from '../src/preview-readers.js';
import { readWorkPages } from '../src/flow/work-reading.js';
import { readProblemPages } from '../src/flow/reading.js';
import { createMemoryStorage } from '../src/storage/memory.js';
import { createSession, sessionReducer } from '../src/flow/sessionReducer.js';

const key = 'AIza-test-credential-secret';
const image: PreparedImage = { width: 120, height: 100, pixels: new Uint8ClampedArray(120 * 100 * 4).fill(255) };
const line = { text: 'Bậc A bằng 1', box: [10, 500, 900, 600] as [number, number, number, number],
  region: 'solution' as const, struck: false, alternatives: [] as string[] };
const spec: ProblemSpec = { graph: { directed: false, vertices: [{ id: 'A', label: 'A' }, { id: 'B', label: 'B' }],
  edges: [{ id: 'e1', u: 'A', v: 'B' }] }, task: { type: 'degree', vertices: ['A'] }, questionFormat: 'tu_luan' };
const draft: ReadDraft = { representation: 'figure', directed: false,
  vertices: [{ label: 'A', conf: 1 }, { label: 'B', conf: 1 }],
  edges: [{ u: 'A', v: 'B', w: 3, name: null, conf: 1, wAlternatives: [] }],
  statedFacts: { vertexCount: 2, edgeCount: 1, weightUnit: null },
  question: { rawText: 'Tính bậc A', format: 'tu_luan', task: { type: 'degree', vertices: ['A'] }, conf: 1, options: [] }, unreadable: [] };
const envelope = (data: unknown) => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(data) }] } }] });
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
async function setup(request = vi.fn<typeof fetch>().mockImplementation(async () => response(envelope({ lines: [line] }))), h2 = false) {
  const access = new OnlineAccess(memoryOnlineStore(), true, request);
  await access.saveKey(key, true);
  const offline: TextReader = { engine: h2 ? 'h2' : 'h', wholePage: true, readLines: vi.fn(async () => ({
    lines: [{ ...line, conf: .7, regionConf: 1 }], usage: { engine: h2 ? 'h2' : 'h', passes: 1, latencyMs: 0 },
  })) };
  const readers = withOnlineReaders({ ...previewReaders(), text: offline }, access, async () => '/9j/2Q==', async () => h2);
  return { access, request, offline, readers };
}
afterEach(() => vi.useRealTimers());

it('persists only through the dedicated native store; masks snapshots and requires consent before online use', async () => {
  let stored = { apiKey: '', enabled: false, consent: false };
  const plugin = { readOnlineConfig: vi.fn(async () => ({ ...stored })), writeOnlineConfig: vi.fn(async (config: typeof stored) => { stored = { ...config }; }) };
  const request = vi.fn<typeof fetch>();
  const access = new OnlineAccess(nativeOnlineStore(plugin), true, request);
  const listener = vi.fn(), unsubscribe = access.subscribe(listener);
  await access.saveKey(key);
  expect(access.reason()).toBe('consent'); expect(access.snapshot()).toMatchObject({ maskedKey: 'AIza…ret', enabled: false });
  await access.setEnabled(true); expect(access.available()).toBe(false);
  await access.setEnabled(true, true); expect(access.available()).toBe(true);
  expect(JSON.stringify(access.snapshot())).not.toContain(key);
  const restored = new OnlineAccess(nativeOnlineStore(plugin), true, request); await restored.load();
  expect(restored.available()).toBe(true);
  await restored.setEnabled(false); expect(restored.reason()).toBe('disabled');
  await restored.removeKey(); expect(stored).toEqual({ apiKey: '', enabled: false, consent: true });
  expect(listener).toHaveBeenCalled(); unsubscribe(); expect(request).not.toHaveBeenCalled();
});

it('keeps web preview keys in memory only and sanitizes storage failures', async () => {
  const { access } = await setup();
  const fresh = new OnlineAccess(memoryOnlineStore(), true); await fresh.load(); expect(fresh.reason()).toBe('no_key');
  const store = { read: vi.fn(async () => { throw new Error(key); }), write: vi.fn(async () => { throw new Error(key); }) };
  const broken = new OnlineAccess(store, true);
  await broken.load(); expect(broken.snapshot().storageError).toBe(true); expect(broken.available()).toBe(false);
  await expect(broken.saveKey(key, true)).rejects.toThrow('secure_storage');
  expect(JSON.stringify(broken.snapshot())).not.toContain(key); expect(JSON.stringify(access)).not.toContain(key);
});

it('retries encrypted storage after either read or write failure', async () => {
  const backing = memoryOnlineStore();
  const store = { read: vi.fn(backing.read).mockRejectedValueOnce(new Error('secure_storage')),
    write: vi.fn(backing.write).mockRejectedValueOnce(new Error('secure_storage')) };
  const access = new OnlineAccess(store, true);
  await access.load(); expect(access.snapshot().storageError).toBe(true);
  await access.load(); expect(access.snapshot().storageError).toBe(false);
  await expect(access.saveKey(key, true)).rejects.toThrow('secure_storage');
  expect(access.snapshot().storageError).toBe(true);
  await access.load(); expect(access.snapshot().storageError).toBe(false);
  await access.saveKey(key, true); expect(access.available()).toBe(true);
});

it.each(['no_key', 'disabled', 'consent', 'offline'] as const)('routes directly offline for %s without network requests', async (reason) => {
  const { access, readers, request } = await setup();
  if (reason === 'no_key') await access.removeKey();
  if (reason === 'disabled') await access.setEnabled(false);
  if (reason === 'offline') access.setConnected(false);
  if (reason === 'consent') {
    const unapproved = new OnlineAccess(memoryOnlineStore(), true, request); await unapproved.saveKey(key);
    const unapprovedReaders = withOnlineReaders(previewReaders(), unapproved, async () => '/9j/2Q==');
    expect((await unapprovedReaders.text.readLines([image])).usage.routingReason).toBe('consent');
  } else expect((await readers.text.readLines([image])).usage.routingReason).toBe(reason);
  expect(request).not.toHaveBeenCalled();
});

it.each([[200, undefined], [401, 'auth'], [429, 'quota'], [500, 'server']] as const)('checks a stored key safely over GET: %s', async (status, code) => {
  const request = vi.fn<typeof fetch>().mockResolvedValue(response({ message: key }, status));
  const { access } = await setup(request);
  if (code) await expect(access.checkKey()).rejects.toMatchObject({ code }); else await access.checkKey();
  const [url, init] = request.mock.calls[0]!;
  expect(String(url)).not.toContain(key); expect(init).toMatchObject({ method: 'GET', headers: { 'x-goog-api-key': key }, redirect: 'error' });
});

it('times out key checking without exposing fetch errors', async () => {
  vi.useFakeTimers();
  const request = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => new Promise((_resolve, reject) => {
    init!.signal!.addEventListener('abort', () => reject(new Error(key)), { once: true });
  }));
  const { access } = await setup(request);
  const checked = expect(access.checkKey()).rejects.toMatchObject({ code: 'timeout' });
  await vi.advanceTimersByTimeAsync(15_000); await checked;
});

it.each([
  [401, {}, 'auth'], [429, {}, 'quota'], [500, {}, 'server'], [200, { candidates: [] }, 'bad_response'],
  [200, { promptFeedback: { blockReason: 'SAFETY' } }, 'blocked'],
] as const)('falls back on work pages and returns a safe problem error: %s / %s / %s', async (status, data, code) => {
  const { readers, offline } = await setup(vi.fn<typeof fetch>().mockImplementation(async () => response(data, status)));
  const result = await readers.text.readLines([image]);
  expect(result.usage).toMatchObject({ engine: 'h', fallbackReason: code });
  expect(offline.readLines).toHaveBeenCalledOnce();
  await expect(readers.problem([image])).rejects.toMatchObject({ code });
  expect(JSON.stringify(result)).not.toContain(key);
});

it('keeps page 1/3 online and page 2 offline across durable session checkpoints without losing lines', async () => {
  const { readers, access, request } = await setup(vi.fn<typeof fetch>().mockImplementation(async () => response(envelope({ lines: [line] }))));
  const storage = createMemoryStorage();
  let session = sessionReducer(createSession('online-pages', ''), { type: 'manual_spec', spec });
  session = sessionReducer(session, { type: 'work_photos', photos: [0, 1, 2].map((page) => ({ id: `p${page}`, page, width: 120, height: 100 })) });
  await readWorkPages({ count: 3, reader: readers.text, vocab: vocabularyOf(spec), signal: new AbortController().signal,
    load: async (page) => { access.setConnected(page !== 1); return image; }, progress: () => {},
    checkpoint: async (reading) => { session = sessionReducer(session, { type: 'work_page', reading }); await storage.sessions.put(session); },
  });
  expect(session.workPages?.map((page) => page.usage?.engine)).toEqual(['gemini', 'h', 'gemini']);
  expect(session.workPages?.[1]?.usage?.routingReason).toBe('offline');
  expect(session.workLines.map((l) => l.text)).toEqual([line.text, line.text, line.text]);
  expect(request).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(await storage.sessions.get(session.id))).not.toContain(key);
  session = sessionReducer(session, { type: 'work_read', lines: [], ms: 0 });
  expect(session.workGrade?.result.verdict).not.toBe('DUNG');
  expect(session.workLines.filter((l) => l.page !== 1).every((l) => l.conf < .9)).toBe(true);
  await storage.close();
});

it('uses available h2 for measured confidence, never uses h as h2 evidence', async () => {
  const { readers, offline } = await setup(undefined, true);
  const measured = await readers.text.readLines([image]);
  expect(measured.usage.gemini?.confidence[0]?.source).toBe('offline_h2');
  expect(offline.readLines).toHaveBeenCalledOnce();
  vi.mocked(offline.readLines).mockResolvedValue({ lines: [{ ...line, conf: 1 }], usage: { engine: 'h', passes: 1, latencyMs: 0 } });
  const unavailable = await readers.text.readLines([image]);
  expect(unavailable.usage.gemini?.confidence[0]?.source).toBe('unavailable');
  expect(unavailable.lines[0]!.conf).toBeLessThan(.9);
});

it('cancels a Gemini request without starting offline inference', async () => {
  const request = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => new Promise((_resolve, reject) => {
    init!.signal!.addEventListener('abort', () => reject(new Error(key)), { once: true });
  }));
  const { readers, offline } = await setup(request);
  const controller = new AbortController();
  const pending = readers.text.readLines([image], controller.signal);
  await vi.waitFor(() => expect(request).toHaveBeenCalled()); controller.abort();
  await expect(pending).rejects.toBeInstanceOf(GeminiCancelledError);
  expect(offline.readLines).not.toHaveBeenCalled();
});

it('reads a problem without local B/D and solves immediately while retaining uncertain graph data', async () => {
  const { readers } = await setup(vi.fn<typeof fetch>().mockImplementation(async () => response(envelope(draft))));
  expect(readers.figure).toBeUndefined();
  let session = sessionReducer(createSession('online-problem', ''), { type: 'problem_photos', photos: [{ id: 'p0', page: 0, width: 120, height: 100 }] });
  session = sessionReducer(session, { type: 'problem_read_request' });
  const outcome = await readProblemPages({ count: 1, readers, signal: new AbortController().signal, load: async () => image,
    progress: () => {}, checkpoint: async (reading) => { session = sessionReducer(session, { type: 'problem_page', reading }); } });
  session = sessionReducer(session, { type: 'auto_solved', outcome, ms: 0 });
  expect(session.stage).toBe('problem_confirm'); expect(session.autoSolve?.kind).toBe('ask_task'); expect(session.solution).toBeUndefined();
  expect(session.readerId).toBe('gemini'); expect(session.spec?.task).toMatchObject({ type: 'degree', vertices: ['A'] });
  expect(session.spec?.uncertain?.length).toBeGreaterThan(0); expect(JSON.stringify(session)).not.toContain(key);
  session = sessionReducer(session, { type: 'auto_task', task: { type: 'degree', vertices: ['A'] } });
  expect(session.stage).toBe('solution'); expect(session.solution).toBeDefined();
  expect(session.assumed?.length).toBeGreaterThan(0); expect(session.specConfirmed).toBe(false);
});

it('rejects credential echoes before they can reach a session', async () => {
  const { readers } = await setup(vi.fn<typeof fetch>().mockResolvedValue(response(envelope({ lines: [{ ...line, text: key }] }))));
  const result = await readers.text.readLines([image]);
  expect(result.usage.fallbackReason).toBe('bad_response'); expect(JSON.stringify(result)).not.toContain(key);
});

it('falls back to the bundled default key until a key is saved, online on by default until turned off', async () => {
  const request = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) =>
    new Response('{}', { status: (init?.headers as Record<string, string>)['x-goog-api-key'] === 'AQ.default-key_123' ? 200 : 403 }));
  const access = new OnlineAccess(memoryOnlineStore(), true, request as typeof fetch, ' AQ.default-key_123 ');
  await access.load();
  expect(access.snapshot()).toMatchObject({ hasKey: true, defaultKey: true, savedKey: false, maskedKey: 'AQ.d…123', consent: true, enabled: true });
  expect(access.available()).toBe(true);
  await access.setEnabled(false);
  expect(access.reason()).toBe('disabled');
  const restored = new OnlineAccess({ read: async () => ({ apiKey: '', consent: true, enabled: false }), write: async () => {} }, true, request as typeof fetch, 'AQ.default-key_123');
  await restored.load(); expect(restored.reason()).toBe('disabled');
  await access.setEnabled(true);
  expect(access.available()).toBe(true);
  await access.checkKey();
  await access.saveKey('AQ.saved.key-456');
  expect(access.snapshot()).toMatchObject({ defaultKey: false, savedKey: true });
  await access.removeKey();
  expect(access.snapshot()).toMatchObject({ hasKey: true, defaultKey: true, savedKey: false, enabled: true });
  await access.checkKey();
});

it('calls the global fetch unbound so browsers do not throw Illegal invocation', async () => {
  const seen: unknown[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = function (this: unknown) { seen.push(this); return Promise.resolve(new Response('{}')); } as typeof fetch;
  try {
    const access = new OnlineAccess(memoryOnlineStore(), true, undefined, 'AQ.default-key_123');
    await access.setEnabled(true, true);
    await access.checkKey();
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toBe(access);
  } finally { globalThis.fetch = original; }
});
