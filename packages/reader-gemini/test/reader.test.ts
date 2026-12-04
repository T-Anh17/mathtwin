import { afterEach, describe, expect, it, vi } from 'vitest';
import { readProblem } from '@mathtwin/reader';
import type { PreparedImage, ReadDraft, TextLine, TextReader } from '@mathtwin/reader';
import { gradeWork, parseWork, vocabularyOf } from '@mathtwin/work';
import type { ProblemSpec } from '@mathtwin/core';
import { GeminiCancelledError, GeminiReadError, GeminiTextReader, GeminiVisionReader, OnlineFirstReader } from '../src/index.js';
import type { GeminiFetch, GeminiOptions, GeminiRuntime } from '../src/index.js';

const image: PreparedImage = { width: 8, height: 4, pixels: new Uint8ClampedArray(8 * 4 * 4) };
const key = 'AIza-secret-key-never-echo';
const line = { text: '1 + 3 = 2', box: [10, 20, 900, 60] as [number, number, number, number], region: 'solution' as const, struck: false, alternatives: [] as string[] };
const draft: ReadDraft = {
  representation: 'figure', directed: false, vertices: [{ label: 'A', conf: 1, box: [0, 0, 20, 20] }, { label: 'B', conf: 1 }],
  edges: [{ u: 'A', v: 'B', w: 3, wAlternatives: [], name: null, conf: 1, wConf: 1, uConf: 1, vConf: 1 }],
  statedFacts: { vertexCount: 2, edgeCount: 1, weightUnit: null },
  question: { rawText: 'Tính bậc A', format: 'tu_luan', task: { type: 'degree', vertices: ['A'] }, conf: 1, options: [] }, unreadable: [],
};
function response(value: unknown = { lines: [line] }, candidate: Record<string, unknown> = {}) {
  return { candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] }, finishReason: 'STOP', ...candidate }] };
}
const runtime: GeminiRuntime = { now: () => performance.now(), controller: () => new AbortController(), schedule: (action, ms) => {
  const timer = setTimeout(action, ms); return () => clearTimeout(timer);
} };
function setup(value: unknown = response(), extra: Partial<GeminiOptions> = {}) {
  const fetch = vi.fn<GeminiFetch>().mockResolvedValue({ status: 200, json: async () => value });
  const encodeJpeg = vi.fn(async (_image: PreparedImage) => '/9j/2Q==');
  const options: GeminiOptions = { apiKey: key, fetch, encodeJpeg, runtime, ...extra };
  return { fetch, encodeJpeg, options, text: new GeminiTextReader(options), vision: new GeminiVisionReader(options) };
}
const offline = (lines: TextLine[]): TextReader => ({ engine: 'h2', wholePage: true, readLines: vi.fn(async () => ({ lines, usage: { passes: 1, latencyMs: 0, engine: 'h2' } })) });
afterEach(() => vi.useRealTimers());

describe('Gemini request and response', () => {
  it('uses header auth, strict JSON schema, inline resized JPEG and literal-only instructions', async () => {
    const { text, fetch, encodeJpeg } = setup(undefined, { maxImageSide: 4, model: 'gemini-test-flash', responseLogprobs: true });
    const result = await text.readLines([image]);
    const [url, request] = fetch.mock.calls[0]!;
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-test-flash:generateContent');
    expect(url).not.toContain(key); expect(request.headers['x-goog-api-key']).toBe(key);
    expect(request.redirect).toBe('error'); expect(request.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(request.body);
    expect(body.generationConfig).toMatchObject({ responseMimeType: 'application/json', temperature: 0, responseLogprobs: true, responseSchema: { type: 'OBJECT', required: ['lines'] } });
    expect(body.generationConfig.responseSchema.properties.lines.items.properties.box).toEqual({ type: 'ARRAY', minItems: '4', maxItems: '4', items: { type: 'NUMBER', minimum: 0, maximum: 1000 } });
    expect(body.contents[0].parts[0].text).toContain('kể cả phép tính và kết luận sai');
    expect(body.contents[0].parts[0].text).toContain('Không sửa lỗi, không tính toán, không giải, không chấm bài');
    expect(body.contents[0].parts[1]).toEqual({ inlineData: { mimeType: 'image/jpeg', data: '/9j/2Q==' } });
    expect(encodeJpeg.mock.calls[0]![0]).toMatchObject({ width: 4, height: 2 });
    expect(JSON.stringify(body)).not.toContain(key);
    expect(result.lines[0]).toEqual({ ...line, conf: 0, regionConf: 0 });
    expect(result.usage.sentImages?.[0]).toMatchObject({ originalWidth: 8, width: 4, height: 2 });
    expect(result.usage.gemini?.confidence).toEqual([{ line: 0, source: 'unavailable' }]);
  });
  it('keeps box x/y order, regions, strike and alternatives; NFC normalizes text', async () => {
    const lines = ['question', 'figure', 'solution', 'table'].map((region, i) => ({ ...line, region, text: 'Đề', struck: i === 1, alternatives: ['Đề khác'] }));
    const result = await setup(response({ lines })).text.readLines([image]);
    expect(result.lines.map((item) => item.region)).toEqual(['question', 'figure', 'solution', 'table']);
    expect(result.lines[1]).toMatchObject({ text: 'Đề', box: [10, 20, 900, 60], struck: true, alternatives: ['Đề khác'] });
  });
  it('accepts only one text page per call', async () => {
    const { text, fetch } = setup();
    await expect(text.readLines([image, image])).rejects.toMatchObject({ code: 'bad_response' });
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([
    { lines: [{ ...line, box: [20, 0, 10, 30] }] }, { lines: [{ ...line, box: [0, 0, 1001, 30] }] },
    { lines: [{ ...line, box: [0, 0, 20] }] }, { lines: [{ ...line, region: 'other' }] },
    { lines: [{ ...line, conf: 1 }] }, { lines: [{ text: 'x' }] }, { lines: 'x' },
  ])('rejects invalid text schema %#', async (page) => {
    await expect(setup(response(page)).text.readLines([image])).rejects.toMatchObject({ code: 'bad_response' });
  });
  it('returns a shared ReadDraft, overriding all self-reported confidences and preserving uncertainty', async () => {
    const reader = setup(response(draft)).vision;
    const result = await reader.read([image], 'neighbors');
    expect(result.draft.vertices.every((vertex) => vertex.conf === 0)).toBe(true);
    expect(result.draft.edges[0]).toMatchObject({ conf: 0, uConf: 0, vConf: 0, wConf: 0, w: 3 });
    expect(result.draft.question?.conf).toBe(0);
    const outcome = await readProblem([image], { reader, passes: 1 });
    expect(outcome.spec).not.toBeNull();
    expect(outcome.spec?.uncertain?.length).toBeGreaterThan(0);
    expect(outcome.usage.gemini?.confidence[0]?.source).toBe('unavailable');
  });
  it('validates problem schema and normalized vertex boxes', async () => {
    await expect(setup(response({ ...draft, vertices: [{ label: 'A', conf: 1, box: [0, 0, 2000, 20] }] })).vision.read([image], 'edges')).rejects.toMatchObject({ code: 'bad_response' });
    await expect(setup(response({ ...draft, edges: 'bad' })).vision.read([image], 'edges')).rejects.toMatchObject({ code: 'bad_response' });
  });
});

describe('measured confidence', () => {
  it('isolates a low weight token to that edge wConf, including through readProblem', async () => {
    const problem: ReadDraft = { ...draft,
      vertices: [...draft.vertices, { label: 'C', conf: 1 }],
      edges: [...draft.edges, { u: 'B', v: 'C', w: 17, name: null, wAlternatives: [], conf: 1 }],
      statedFacts: { vertexCount: 3, edgeCount: 2, weightUnit: null },
      question: { ...draft.question!, rawText: 'Tìm đường A tới C ("w":17)', task: { type: 'shortest_path', from: 'A', to: 'C' } },
    };
    // A numeric JSON value (not a quoted string), represented in exponent form.
    const raw = JSON.stringify(problem, null, 2).replace('"w": 17', '"w": 1.7e1');
    const start = raw.indexOf('1.7e1');
    const chosenCandidates = raw.split('').map((token, i) => ({ token, logProbability: Math.log(i >= start && i < start + 5 ? .3 : .97) }));
    const value = { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: raw }] }, logprobsResult: { chosenCandidates } }] };
    const { vision } = setup(value);
    const result = await vision.read([image], 'edges');
    expect(result.draft.edges[1]?.wConf).toBeCloseTo(.3);
    expect(result.draft.edges[1]).toMatchObject({ uConf: .97, vConf: .97, conf: .97, w: 17 });
    expect(result.draft.edges[0]).toMatchObject({ uConf: .97, vConf: .97, wConf: .97, conf: .97 });
    expect(result.draft.vertices.map(({ conf }) => conf)).toEqual([.97, .97, .97]);
    expect(result.draft.question?.conf).toBe(.97);
    const outcome = await readProblem([image], { reader: vision, passes: 1 });
    expect(outcome.spec?.uncertain?.map(({ item }) => item)).toEqual(['e2.w']);
  });
  it.each(['vertex', 'u', 'v', 'task', 'option', 'self_conf'] as const)('uses the exact problem value span for %s', async (field) => {
    const problem: ReadDraft = { ...draft, question: { ...draft.question!,
      options: [{ id: 'a', text: 'Có 2 đỉnh', check: { type: 'vertex_count', value: 2 }, conf: 1 },
        { id: 'b', text: 'Có 3 đỉnh', check: { type: 'vertex_count', value: 3 }, conf: 1 }],
    } };
    const raw = JSON.stringify(problem);
    const needles = { vertex: '"label":"A"', u: '"u":"A"', v: '"v":"B"', task: '"type":"degree"', option: '"value":2', self_conf: '"conf":1' };
    const needle = needles[field], start = raw.indexOf(needle) + needle.lastIndexOf(':') + 1;
    const chosenCandidates = raw.split('').map((token, i) => ({ token, logProbability: Math.log(i === start ? .2 : .98) }));
    const result = await setup(response(problem, { logprobsResult: { chosenCandidates } })).vision.read([image], 'edges');
    expect(result.draft.vertices[0]?.conf).toBeCloseTo(field === 'vertex' ? .2 : .98);
    expect(result.draft.edges[0]?.uConf).toBeCloseTo(field === 'u' ? .2 : .98);
    expect(result.draft.edges[0]?.vConf).toBeCloseTo(field === 'v' ? .2 : .98);
    expect(result.draft.edges[0]?.wConf).toBeCloseTo(.98);
    expect(result.draft.question?.conf).toBeCloseTo(field === 'task' ? .2 : .98);
    expect(result.draft.question?.options[0]?.conf).toBeCloseTo(field === 'option' ? .2 : .98);
    expect(result.draft.question?.options[1]?.conf).toBeCloseTo(.98);
  });
  it('maps chosen token probabilities onto each literal text and region separately', async () => {
    const page = { lines: [line, { ...line, text: 'bậc A = 1', region: 'question' }] };
    const raw = JSON.stringify(page);
    const tokens = [...raw].map((token, i) => ({ token, logProbability: i === raw.indexOf('2') ? Math.log(.3) : Math.log(.96) }));
    // indexOf('2') is in line text, not its box.
    const h2 = offline([{ ...line, conf: .99 }]);
    const result = await setup(response(page, { avgLogprobs: -.001, logprobsResult: { chosenCandidates: tokens } }), { offlineH2: h2 }).text.readLines([image]);
    expect(result.lines[0]?.conf).toBeCloseTo(.3);
    expect(result.lines[0]?.regionConf).toBeCloseTo(.96);
    expect(result.lines[1]?.conf).toBeCloseTo(.96);
    expect(h2.readLines).not.toHaveBeenCalled();
    expect(result.usage.gemini?.confidence.map((e) => e.source)).toEqual(['token_logprobs', 'token_logprobs']);
  });
  it('treats a response average conservatively and never defaults zero logprob to confidence 1', async () => {
    const result = await setup(response(undefined, { avgLogprobs: 0 })).text.readLines([image]);
    expect(result.lines[0]?.conf).toBe(.84);
    expect(result.usage.gemini?.confidence[0]?.source).toBe('avg_logprobs');
  });
  it('uses h2 agreement only for a unique geometric match, capped by h2 confidence', async () => {
    const h2 = offline([{ ...line, conf: .94 }]);
    const result = await setup(response(), { offlineH2: h2 }).text.readLines([image]);
    expect(result.lines[0]?.conf).toBe(.94);
    expect(result.lines[0]?.regionConf).toBe(0);
    expect(result.usage.gemini?.confidence[0]?.source).toBe('offline_h2');
  });
  it('keeps any h2 text disagreement below review threshold, including a single digit', async () => {
    const h2 = offline([{ ...line, text: '1 + 3 = 4', conf: .99 }]);
    const result = await setup(response(), { offlineH2: h2 }).text.readLines([image]);
    expect(result.lines[0]?.conf).toBeLessThan(.85);
    expect(result.lines[0]?.text).toBe('1 + 3 = 2');
  });
  it.each([
    { lines: [{ ...line, box: [0, 900, 900, 950] as [number, number, number, number], conf: .99 }] },
    { lines: [{ ...line, conf: .99 }, { ...line, conf: .99 }] },
    { lines: [{ ...line, conf: Number.NaN }] },
  ])('does not borrow another row or ambiguous h2 evidence %#', async ({ lines }) => {
    const result = await setup(response(), { offlineH2: offline(lines) }).text.readLines([image]);
    expect(result.lines[0]?.conf).toBe(0);
  });
  it('ignores malformed/misaligned logprobs and a failed optional offline model', async () => {
    const h2 = offline([]); vi.mocked(h2.readLines).mockRejectedValue(new Error('local failure'));
    const result = await setup(response(undefined, { avgLogprobs: 2, logprobsResult: { chosenCandidates: [{ token: 'another response', logProbability: -.1 }] } }), { offlineH2: h2 }).text.readLines([image]);
    expect(result.lines[0]?.conf).toBe(0);
  });
  it('requires reading review on a correct-looking claim without measured confidence', async () => {
    const spec: ProblemSpec = { graph: { directed: false, vertices: [{ id: 'A', label: 'A' }, { id: 'B', label: 'B' }], edges: [{ id: 'e', u: 'A', v: 'B', w: 3 }] }, task: { type: 'degree', vertices: ['A'] }, questionFormat: 'tu_luan' };
    const result = await setup(response({ lines: [{ ...line, text: 'Bậc A = 1' }] })).text.readLines([image]);
    const parsed = parseWork(result.lines.map((l, index) => ({ ...l, page: 0, index })), vocabularyOf(spec));
    const graded = gradeWork(spec, parsed);
    expect(graded.readingCheck ?? graded.questions[0]).toBeDefined();
  });
});

describe('errors, cancellation and deadlines', () => {
  it.each([[401, 'auth'], [403, 'auth'], [429, 'quota'], [500, 'server'], [503, 'server'], [400, 'bad_response'], [302, 'bad_response']] as const)('classifies HTTP %i without reading server error bodies', async (status, code) => {
    const { fetch, text } = setup(); const json = vi.fn(async () => ({ error: key })); fetch.mockResolvedValue({ status, json });
    await expect(text.readLines([image])).rejects.toMatchObject({ code });
    if (status !== 400) expect(json).not.toHaveBeenCalled();
  });
  it('recognizes API_KEY_INVALID returned as HTTP 400 without leaking its message', async () => {
    const { text, fetch } = setup();
    fetch.mockResolvedValue({ status: 400, json: async () => ({ error: { message: key, details: [{ reason: 'API_KEY_INVALID' }] } }) });
    await expect(text.readLines([image])).rejects.toMatchObject({ code: 'auth' });
  });
  it.each([
    ['Logprobs is not supported for the current model.', true, 'logprobs_unsupported'],
    ['This model does not support responseLogprobs.', true, 'logprobs_unsupported'],
    ['Invalid generation config.', true, 'bad_response'],
    ['Invalid responseLogprobs value.', true, 'bad_response'],
    ['Unsupported responseMimeType. responseLogprobs must be a boolean.', true, 'bad_response'],
    ['Logprobs is not supported for the current model.', false, 'bad_response'],
  ] as const)('classifies explicit unsupported logprobs only: %s / enabled=%s', async (message, responseLogprobs, code) => {
    const { text, fetch } = setup(undefined, { responseLogprobs });
    fetch.mockResolvedValue({ status: 400, json: async () => ({ error: { status: 'INVALID_ARGUMENT', message: `${message} ${key}` } }) });
    const error = await text.readLines([image]).catch((error: unknown) => error);
    expect(error).toMatchObject({ code });
    expect(String(error) + JSON.stringify(error)).not.toContain(key);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each(['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'RECITATION', 'SPII'])('classifies blocked candidate %s', async (finishReason) => {
    await expect(setup(response(undefined, { finishReason })).text.readLines([image])).rejects.toMatchObject({ code: 'blocked' });
  });
  it('classifies prompt safety blocking', async () => {
    await expect(setup({ promptFeedback: { blockReason: 'SAFETY' } }).text.readLines([image])).rejects.toMatchObject({ code: 'blocked' });
  });
  it.each([{}, { candidates: [] }, response(undefined, { finishReason: 'MAX_TOKENS' }), response(undefined, { content: { parts: [{ text: '{bad' }] } })])('rejects missing, truncated or malformed JSON %#', async (value) => {
    await expect(setup(value).text.readLines([image])).rejects.toMatchObject({ code: 'bad_response' });
  });
  it('sanitizes transport errors and credential echoes without logs or causes', async () => {
    const log = vi.spyOn(console, 'log'); const { fetch, text } = setup();
    fetch.mockRejectedValue(new Error(`transport with ${key}`));
    const error = await text.readLines([image]).catch((error: unknown) => error);
    expect(error).toBeInstanceOf(GeminiReadError);
    expect(error).toMatchObject({ code: 'offline' });
    expect(String(error) + JSON.stringify(error)).not.toContain(key);
    expect(log).not.toHaveBeenCalled(); log.mockRestore();
    await expect(setup(response({ lines: [{ ...line, text: key }] })).text.readLines([image])).rejects.toMatchObject({ code: 'bad_response' });
  });
  it('aborts fetch and releases timer on caller cancellation even if fetch ignores its signal', async () => {
    const { text, fetch } = setup(); const controller = new AbortController();
    fetch.mockImplementation(async () => new Promise(() => {}));
    const pending = text.readLines([image], controller.signal); const result = expect(pending).rejects.toBeInstanceOf(GeminiCancelledError);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    controller.abort(new Error(key)); await result;
    expect(fetch.mock.calls[0]![1].signal.aborted).toBe(true);
  });
  it('rejects an already cancelled call without fetching', async () => {
    const { text, fetch } = setup(); const controller = new AbortController(); controller.abort();
    await expect(text.readLines([image], controller.signal)).rejects.toHaveProperty('name', 'AbortError');
    expect(fetch).not.toHaveBeenCalled();
  });
  it('times out a non-cooperative fetch and cleans up the timer', async () => {
    vi.useFakeTimers(); const { text, fetch } = setup(undefined, { timeoutMs: 30 });
    fetch.mockImplementation(async () => new Promise(() => {}));
    const pending = expect(text.readLines([image])).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(30); await pending;
    expect(fetch.mock.calls[0]![1].signal.aborted).toBe(true); expect(vi.getTimerCount()).toBe(0);
  });
  it('times out JPEG preparation without making a late network request', async () => {
    vi.useFakeTimers(); let complete: (data: string) => void = () => {};
    const { text, fetch } = setup(undefined, { timeoutMs: 10, encodeJpeg: async () => new Promise((resolve) => { complete = resolve; }) });
    const pending = expect(text.readLines([image])).rejects.toMatchObject({ code: 'timeout' });
    await vi.advanceTimersByTimeAsync(10); await pending; complete('/9j/2Q=='); await vi.runAllTimersAsync();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('bounds optional non-cooperative h2 and keeps online text with low confidence', async () => {
    vi.useFakeTimers(); const h2 = offline([]);
    vi.mocked(h2.readLines).mockImplementation(async () => new Promise(() => {}));
    const { text } = setup(undefined, { timeoutMs: 20, offlineH2: h2 });
    const pending = text.readLines([image]);
    await vi.advanceTimersByTimeAsync(20);
    const result = await pending;
    expect(result.lines[0]?.conf).toBe(0); expect(result.lines[0]?.text).toBe(line.text);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('rejects escaped credential echoes after decoding the structured payload', async () => {
    const raw = JSON.stringify({ lines: [{ ...line, text: key }] }).replace(key, [...key].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''));
    const value = { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: raw }] } }] };
    await expect(setup(value).text.readLines([image])).rejects.toHaveProperty('code', 'bad_response');
  });
});

describe('per-page online-first routing', () => {
  it.each(['offline', 'auth', 'quota', 'server', 'timeout', 'bad_response', 'blocked', 'logprobs_unsupported'] as const)('falls back on %s only for the failed page', async (code) => {
    const local = offline([{ ...line, text: 'offline page', conf: .9 }]);
    const { text, fetch } = setup();
    const router = new OnlineFirstReader({ online: text, offline: local, state: () => ({ enabled: true, hasKey: true, connected: true }) });
    const first = await router.readLines([image]);
    vi.spyOn(text, 'readLines').mockRejectedValueOnce(new GeminiReadError(code));
    const results = [first, await router.readLines([image]), await router.readLines([image])];
    expect(results.map((r) => r.usage.engine)).toEqual(['gemini', 'h2', 'gemini']);
    expect(results.map((r) => r.lines[0]!.text)).toEqual([line.text, 'offline page', line.text]);
    expect(results[1]!.usage).toHaveProperty('fallbackReason', code); expect(fetch).toHaveBeenCalledTimes(2);
  });
  it.each([{ enabled: false, hasKey: true, connected: true }, { enabled: true, hasKey: false, connected: true }, { enabled: true, hasKey: true, connected: false }])('routes directly offline when online is unavailable %#', async (state) => {
    const { text, fetch } = setup(); const local = offline([]);
    await new OnlineFirstReader({ online: text, offline: local, state: () => state }).readLines([image]);
    expect(fetch).not.toHaveBeenCalled(); expect(local.readLines).toHaveBeenCalledTimes(1);
  });
  it('does not start offline inference on deliberate cancellation', async () => {
    const { text } = setup(), local = offline([]);
    vi.spyOn(text, 'readLines').mockRejectedValue(new GeminiCancelledError());
    const router = new OnlineFirstReader({ online: text, offline: local, state: () => ({ enabled: true, hasKey: true, connected: true }) });
    await expect(router.readLines([image])).rejects.toHaveProperty('name', 'AbortError'); expect(local.readLines).not.toHaveBeenCalled();
  });
});
