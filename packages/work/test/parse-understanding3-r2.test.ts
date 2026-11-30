import { describe, expect, it } from 'vitest';
import type { ProblemSpec } from '@mathtwin/core';
import { gradeWork, parseWork, createWorkParser, vocabularyOf } from '../src/index.js';
import type { WorkLine } from '../src/index.js';

const makeSpec = (labels: string[], edges: [string, string, number, string?][], task: ProblemSpec['task']): ProblemSpec => ({
  graph: { directed: false, vertices: labels.map(id => ({ id, label: id })), edges: edges.map(([u, v, w, name], i) => ({ id: `e${i}`, u, v, w, ...(name ? { name } : {}) })) }, task, questionFormat: 'tu_luan',
});
const postman = makeSpec(['U', 'V', 'W', 'Z'], [['U','V',1], ['U','W',3], ['U','Z',4], ['V','W',4], ['V','Z',3], ['W','Z',1]], { type: 'postman', start: 'U' });
const tsp: ProblemSpec = { ...postman, task: { type: 'tsp', method: 'both', start: 'U' } };
const disconnected = makeSpec(['U','V','W','Z'], [['U','V',1], ['W','Z',1]], { type: 'connectivity' });
const euler = makeSpec(['A','B','C','D','E'], [['A','B',1], ['B','E',1,'a'], ['E','B',1,'b'], ['B','C',1], ['C','D',1], ['D','E',1], ['E','A',1]], { type: 'euler', want: 'circuit', start: 'A' });
const linesOf = (texts: string[]): WorkLine[] => texts.map((text, index) => ({ text, index, page: 0, conf: 1, alternatives: [] }));
const parse = (texts: string[], spec = postman, question: string[] = []) => parseWork(linesOf(texts), vocabularyOf(spec, question));
const check = (texts: string[], spec = postman, question: string[] = []) => {
  const parsed = parse(texts, spec, question);
  expect(parsed.unchecked, JSON.stringify(parsed)).toEqual([]);
  expect(gradeWork(spec, parsed).result.verdict, JSON.stringify(parsed)).toBe('DUNG');
  return parsed;
};

// Written before changing parser rules: three independent rewrites per review category.
describe('R2 category 1: parity subject, inverted predicate and degree notes', () => {
  it.each([
    ['Các đỉnh U, V đều có bậc lẻ (bậc 3), đỉnh W có bậc 3.'],
    ['U và V là hai đỉnh bậc lẻ (bậc 3).'],
    ['Đỉnh bậc lẻ: U và V (U bậc 3, V bậc 3).'],
  ])('%j', (...texts) => { check(texts); });
});
describe('R2 category 2: numbered pairing and reference slots', () => {
  it.each([
    ['(4) Ghép U–V và W–Z: 1 + 1 = 2', 'Chọn cách (4).'],
    ['Cách (4): ghép U - V với W - Z: 1+1=2', 'Ta chọn cách (4).'],
    ['Trường hợp (4): ghép U→V, W→Z: 1+1=2', 'Chọn trường hợp (4).'],
  ])('%j', (...texts) => { check(texts); });
});
describe('R2 category 3: NN synonyms, unit notes and return', () => {
  it.each(['chưa thăm', 'chưa đi qua', 'chưa đến'])('%s', unvisited => { check([
    `Từ U, đỉnh ${unvisited} gần nhất là V, UV = 1 (ngđ).`,
    `Từ V, đỉnh ${unvisited} gần nhất là Z, VZ = 3 (k).`,
    `Từ Z, đỉnh ${unvisited} gần nhất là W, ZW = 1 (nghìn đồng).`,
    `Hết đỉnh ${unvisited}, quay về U: WU = 3.`,
  ], tsp); });
});
describe('R2 category 4: reachable, crossing edges and component slots', () => {
  it.each([
    ['Từ U chỉ đi được tới V (qua các cạnh UV).'],
    ['Giữa nhóm U, V và nhóm W, Z không có cạnh nào.'],
    ['Đồ thị không liên thông, có 2 thành phần liên thông.'],
  ])('%j', (...texts) => { check(texts, disconnected); });
});
describe('R2 category 5: grouped degrees and theorem prose', () => {
  it.each([
    ['U, V có', 'bậc 3, W, Z có bậc 3.', 'Tổng bậc hai đỉnh không kề nhau không nhỏ hơn 4.', 'Theo định lí Ore, đồ thị có chu trình Hamilton.'],
    ['Các đỉnh U và V có bậc 3,', 'W và Z có', 'bậc 3 nên theo định lí Dirac, đồ thị có chu trình Hamilton.'],
    ['U, V, W, Z có', 'bậc 3.', 'Theo định lí Ore, đồ thị có chu trình Hamilton.'],
  ])('%j', (...texts) => { check(texts, { ...postman, task: { type: 'hamilton', want: 'cycle' } }); });
});
describe('R2 category 6: example walks, title and wrapped route', () => {
  it.each([
    ['Ví dụ: U → V → Z → W → U', 'Tổng chi phí: 1+3+1+3=8.'],
    ['Hành trình xuất phát từ U:', 'U → V →', 'Z → W → U', 'Tổng chi phí: 1+3+1+3=8.'],
    ['Ví dụ: hành trình xuất phát từ U:', 'U - V; V - Z;', 'Z - W; W - U.', 'Tổng chi phí: 1+3+1+3=8.'],
  ])('%j', (...texts) => { check(texts, tsp); });
});
describe('R2 category 7: time calculation headings and question constants', () => {
  it.each([
    ['Thời gian đi: 33/40 (giờ) = 33/40 · 60 = 49,5 phút', 'Tổng thời gian: 49,5 + 90 = 139,5 phút.'],
    ['Thời gian di chuyển = 33/40 (giờ) = 33/40 × 60 = 49,5 phút', 'Thời gian cả chuyến: 90 + 49,5 = 139,5 phút.'],
    ['Thời gian đi:', '33/40 (giờ) = 33/40 · 60 = 49,5 phút.', 'Tổng thời gian là 49,5 + 90 = 139,5 phút.'],
  ])('%j', (...texts) => { check(texts, tsp, ['Quãng đường 33 km, vận tốc 40 km/h, dừng 90 phút.']); });
});
describe('R2 category 8: three-line plans and wrapped additive conclusions', () => {
  it.each([
    ['Để quay trở lại điểm xuất phát,', 'ta cần tìm đường đi ngắn nhất', 'về đỉnh U theo thuật toán Dijkstra.', 'Quãng đường ngắn nhất phải đi', 'là 16 + 2 = 18 m.'],
    ['Ta cần tìm đường đi ngắn nhất', 'từ đỉnh Z trở', 'về đỉnh U theo thuật toán Dijkstra.', 'Tổng quãng đường nhỏ nhất', 'là 16+2=18 m.'],
    ['Để quay về điểm đầu và có đường đi ngắn nhất,', 'ta cần tìm một đường đi từ Z', 'về đỉnh U theo thuật toán Dijkstra.', 'Vậy quãng đường ngắn nhất mà xe phải đi', 'là 16+2=18 m.'],
  ])('%j', (...texts) => { check(texts); });
});
describe('R2 category 9: Euler named edges and adjuncts', () => {
  it.each([
    ['Mọi đỉnh đều có bậc chẵn (A bậc 2, B và E bậc 4).', 'Một chu trình Euler xuất phát từ A là ABaEbBCDEA (đi từ B đến E theo cạnh a, rồi từ E về B theo cạnh b)'],
    ['Chu trình Euler là ABaEbBCDEA', '(đi từ B đến E theo cạnh a, rồi từ E về B theo cạnh b).'],
    ['Một chu trình Euler là ABaEbBCDEA (đi từ B đến E theo cạnh a,', 'rồi từ E về B theo cạnh b).'],
  ])('%j', (...texts) => { check(texts, euler); });
});

describe('R2 false-wrong regressions with no unchecked predecessor', () => {
  it.each(['Ta tính:', 'Ta có:', 'Khoảng cách:'])('distance list %s', title => {
    const spec = makeSpec(['P','Q','R','S'], [['P','Q',7], ['P','S',1], ['Q','S',9], ['Q','R',2], ['R','P',3]], { type: 'postman', start: 'P' });
    const parsed = check([`${title} d(P, Q) = 5, d(P, S) = 1,`, 'd(Q, S) = 6.'], spec);
    expect(parsed.steps.map(step => step.claim)).toMatchObject([
      { type: 'shortest_length', from: 'P', to: 'Q', value: 5 },
      { type: 'shortest_length', from: 'P', to: 'S', value: 1 },
      { type: 'shortest_length', from: 'Q', to: 'S', value: 6 },
    ]);
    const bad = parse([`${title} d(P, Q) = 5, d(P, S) = 1,`, 'd(Q, S) = 7.'], spec);
    expect(gradeWork(spec, bad)).toMatchObject({ result: { verdict: 'SAI', errorCode: 'SAI_PHEP_TINH' }, firstErrorLines: [1] });
  });
  it.each(['Thứ tự đi:', 'Lần lượt:', 'Hành trình:'])('segment route %s', title => {
    const spec = makeSpec(['P','Q','R','S'], [['P','Q',1], ['Q','R',1], ['R','P',1], ['P','S',1]], { type: 'postman', start: 'P' });
    const parsed = check([`${title} P - Q; Q - R; R - P;`, 'P - S; S - P.'], spec);
    expect(parsed.steps).toHaveLength(1);
    expect(parsed.steps[0]!.claim).toMatchObject({ type: 'walk', vertices: ['P','Q','R','P','S','P'] });
    expect(parse([`${title} P - Q; Q - R;`, 'P - S; S - P.'], spec).unchecked).toEqual([0,1]);
  });
});

describe('R2 adjunct safety, error provenance and supplied SGK examples', () => {
  it('grades the H2 causal Euler sentence including its parenthesized conclusion', () => {
    const spec = makeSpec(['A','B','C','D','E'], [
      ['A','C',1], ['A','D',1], ['A','E',1], ['B','C',1], ['B','D',1], ['B','E',1], ['C','E',1], ['D','E',1],
    ], { type: 'euler', want: 'path' });
    check(['Vì các đỉnh A, B, C, D đều có bậc lẻ nên theo Định lí 1, G không có chu trình Euler (và không có cả đường đi Euler).'], spec);
    check(['Một chu trình Euler xuất phát từ A là ABaEbBCDEA (đi từ B đến E theo cạnh a, rồi từ E về B theo cạnh b)'], euler);
  });
  it.each([
    ['Các đỉnh U và V đều có bậc lẻ (bậc 2).'],
    ['Đỉnh bậc lẻ: U và Q.'],
    ['(4) Ghép U–Q và W–Z: 1+1=2', 'Chọn cách (4).'],
    ['Từ U, đỉnh chưa thăm gần nhất là Q, UQ=1 (k).'],
    ['Từ U chỉ đi được tới V (qua các cạnh UW).'],
    ['Tổng bậc hai đỉnh không kề nhau có lẽ không nhỏ hơn 4.'],
    ['Ví dụ: U - V; W - Z.'],
    ['Thời gian đi: 33/999 (giờ) = 33/999 · 60 = 2 phút.'],
    ['Ta cần tìm đường ngắn nhất', 'Lời giải riêng', 'về đỉnh U theo thuật toán Dijkstra.'],
  ])('keeps unknown, contradictory or unrelated slots unchecked: %j', (...texts) => {
    expect(parse(texts, texts[0]!.startsWith('Từ U,') ? tsp : postman).unchecked.length).toBeGreaterThan(0);
  });
  it('grades supported errors at their own line, without an unchecked predecessor', () => {
    const cases: [string[], ProblemSpec, string][] = [
      [['d UV=1', '(4) Ghép U–V và V–Z: 1+3=4'], postman, 'HIEU_SAI_DE'],
      [['d UV=1', '(4) Ghép U–V và W–Z: 2+1=3'], postman, 'SAI_PHEP_TINH'],
      [['(4) Ghép U–W và V–Z: 3+3=6', 'Chọn cách (4).'], postman, 'SAI_LUA_CHON'],
      [['d UV=1', 'U và V là hai đỉnh bậc chẵn (bậc 2).'], postman, 'SAI_PHEP_TINH'],
      [['d UV=1', 'Chỉ có đỉnh bậc lẻ: U và V.'], postman, 'BO_SOT'],
      [['Từ U, đỉnh chưa thăm gần nhất là V, UV=1 (k).', 'Từ V, đỉnh chưa đi qua gần nhất là W, VW=4 (k).'], tsp, 'SAI_LUA_CHON'],
      [['Từ U, đỉnh chưa thăm gần nhất là V, UV=1 (k).', 'Từ V, đỉnh chưa thăm gần nhất là Z, VZ=9 (k).'], tsp, 'SAI_PHEP_TINH'],
      [['Thời gian đi: 33/40 (giờ) = 33/40 · 60 = 49,5 phút', 'Tổng thời gian: 49,5+90=140 phút.'], tsp, 'SAI_PHEP_TINH'],
    ];
    for (const [texts, spec, errorCode] of cases) {
      const parsed = parse(texts, spec, ['Quãng đường 33 km, vận tốc 40, dừng 90 phút.']);
      expect(parsed.unchecked, JSON.stringify(parsed)).toEqual([]);
      expect(gradeWork(spec, parsed)).toMatchObject({ result: { verdict: 'SAI', errorCode }, firstErrorLines: [1] });
    }
  });
  it('does not let the old slot parser attach another subject’s scalar', () => {
    expect(parse(['Ta tính: d(U, V)=1, số cạnh=6.']).steps).toEqual([]);
    expect(parse(['Ta tính: d(U, V)=1, số cạnh=6.']).unchecked).toEqual([0]);
  });
});

describe('R2 incremental parse equivalence', () => {
  it('invalidates text, confidence, vocabulary, regions, tables and distant references', () => {
    const cached = createWorkParser();
    const variants = [
      ['(4) Ghép U–V và W–Z: 1+1=2', 'Chọn cách (4).', 'Các đỉnh U, V có bậc lẻ (bậc 3).'],
      ['(4) Ghép U–W và V–Z: 3+3=6', 'Chọn cách (4).', 'Các đỉnh U, V có bậc lẻ (bậc 3).'],
      ['(4) Ghép U–W và V–Z: 3+3=6', 'Lời giải riêng', 'Chọn cách (4).'],
      ['Thứ tự đi: U-V; V-Z;', 'Z-W; W-U.', 'Tổng chi phí: 1+3+1+3=8.'],
      ['Thứ tự đi: U-V; V-Z;', 'W-Z; Z-U.', 'Tổng chi phí: 1+3+1+3=8.'],
      ['Ta cần tìm đường ngắn nhất từ U đến', 'đỉnh W.', 'Lời giải.'],
      ['Lời giải.', 'Lời giải.', 'Lời giải.'],
    ];
    for (const texts of variants) for (const conf of [1, 0.4, 1]) for (const spec of [postman, tsp]) {
      const lines = linesOf(texts).map(line => ({ ...line, conf, alternatives: [line.text + '?'] }));
      const vocabulary = vocabularyOf(spec);
      expect(cached(lines, vocabulary)).toEqual(parseWork(lines, vocabulary));
      lines[1]!.region = 'question';
      expect(cached(lines, vocabulary)).toEqual(parseWork(lines, vocabulary));
    }
  });
  it('does not expose cached mutable claims to callers', () => {
    const cached = createWorkParser(), vocabulary = vocabularyOf(postman), lines = linesOf(['d UV=1']);
    const first = cached(lines, vocabulary);
    first.steps[0]!.claim.raw = 'changed'; first.unchecked.push(999);
    expect(cached(lines, vocabulary)).toEqual(parseWork(lines, vocabulary));
  });
  it('invalidates table shape, thresholds and numerical question provenance', () => {
    const cached = createWorkParser();
    for (const texts of [
      ['Đỉnh bắt đầu | Chu trình | Tổng', 'U | UVZWU | 8', 'V | VUZWV | 10'],
      ['Đỉnh bắt đầu | Chu trình | Tổng', 'U | UWZVU | 8', 'V | VUZWV | 10'],
      ['Thời gian đi: 33/40 (giờ) = 33/40 · 60 = 49,5 phút', 'Tổng thời gian: 49,5+90=139,5 phút.'],
    ]) for (const question of [['Quãng đường 33 km, vận tốc 40, dừng 90 phút.'], []]) for (const confThreshold of [0.85, 0.95]) {
      const vocabulary = vocabularyOf(tsp, question);
      const lines = linesOf(texts).map(line => ({ ...line, conf: 0.9, ...(texts[0]!.includes('|') ? { region: 'table' as const } : {}) }));
      expect(cached(lines, vocabulary, { confThreshold })).toEqual(parseWork(lines, vocabulary, { confThreshold }));
    }
  });
});
