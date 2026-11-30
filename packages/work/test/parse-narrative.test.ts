import { describe, expect, it } from 'vitest';
import type { ProblemSpec } from '@mathtwin/core';
import { gradeWork, parseWork, vocabularyOf } from '../src/index.js';
import type { WorkLine } from '../src/index.js';
import { writtenRoute } from '../src/parse/narrative.js';

const graph: ProblemSpec['graph'] = { directed: false, vertices: ['P', 'Q', 'R', 'S'].map((id) => ({ id, label: id })), edges: [
  { id: 'pq', u: 'P', v: 'Q', w: 2 }, { id: 'qr', u: 'Q', v: 'R', w: 3 },
  { id: 'rp', u: 'R', v: 'P', w: 4 }, { id: 'rs', u: 'R', v: 'S', w: 5 },
] };
const postman: ProblemSpec = { graph, task: { type: 'postman', start: 'P' }, questionFormat: 'tu_luan' };
const triangle: ProblemSpec = { ...postman, graph: { ...graph, vertices: graph.vertices.slice(0, 3), edges: graph.edges.slice(0, 3) } };
const path: ProblemSpec = { ...triangle, task: { type: 'shortest_path', from: 'P', to: 'R' } };
const tsp: ProblemSpec = { ...postman, graph: { ...graph, edges: [...graph.edges,
  { id: 'ps', u: 'P', v: 'S', w: 6 }, { id: 'qs', u: 'Q', v: 'S', w: 8 },
] }, task: { type: 'tsp', start: 'P', method: 'optimal' } };
const lines = (texts: string[]): WorkLine[] => texts.map((text, index) => ({ text, index, page: 0, conf: 1, alternatives: [] }));
const parse = (texts: string[], spec = postman) => parseWork(lines(texts), vocabularyOf(spec));
const check = (texts: string[], spec = postman) => gradeWork(spec, parse(texts, spec));
const claims = (texts: string[], spec = postman) => parse(texts, spec).steps.map((s) => s.claim);
const wrong = (texts: string[], spec: ProblemSpec, line: number, errorCode: string) => {
  expect(check(texts, spec)).toMatchObject({ result: { verdict: 'SAI', errorCode }, firstErrorLines: expect.arrayContaining([line]) });
};

describe('N1: original Euler routes and bounded postman lengths', () => {
  it.each([
    ['Một đường đi Euler từ P đến S là PQRPRS và tổng độ dài:', '2+3+4+5=14'],
    ['Đường đi Euler là: RPQRS với tổng độ dài đg', 'này là:', 'là: 4 + 2 + 3 + 5 = 14 cm'],
    ['Một chu trình Euler là:', 'P → Q → R → P và tổng độ dài của nó', '= 2 + 3 + 4 = 9 (giây)'],
  ])('reads lexical routes and sums: %j', (...text) => {
    const spec = text[0]!.includes('chu trình') ? triangle : postman;
    // First variant has a deliberately invalid route: parsed literally, never repaired.
    if (text[0]!.includes('PQRPRS')) {
      expect(claims(text, spec)[0]).toMatchObject({ type: 'walk', vertices: ['P', 'Q', 'R', 'P', 'R', 'S'] });
      expect(check(text, spec).result.verdict).toBe('SAI');
    } else expect(check(text, spec).result.verdict).toBe('DUNG');
  });
  it.each(['2 + 3 + 4 + 5 = 15', 'là 4 + 2 + 3 + 5 = 13 m'])('reports a base arithmetic error on its numeric line: %s', (sum) => {
    wrong(['Đường đi Euler là RPQRS và tổng độ dài:', sum], postman, 1, 'SAI_PHEP_TINH');
  });
  it.each([
    ['Đg đi ngắn nhất từ R -> S là RS: 5'],
    ['Đường đi ngắn nhất từ R đến S là RS và có', 'độ dài là 5 cm'],
    ['Quãng đường quay lại điểm R ngắn nhất là RS (5cm)'],
    ['Quãng đường quay lại đỉnh S ngắn nhất là: SR (5 giây)'],
  ])('recognizes the repeated path independently of the postman start: %j', (...text) => {
    expect(claims(text)[0]).toMatchObject(text[0]!.includes('ngắn nhất từ')
      ? { type: 'shortest_length', value: 5 }
      : { type: 'postman_duplicate', vertices: expect.arrayContaining(['R', 'S']) });
    expect(check(text).result.verdict).toBe('DUNG');
  });
  it('keeps cross-page continuation and numeric source location', () => {
    const source = lines(['Đường đi ngắn nhất từ S đến R là SR và có', 'độ dài là 6 cm']); source[1]!.page = 1;
    expect(gradeWork(postman, parseWork(source, vocabularyOf(postman)))).toMatchObject({ result: { verdict: 'SAI', errorCode: 'SAI_PHEP_TINH' }, firstErrorLines: [1] });
  });
  it('does not choose a compact segmentation using graph adjacency', () => {
    const vocab = { ...vocabularyOf(postman), vertexLabels: ['P', 'PP', 'Q'] };
    expect(writtenRoute('PPQ', vocab)).toBeUndefined();
    expect(parseWork(lines(['Đường đi Euler là PPQ và tổng độ dài:', '2+3=5']), vocab).unchecked.length).toBeGreaterThan(0);
  });
  it('does not use a route that conflicts with its explicit endpoints', () => {
    expect(parse(['Đường đi Euler từ P đến S là RPQRS']).unchecked).toEqual([0]);
  });
  it('retains an incorrectly copied term on the earlier wrapped arithmetic line', () => {
    wrong(['Đường đi Euler là RPQRS với tổng độ dài: 9+2', '+3+5=19'], postman, 0, 'HIEU_SAI_DE');
  });
  it('skips confident blank lines but never treats a doubtful blank as a continuation', () => {
    expect(check(['Đường đi Euler là RPQRS và tổng độ dài:', '', '4+2+3+5=14']).result.verdict).toBe('DUNG');
    const source = lines(['Đường đi Euler là RPQRS và tổng độ dài:', '', '4+2+3+5=14']); source[1]!.conf = 0.2;
    const parsed = parseWork(source, vocabularyOf(postman));
    expect(parsed.steps.some((s) => s.claim.type === 'postman_base_length')).toBe(false);
    expect(parsed.unchecked).toContain(1);
  });
  it.each(['Ghi chú riêng', 'Số cạnh = 4', 'x = ?', 'Chu trình:', 'Nên'])('does not leak Euler sum context across %s', (barrier) => {
    const parsed = parse(['Đường đi Euler là RPQRS và tổng độ dài:', barrier, '2 + 3 + 4 + 5 = 14']);
    expect(parsed.steps.some((s) => s.claim.type === 'postman_base_length')).toBe(false);
    expect(parsed.unchecked).toContain(2);
  });
  it.each(['Ghi chú riêng', 'Số cạnh = 4', 'x = ?'])('does not carry an Euler heading past %s', (barrier) => {
    const parsed = parse(['Đường đi Euler:', barrier, 'P-Q-R-S']);
    expect(parsed.steps.some((s) => s.claim.type === 'walk' && s.claim.kind === 'euler_path')).toBe(false);
  });
  it.each(['14 + 5 = 20', 'là 14 + 9 = 23'])('checks total arithmetic and nonoptimal duplication: %s', (sum) => {
    wrong(['Vậy tổng quãng đường đưa thư có thể đi ngắn nhất', sum], postman, 1, sum.includes('9') ? 'SAI_LUA_CHON' : 'SAI_PHEP_TINH');
  });
  it.each(['Tổng chi phí hành trình nhỏ nhất', 'Nên độ dài người đưa thư ngắn nhất là:'])('binds the total heading slots: %s', (heading) => expect(check([heading, '14+5=19']).result.verdict).toBe('DUNG'));
});

describe('N2: named edge sums', () => {
  it.each([
    ['PQ + QR + RP + RS', '= 2 + 3 + 4 + 5 = 14 (giây)'],
    ['QP + RQ + PR + SR = 2 + 3 + 4 + 5 = 14 cm'],
    ['PQ + QR + RP + RS + SR', '= 2 + 3 + 4 + 5 + 5', '= 19 m'],
    ['QP + RQ + PR + SR + RS = 2 + 3 + 4 + 5 + 5 = 19 (km)'],
  ])('grades the named original or whole-route sum: %j', (...text) => expect(check(text).result.verdict).toBe('DUNG'));
  it('binds each copied weight to its named edge even when the multiset and total are right', () => {
    wrong(['PQ+QR+RP+RS', '=3+2+4+5=14'], postman, 1, 'HIEU_SAI_DE');
    wrong(['PQ+QR+RP+RS+SR = 2+3+4+5+5=20'], postman, 0, 'SAI_PHEP_TINH');
  });
  it('rejects a nonoptimal even repeated subgraph', () => {
    wrong(['PQ+QR+RP+RS+SR+PQ+QP = 2+3+4+5+5+2+2=23'], postman, 0, 'SAI_LUA_CHON');
  });
  it.each([
    ['PQ+QR+RP+RS', '=2+3+4=9'],
    ['PQ+QR+RP+RS', 'Ghi chú riêng', '=2+3+4+5=14'],
    ['2+3+4+5+5=19'],
    ['Tổng quãng đường là:', '2+3+4+5+5=19'],
  ])('keeps ambiguous/mismatched/unbound sums unchecked: %j', (...text) => expect(parse(text).unchecked.length).toBeGreaterThan(0));
  it('keeps a return path that does not name its stated endpoint unchecked', () => expect(parse(['Quãng đường quay lại điểm P ngắn nhất là RS (5cm)']).unchecked).toContain(0));
  it.each(['Tổng quãng đường là:', 'Ta có tổng quãng đường'])('reads the next sum after %s', (heading) => {
    expect(check([heading, '2 + 3 + 4 + 5 = 14 cm']).result.verdict).toBe('DUNG');
  });
  it.each(['Tổng trọng số của các cạnh là:', 'Tổng độ dài đi qua tất cả tuyến đường'])('accepts repeated numeric weights under an explicit original-edge heading: %s', (heading) => {
    const equal: ProblemSpec = { ...postman, graph: { ...graph, edges: graph.edges.map((edge) => ({ ...edge, w: 2 })) } };
    expect(check([heading, '2+2+2+2=8'], equal).result.verdict).toBe('DUNG');
  });
});

describe('N3: prose degrees and odd vertices', () => {
  it.each([
    ['Đồ thị có hai đỉnh bậc lẻ là R và S, do đó'],
    ['Đồ thị chỉ có 2 đỉnh bậc lẻ R', 'và S nên có thể tìm đường đi Euler'],
  ])('reads the complete subject/list: %j', (...text) => expect(check(text).result.verdict).toBe('DUNG'));
  it.each(['với các đỉnh có bậc là: d(P) = d(Q) = 2', 'Các đỉnh có bậc là: deg(P) = deg(Q) = 2'])('binds chained degrees: %s', (text) => {
    expect(claims([text])).toHaveLength(2);
    expect(check([text]).result.verdict).toBe('DUNG');
    wrong([text.replace(/2$/u, '3')], postman, 0, 'SAI_PHEP_TINH');
  });
  it('grades a wrong odd list on its written line', () => wrong(['Đồ thị có hai đỉnh bậc lẻ là P và S'], postman, 0, 'BO_SOT'));
  it.each(['Đồ thị có 2 đỉnh bậc lẻ R hoặc S', 'với các đỉnh có bậc là: d(P) = d(Q) = ?'])('keeps unsupported bindings unchecked: %s', (text) => expect(parse([text]).unchecked).toContain(0));
  it.each(['Đồ thị không có 2 đỉnh bậc lẻ R và S', 'Có 18 cạnh và có 2 đỉnh bậc lẻ R và S'])('does not discard negation or an extra assertion: %s', (text) => expect(parse([text]).unchecked).toContain(0));
  it('does not drop a false Euler conclusion following a correct odd list', () => {
    expect(check(['Đồ thị có hai đỉnh bậc lẻ R và S nên không có đường đi Euler']).result.verdict).not.toBe('DUNG');
  });
});

describe('N4: confident qualitative prose', () => {
  it.each(['đúng một lần)', '(đi qua mỗi cạnh đúng một lần)', 'Để quay về điểm xuất phát, ta cần tìm đường đi theo thuật toán Dijkstra', 'Ta có:', 'Nên', 'Lời giải'])('ignores only confident prose: %s', (text) => {
    expect(check([text, 'd(P)=2']).result.verdict).toBe('DUNG');
    const source = lines([text]); source[0]!.conf = 0.3;
    expect(parseWork(source, vocabularyOf(postman)).ignored.some((item) => item.reason === 'prose')).toBe(false);
    expect(parseWork(source, vocabularyOf(postman)).unchecked).toContain(0);
  });
  it.each(['Tính thêm 87', 'PQ -> RS chưa biết'])('keeps unknown quantitative assertions unchecked: %s', (text) => expect(parse([text]).unchecked).toContain(0));
  it('does not hide a wrong degree after prose', () => wrong(['Ta có:', 'd(P)=3'], postman, 1, 'SAI_PHEP_TINH'));
});

describe('N5: candidate TSP tours and numbered conclusions', () => {
  it.each([
    ['Chu trình P-Q-R-S-P', '= PQ+QR+RS+SP = 2+3+5+6=16 cm', '⇒ Chu trình P-Q-R-S-P là ngắn nhất (16)'],
    ['Lộ trình 4: P -> R -> Q -> S -> P.', 'Q.đ 4: 4+3+8+6=21', 'Lộ trình 9: P-Q-R-S-P', 'Quãng đường 9: 2+3+5+6=16', '⇒ Lộ trình 9 ngắn nhất: 16 km'],
  ])('checks candidate lengths independently of optimality: %j', (...text) => expect(check(text, tsp).result.verdict).toBe('DUNG'));
  it('finds the first bad candidate term and a wrong selected tour', () => {
    wrong(['Lộ trình 4: P-Q-R-S-P', 'Q.đ 4: 3+2+5+6=16'], tsp, 1, 'HIEU_SAI_DE');
    wrong(['Lộ trình 4: P-R-Q-S-P', 'Q.đ 4: 4+3+8+6=21', '⇒ Lộ trình 4 ngắn nhất: 21 km'], tsp, 2, 'KET_LUAN_KHONG_SUY_RA');
  });
  it.each(['⇒ Lộ trình 88 ngắn nhất: 16 km', '⇒ Lộ trình 4 hoặc 9 ngắn nhất: 16 km'])('leaves an unresolved reference unchecked: %s', (text) => expect(parse([text], tsp).unchecked).toContain(0));
  it.each(['Ghi chú riêng', 'Số cạnh = 6', 'x = ?'])('does not bind a TSP length across %s', (barrier) => {
    const parsed = parse(['Chu trình P-Q-R-S-P', barrier, '= 2+3+5+6=16'], tsp);
    expect(parsed.steps.some((s) => s.claim.type === 'length')).toBe(false);
    expect(parsed.unchecked).toContain(2);
  });
  it.each(['Ghi chú riêng', 'Số cạnh = 6', 'x = ?'])('does not reuse a walk through the legacy total parser after %s', (barrier) => {
    const parsed = parse(['Chu trình P-Q-R-S-P', barrier, 'Tổng trọng số: 16'], tsp);
    expect(parsed.steps.some((s) => s.claim.type === 'length')).toBe(false);
    expect(parsed.unchecked).toContain(2);
  });
  it('does not attach a numbered length to a different tour', () => {
    const parsed = parse(['Lộ trình 4: P-Q-R-S-P', 'Q.đ 9: 2+3+5+6=16'], tsp);
    expect(parsed.steps.some((s) => s.claim.type === 'length')).toBe(false);
    expect(parsed.unchecked).toContain(1);
  });
  it('does not discard an edge list that contradicts the route', () => {
    const parsed = parse(['Chu trình P-Q-R-S-P', '= PR+QR+RS+SP = 2+3+5+6=16'], tsp);
    expect(parsed.steps).toEqual([]);
    expect(parsed.unchecked).toEqual([0, 1]);
  });
  it('does not resolve a duplicated tour number', () => {
    const parsed = parse(['Lộ trình 4: P-Q-R-S-P', 'Q.đ 4: 2+3+5+6=16', 'Lộ trình 4: P-R-Q-S-P', 'Q.đ 4: 4+3+8+6=21', '⇒ Lộ trình 4 ngắn nhất: 16 km'], tsp);
    expect(parsed.unchecked).toContain(4);
  });
  it('keeps conversions outside core as unchecked', () => {
    expect(check(['Lộ trình 4: P-Q-R-S-P', 'Q.đ 4: 2+3+5+6=16', '⇒ Lộ trình 4 ngắn nhất: 16 km', 'thời gian = 16/40 giờ'], tsp).result.verdict).toBe('CAN_XAC_NHAN');
  });
});

describe('N6: enumerated paths and their written arithmetic', () => {
  it.each([
    ['P -> Q -> R : 2+3=5', 'P-R: 4', 'P-R là đường đi ngắn nhất với tổng', 'trọng số là 4'],
    ['P-Q-R: 2 + 3 = 5 cm', 'P -> R là đường đi ngắn nhất, tổng trọng số bằng 4.'],
  ])('allows nonoptimal candidates but verifies the conclusion: %j', (...text) => expect(check(text, path).result.verdict).toBe('DUNG'));
  it.each(['P-Q-R: 3+2=5', 'P -> Q -> R : 2+3=6'])('reports the first incorrect term/sum: %s', (text) => wrong([text], path, 0, text.includes('3+2') ? 'HIEU_SAI_DE' : 'SAI_PHEP_TINH'));
  it('rejects a nonshortest conclusion', () => wrong(['P-Q-R là đường đi ngắn nhất với tổng trọng số là 5'], path, 0, 'KET_LUAN_KHONG_SUY_RA'));
  it.each(['P-Q-R : 2 + ? = 5', 'P-Q-R hoặc P-R: 4'])('keeps an ambiguous path/sum unchecked: %s', (text) => expect(parse([text], path).unchecked).toContain(0));
  it('does not reuse the previous path after independent prose', () => {
    const parsed = parse(['P-Q-R: 2+3=5', 'Ghi chú riêng', ', tổng trọng số bằng 4'], path);
    expect(parsed.unchecked).toContain(2);
    expect(parsed.steps.filter((s) => s.claim.type === 'length')).toHaveLength(1);
  });
});
