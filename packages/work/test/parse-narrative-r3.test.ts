import { describe, expect, it } from 'vitest';
import type { ProblemSpec } from '@mathtwin/core';
import { gradeWork, parseWork, vocabularyOf } from '../src/index.js';
import { language } from '../src/parse/text.js';
import { readFileSync } from 'node:fs';
import type { WorkLine, WorkTruth } from '../src/index.js';

const graph: ProblemSpec['graph'] = { directed: false, vertices: ['U', 'V', 'W', 'Z'].map((id) => ({ id, label: id })), edges: [
  { id: 'uv', u: 'U', v: 'V', w: 0.4 }, { id: 'vw', u: 'V', v: 'W', w: 0.6 },
  { id: 'wu', u: 'W', v: 'U', w: 0.8 }, { id: 'wz', u: 'W', v: 'Z', w: 0.2 },
] };
const postman: ProblemSpec = { graph, task: { type: 'postman', start: 'U' }, questionFormat: 'tu_luan' };
const path: ProblemSpec = { ...postman, task: { type: 'shortest_path', from: 'U', to: 'Z' } };
const parse = (texts: string[], spec = postman, conf = 1) => parseWork(texts.map((text, index) => ({ text, index, page: 0, conf, alternatives: [] })), vocabularyOf(spec));
const grade = (texts: string[], spec = postman) => gradeWork(spec, parse(texts, spec));

describe('R3 endpoint safety and grammatical continuation', () => {
  it.each(['W-Z', 'W → Z', 'W đến Z', 'W về Z', 'đỉnh W - đỉnh Z'])('checks endpoints, never a two-vertex Euler walk: %s', (endpoints) => {
    for (const lead of ['Có một đường đi Euler', 'Có thể tìm được một đường đi Euler', 'Có thể tìm đc 1 đg đi Euler']) {
      const texts = [`${lead} từ ${endpoints}`, 'Tổng các cạnh: UW+UV+VW+WZ =', '0,8+0,4+0,6+0,2=2 giờ'];
      expect(parse(texts).steps.some((s) => s.claim.type === 'walk')).toBe(false);
      expect(grade(texts).result.verdict).toBe('DUNG');
      expect(grade(texts.map((text) => text.replace(/từ (đỉnh )?W/u, 'từ U'))).result.verdict).not.toBe('DUNG');
      const wrong = grade(texts.map((text) => text.replace('=2 giờ', '=3 giờ')));
      expect(wrong).toMatchObject({ result: { verdict: 'SAI', errorCode: 'SAI_PHEP_TINH' }, firstErrorLines: [1, 2] });
    }
  });
  it.each(['Có đường đi Euler từ W-Z-U', 'Có thể tìm được đường đi Euler từ W-?', 'Có một đg Euler từ W hoặc U đến Z'])('keeps ambiguous endpoints unchecked: %s', (text) => {
    expect(parse([text]).unchecked).toContain(0);
    expect(parse([text]).steps.some((s) => s.claim.type === 'walk')).toBe(false);
  });
  it.each(['Có đường đi Euler từ U-U', 'Có chu trình Euler từ W-Z'])('does not discard unsupported endpoint assertions: %s', (text) => expect(grade([text]).result.verdict).not.toBe('DUNG'));
  it('does not attach a separate sum to a complete existence assertion', () => {
    const spec: ProblemSpec = { ...postman, graph: { ...graph, edges: graph.edges.map((edge) => ({ ...edge, w: edge.w! * 10 })) } };
    const texts = ['Có một đường đi Euler từ W-Z', '4+6+8+2=30'];
    expect(parse(texts, spec).steps.some((s) => s.claim.type === 'walk')).toBe(false);
    expect(parse(texts, spec)).toMatchObject({ steps: [expect.objectContaining({ lines: [0] }), expect.objectContaining({ lines: [0] })], unchecked: [1] });
    expect(grade(texts, spec).result.verdict).toBe('CAN_XAC_NHAN');
  });
  it.each([
    ['Để trở về nơi xuất phát, ta cần tìm đường đi ngắn nhất từ Z đến W theo thuật toán Dijkstra.'],
    ['Ta tìm', 'đường đi ngắn nhất từ Z', 'đến W theo thuật', 'toán Dijkstra.'],
    ['Để tiếp tục, cần tìm tuyến đường ngắn nhất', 'từ Z đến W.'],
  ])('ignores a plan without an asserted result: %j', (...texts) => {
    expect(grade([...texts, 'Đường lặp: Z-W: 0,2']).result.verdict).toBe('DUNG');
    expect(parse(texts, postman, 0.4).unchecked.length).toBeGreaterThan(0);
  });
  it.each(['Ta cần tìm đường từ Z đến W là 9', 'Ta tìm đường từ Z đến W = ?', 'Ta tìm đường từ Z hoặc U đến W'])('does not exempt an assertion as planning: %s', (text) => expect(grade([text]).result.verdict).not.toBe('DUNG'));
  it.each([
    ['Đường lặp Z → W và có độ dài', 'là 0,2 giờ'],
    ['Đường đi ngắn nhất từ Z đến W là: Z-W và có độ', 'dài là 0,2 giờ'],
    ['Đg lặp: Z-W và có', 'độ dài', 'là 0,2 giờ'],
  ])('binds a scalar after an unfinished length slot: %j', (...texts) => {
    expect(grade(texts).result.verdict).toBe('DUNG');
    expect(grade(texts.map((text) => text.replace('0,2', '0,3'))).result.verdict).toBe('SAI');
  });
  it.each(['Có tổng độ dài là:', 'Tổng quãng đường đi là:', 'Tổng quãng đường:'])('binds the next sum to an explicit total subject: %s', (title) => {
    expect(grade([title, '0,8+0,4+0,6+0,2=2 giờ']).result.verdict).toBe('DUNG');
    expect(grade([title, 'là 2 giờ.']).result.verdict).toBe('CAN_XAC_NHAN');
    expect(parse([title, 'Lời giải thích riêng', 'là 2 giờ.']).unchecked).toContain(2);
  });
  it.each(['Quãng đường ngắn nhất là:', 'Có tổng độ dài nhỏ nhất là:', 'Tổng quãng đường đi ngắn nhất:'])('binds a scalar conclusion to an explicit minimum: %s', (title) => {
    expect(grade([title, 'là 2,2 giờ.']).result.verdict).toBe('DUNG');
    expect(grade([title, 'là 2,3 giờ.'])).toMatchObject({ result: { verdict: 'SAI' }, firstErrorLines: [1] });
  });
  it.each([
    ['Đường đi Euler từ W-Z là WUVWZ và tổng độ dài', '0,8+0,4+0,6+0,2=2 giờ'],
    ['Một ví dụ đường đi Euler là WUVWZ, với tổng độ', 'dài là 0,8+', '0,4+0,6+0,2=2 giờ'],
    ['Một đường đi Euler là:', 'W → U → V → W → Z và tổng', 'độ dài: 0,8+0,4+0,6+0,2=2 giờ'],
  ])('reads a route and wrapped arithmetic: %j', (...texts) => {
    expect(grade(texts).result.verdict).toBe('DUNG');
    const wrong = grade(texts.map((text) => text.replace('=2 giờ', '=3 giờ')));
    expect(wrong.result).toMatchObject({ verdict: 'SAI', errorCode: 'SAI_PHEP_TINH' });
    expect(wrong.firstErrorLines).toContain(texts.length - 1);
  });
  it.each([
    ['Tuyến đường ngắn nhất để đi tới điểm cuối:', 'U → W', '→ Z', '0,8+0,2=1 giờ'],
    ['Tuyến đường ngắn nhất để đi tới điểm cuối:', 'U-W; W-Z', '0,8+0,2=1 giờ'],
    ['Chọn đường đi từ U đến Z là: U →', 'W →', 'Z', '0,8+0,2=1 giờ'],
  ])('reads selected routes without merging endpoint labels: %j', (...texts) => {
    expect(grade(texts, path).result.verdict).toBe('DUNG');
    expect(grade(texts.map((text) => text.replace('0,8+0,2', '0,9+0,2')), path)).toMatchObject({ result: { verdict: 'SAI', errorCode: 'HIEU_SAI_DE' }, firstErrorLines: [texts.length - 1] });
  });
  it.each(['UV+VW+WU+WZ =', 'S = UV+VW+WU+WZ =', 'Tổng các cạnh: UV+VW+WU+WZ ='])('retains edge names and numeric source for %s', (title) => {
    const texts = [title, '0,4+0,6+0,8+0,2=2'];
    expect(parse(texts).steps.find((s) => s.claim.type === 'postman_base_length')?.lines).toEqual([0, 1]);
    expect(grade([title, '0,4+0,6+0,9+0,2=2,1'])).toMatchObject({ result: { verdict: 'SAI', errorCode: 'HIEU_SAI_DE' }, firstErrorLines: [0, 1] });
  });
  it('does not repair a real word into a mathematical subject', () => {
    expect(language('Thời gian di chuyển là 2 giờ', [])).toContain('chuyen');
    for (const conf of [0.84, 1]) expect(parse(['Thời gian di chuyển là 2 giờ'], postman, conf).steps.some((s) => s.claim.type === 'loop_count')).toBe(false);
    expect(parse(['Số khuyê là 0']).steps[0]?.claim).toMatchObject({ type: 'loop_count', value: 0 });
  });
  it.each(['Z-W là lặp lại đường.', 'Z → W là đường lặp.', 'Z-W là đường đi lặp lại.'])('preserves a reversed subject: %s', (text) => {
    expect(grade([text]).result.verdict).toBe('DUNG');
    expect(grade([text.replace('Z-W', 'U-V').replace('Z → W', 'U → V')]).result.verdict).toBe('SAI');
  });
  it.each(['Kết quả', 'Đáp số', 'Kết luận'])('keeps %s separate from a preceding route', (marker) => {
    const spec: ProblemSpec = { ...postman, graph: { ...graph, vertices: graph.vertices.slice(0, 3), edges: graph.edges.slice(0, 3) } };
    expect(grade(['Hành trình người đưa thư: U → V → W → U.', `${marker}: 1,8.`], spec).result.verdict).toBe('DUNG');
    expect(parse(['Hành trình người đưa thư: U → V → W → U.', `${marker}: ?`], spec).unchecked).toContain(1);
  });
});

describe('R3 legacy Euler, reachability and connectivity clauses', () => {
  const triangle: ProblemSpec = { ...postman, graph: { ...graph, vertices: graph.vertices.slice(0, 3), edges: graph.edges.slice(0, 3) }, task: { type: 'euler', want: 'circuit' } };
  const separated: ProblemSpec = { ...postman, graph: { ...graph, edges: graph.edges.slice(0, 2) }, task: { type: 'connectivity' } };
  const parallel: ProblemSpec = { ...triangle, graph: { directed: false, vertices: graph.vertices.slice(0, 2), edges: [
    { id: 'a', name: 'a', u: 'U', v: 'V' }, { id: 'b', name: 'b', u: 'U', v: 'V' },
  ] } };
  it('retains an Euler denial with an explanatory parenthesis', () => {
    const spec: ProblemSpec = { ...separated, task: { type: 'euler', want: 'path' }, graph: { ...graph, edges: [graph.edges[0]!, graph.edges[3]!] } };
    expect(grade(['Đồ thị không có đường đi Euler (và không có cả chu trình Euler).'], spec).result.verdict).toBe('DUNG');
    expect(grade(['Đồ thị không có đường đi Euler (và không có cả chu trình Euler).'], triangle).result.verdict).toBe('SAI');
  });
  it('keeps named parallel-edge route notes with the route', () => {
    expect(grade(['Một chu trình Euler là UaVbU (đi từ U đến V theo cạnh a rồi từ V đến U theo cạnh b).'], parallel).result.verdict).toBe('DUNG');
    expect(grade(['Một chu trình Euler là UaV (đi từ U đến V theo cạnh a).'], parallel)).toMatchObject({ result: { verdict: 'SAI' }, firstErrorLines: [0] });
  });
  it('preserves a recognized reachability clause and explanatory conjunction', () => {
    const spec: ProblemSpec = { ...triangle, task: { type: 'path', from: 'U', to: 'W' } };
    expect(grade(['U → V → W. Từ U đi được tới V và W.'], spec).result.verdict).toBe('DUNG');
  });
  it('preserves disconnected conclusions with a labelled explanation', () => {
    const texts = ['Đồ thị không liên thông. Chẳng hạn giữa hai đỉnh U và Z không có đường đi.'];
    expect(grade(texts, separated).result.verdict).toBe('DUNG');
    expect(grade(texts, { ...triangle, task: { type: 'connectivity' } })).toMatchObject({ result: { verdict: 'SAI' }, firstErrorLines: [0] });
    expect(grade(['Đồ thị không liên thông vì không có cạnh nào từ U sang Z.'], separated).result.verdict).toBe('DUNG');
  });
});

describe('R3 regressions on existing permitted fixtures', () => {
  const read = (path: string): unknown => JSON.parse(readFileSync(new URL(`../../../testdata/${path}`, import.meta.url), 'utf8'));
  const check = (spec: ProblemSpec, raw: WorkLine[], truth: WorkTruth): void => {
    const lines = raw.map((line, index) => ({ ...line, text: line.text ?? '', index, page: line.page ?? 0, conf: line.conf ?? 1, alternatives: line.alternatives ?? [] }));
    const result = gradeWork(spec, parseWork(lines, vocabularyOf(spec)));
    expect(result.result.verdict).toBe(truth.expected.verdict);
    if (truth.expected.firstErrorStep) expect(result.firstErrorLines?.some((line) => truth.lineOf[String(truth.expected.firstErrorStep)]?.includes(line))).toBe(true);
  };
  it.each([
    '14-postman-alternative-matching', '15-postman-even-start', '16-postman-all-even',
    '35-repeat-postman-odd-endpoint', '46-task-tsp-missing-return', '47-task-postman-wrong-start',
  ])('preserves the clean dev paraphrase for %s', (fixture) => {
    for (const variant of ['0001', '0011', '0101', '0111']) {
      const dir = `work-text/dev/${fixture}-dev-paraphrase-${variant}-a`;
      check(read(`core/${fixture}/spec.json`) as ProblemSpec, read(`${dir}/lines.json`) as WorkLine[], read(`${dir}/work.json`) as WorkTruth);
    }
  });
  it.each([
    '09-euler-loop-parallel-dancing-perspective', '12-dijkstra-tied-order-dancing-straight',
    '13-tsp-tied-student-tour-dancing-straight', '14-postman-alternative-matching-dancing-perspective',
    '14-postman-alternative-matching-dancing-straight',
  ])('preserves the synthetic result and first error for %s', (id) => {
    const dir = `images-synthetic-hw/${id}`;
    check(read(`${dir}/truth.json`) as ProblemSpec, read(`${dir}/lines.json`) as WorkLine[], read(`${dir}/work.json`) as WorkTruth);
  });
});
