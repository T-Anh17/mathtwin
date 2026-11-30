import { describe, expect, it } from 'vitest';
import type { ProblemSpec } from '@mathtwin/core';
import { gradeWork, parseWork, vocabularyOf } from '../src/index.js';

const graph: ProblemSpec['graph'] = { directed: false, vertices: ['K', 'L', 'M', 'N'].map((id) => ({ id, label: id })), edges: [
  { id: 'kl', u: 'K', v: 'L', w: 7 }, { id: 'lm', u: 'L', v: 'M', w: 8 },
  { id: 'mk', u: 'M', v: 'K', w: 9 }, { id: 'mn', u: 'M', v: 'N', w: 6 },
] };
const postman: ProblemSpec = { graph, task: { type: 'postman', start: 'K' }, questionFormat: 'tu_luan' };
const path: ProblemSpec = { ...postman, task: { type: 'shortest_path', from: 'K', to: 'M' } };
const tsp: ProblemSpec = { ...postman, graph: { ...graph, edges: [...graph.edges,
  { id: 'kn', u: 'K', v: 'N', w: 10 }, { id: 'ln', u: 'L', v: 'N', w: 12 },
] }, task: { type: 'tsp', start: 'K', method: 'optimal' } };
const parse = (texts: string[], spec = postman, conf = 1) => parseWork(texts.map((text, index) => ({ text, index, page: 0, conf, alternatives: [] })), vocabularyOf(spec));
const grade = (texts: string[], spec = postman) => gradeWork(spec, parse(texts, spec));
const bad = (texts: string[], spec: ProblemSpec, line: number, code: string) => expect(grade(texts, spec)).toMatchObject({ result: { verdict: 'SAI', errorCode: code }, firstErrorLines: expect.arrayContaining([line]) });

describe('R2: subject slots and paraphrases prepared before the rewrite', () => {
  it.each(['Tổng các cạnh', 'Tổng trọng số của các cạnh', 'Tổng đ.dài các cạnh', 'Tổng t.số cạnh'])('binds %s to weights, never cardinality', (title) => {
    const text = [`${title}: KL+LM+MK+MN`, '=7+8+9+6=30'];
    expect(grade(text).result.verdict).toBe('DUNG');
    expect(parse(text).steps.some((s) => s.claim.type === 'edge_count')).toBe(false);
    bad([text[0]!, '=8+7+9+6=30'], postman, 1, 'HIEU_SAI_DE');
    expect(parse([`${title}: chưa rõ = 30`]).unchecked).toContain(0);
  });
  it.each(['S = KL+LM+MK+MN =', 'KL+LM+MK+MN =', 'Tổng các cạnh: KL+LM+MK+MN'])('accepts the same edge slot after %s', (first) => {
    expect(grade([first, '7+8+9+6=30 nghìn đồng']).result.verdict).toBe('DUNG');
  });
  it.each(['Đường lặp (ngắn nhất)', 'Lặp lại', 'Đi lại', 'Nhân đôi'])('binds a duplicate route after %s', (title) => {
    expect(grade([`${title} N → M: 6`]).result.verdict).toBe('DUNG');
    bad([`${title} N → M: 7`], postman, 0, 'SAI_PHEP_TINH');
    expect(parse([`${title} N → M hoặc M → N: 6`]).unchecked).toContain(0);
  });
  const euler = [
    ['Đường đi Euler từ M về N: MKLMN và tổng độ dài', 'là: 9+7+8+6=30'],
    ['Đường đi Euler', 'từ M đến N: M → K → L', '→ M → N', 'Có tổng độ dài là:', '9+7+8+6=30 (giờ)'],
    ['Đg Euler: MKLMN', 'tổng độ dài:', '9+7+8+6=30 nghìn đồng'],
  ];
  it.each(euler)('preserves Euler meaning across grammatical wraps: %j', (...texts) => {
    expect(grade(texts).result.verdict).toBe('DUNG');
    const changed = texts.map((text) => text.replace('9+7+8+6=30', '9+7+8+6=31'));
    bad(changed, postman, changed.length - 1, 'SAI_PHEP_TINH');
  });
  it.each([
    ['Xét các đường (ứng viên):', 'K → L → M', '7+8=15', 'K-M = 9', 'K-M là đường đi ngắn nhất, dài 9'],
    ['Đi theo K → L → M = 7+8=15; K → M = 9', 'Đường đi ngắn nhất: K-M, chi phí thấp nhất: 9 nghìn đồng'],
    ['K-L-M: 7+8=15; K-', 'M: 9', 'K-M là đường đi ngắn nhất có độ', 'dài: 9 (giờ)'],
  ])('reads independent shortest-path candidates and conclusions: %j', (...texts) => expect(grade(texts, path).result.verdict).toBe('DUNG'));
  it.each([
    ['Các chu trình (ứng viên)', 'K-L-M-N-K', '7+8+6+10=31', 'Chu trình K-L-M-N-K ngắn nhất: 31'],
    ['Lộ trình: K → L → M → N → K = 7+8+6+10=31; K-M-L-N-K = 9+8+12+10=39', 'Chu trình K-L-M-N-K là ngắn nhất (31)'],
    ['- Chu trình', 'K-L-M-N-K', 'Chi phí: 7+8+6+10=31 nghìn đồng', 'Chu trình K-L-M-N-K là ngắn nhất, thời gian: 31 (giờ)'],
  ])('reads TSP subject, route and arithmetic slots: %j', (...texts) => expect(grade(texts, tsp).result.verdict).toBe('DUNG'));
  it('reports a later candidate error on its own source line', () => bad(['K-L-M: 7+8=15; K-', 'M: 8'], path, 1, 'SAI_PHEP_TINH'));
  it('checks every pair on a semicolon-separated line', () => bad(['K-L-M: 7+8=15; K-M: 8'], path, 0, 'SAI_PHEP_TINH'));
  it.each(['(qua mỗi cạnh đúng 1 lần)', 'mỗi đỉnh đúng một lần)', 'đc quay về điểm đầu', 'đg sẽ qua mỗi cạnh', 'Có thể giải theo thuật toán Dijkstra'])('uses the qualitative guard for %s', (text) => {
    expect(grade([text, 'd(K)=2']).result.verdict).toBe('DUNG');
    expect(parse([text], postman, 0.3).unchecked).toContain(0);
  });
  it.each(['Không thể quay lại', 'Qua K rồi kết thúc ở L', 'Đi qua KL đúng 1 lần', 'Kết thúc ở K. (qua mỗi cạnh đúng 1 lần)'])('never hides an unsupported assertion: %s', (text) => {
    expect(grade([text, 'd(K)=2']).result.verdict).not.toBe('DUNG');
    expect(parse([text]).ignored.some((line) => line.reason === 'prose')).toBe(false);
  });
  it.each([
    ['M và N là hai đỉnh bậc lẻ'],
    ['M, N (bậc 3 và 1) là 2 đỉnh bậc lẻ'],
    ['Đồ thị có 2', 'bậc lẻ là M và N'],
  ])('reads odd subjects on either side of the list: %j', (...texts) => expect(grade(texts).result.verdict).toBe('DUNG'));
  it.each(['Các đỉnh K, L có bậc 2', 'K và L có 2 bậc', 'K, L đều có bậc 2'])('reads a shared degree: %s', (text) => {
    expect(grade([text]).result.verdict).toBe('DUNG');
    bad([text.replace('2', '4')], postman, 0, 'SAI_PHEP_TINH');
  });
  it.each(['Tổng các cạnh:', 'Tổng chi phí:', 'Tổng độ dài của các cạnh:'])('clears %s at intervening prose', (title) => {
    const parsed = parse([title, 'Lời chú thích riêng', '7+8+9+6=30']);
    expect(parsed.unchecked).toContain(2);
    expect(parsed.steps.some((s) => s.claim.type === 'postman_base_length')).toBe(false);
  });
  it.each(['K-L-M: 7+?=15', 'Chu trình: K-L hoặc M-N', 'Tổng các cạnh: KL+LM =7+8+9=24', 'Các đỉnh K, L có bậc 2 hoặc 4'])('keeps incomplete or competing slots unchecked: %s', (text) => expect(parse([text]).unchecked).toContain(0));
  it.each(['từ K và kết thúc ở N (qua mỗi cạnh đúng 1 lần)', 'Bắt đầu từ K và kết thúc tại N', 'Đường đi Euler từ K đến N'])('does not accept incorrect Euler endpoints: %s', (text) => expect(grade([text, 'd(K)=2']).result.verdict).not.toBe('DUNG'));
  it('keeps extra quantitative and negative parentheses for verification', () => {
    expect(grade(['M và N (bậc 4 và 1) là hai đỉnh bậc lẻ']).result.verdict).not.toBe('DUNG');
    expect(parse(['M và N (không kề nhau) là hai đỉnh bậc lẻ']).unchecked.length).toBeGreaterThan(0);
  });
  it.each([
    ['Có thể dựng đường đi Euler bắt đầu từ M và', 'kết thúc ở N (qua mỗi cạnh đúng 1 lần)'],
    ['Hai đỉnh bậc lẻ là M và N, do đó đường đi Euler bắt đầu', 'từ M và kết thúc ở N (mỗi cạnh đúng một lần)'],
    ['Đường đi Euler từ M đến N: MKLMN'],
  ])('verifies endpoint assertions rather than ignoring them: %j', (...texts) => {
    expect(grade(texts).result.verdict).toBe('DUNG');
    expect(grade(texts.map((text) => text.replace(/từ M/u, 'từ K'))).result.verdict).not.toBe('DUNG');
  });
  it.each([
    ['Xét đường từ K đến M', 'K-L-M = 7+8=15; K-M = 9'],
    ['Ta tìm đường đi ngắn nhất từ N đến', 'M.', 'Đường lặp: N-M: 6'],
    ['Đường đi ngắn nhất từ N → M theo thuật', 'toán Dijkstra.', 'Đi lại N-M có độ dài 6'],
  ])('binds endpoint introductions only to the immediate route: %j', (...texts) => expect(grade(texts, texts[0]!.includes('K đến M') ? path : postman).result.verdict).toBe('DUNG'));
  it.each(['Mọi đỉnh đều bậc chẵn (theo hình vẽ)', 'Tất cả các đỉnh đều có bậc chẵn (quan sát)', 'Các đỉnh đều bậc chẵn'])('reads an all-even subject: %s', (text) => {
    const spec = { ...postman, graph: { ...graph, vertices: graph.vertices.slice(0, 3), edges: graph.edges.slice(0, 3) } };
    expect(grade([text], spec).result.verdict).toBe('DUNG');
    expect(grade([text]).result.verdict).toBe('SAI');
  });
  it.each(['Tổng trọng số ban đầu:', 'Tổng độ dài các cạnh:', 'Tổng chi phí của các cạnh:'])('retains an explicit base subject: %s', (title) => expect(grade([title, 'S=7+8+9+6=30']).result.verdict).toBe('DUNG'));
  it.each(['Quãng đường ngắn nhất:', 'Vậy tuyến đường đi ngắn nhất là:', 'Chi phí thấp nhất:'])('retains a scalar total subject: %s', (title) => expect(grade([title, '30+6=36 nghìn đồng']).result.verdict).toBe('DUNG'));
  it.each(['Đường lặp:', 'Xét đường đi từ N đến M:', 'Đường đi Euler từ M đến N:'])('does not carry endpoint slots over prose after %s', (title) => {
    expect(grade([title, 'Ghi chú riêng', 'K-L-M: 7+8=15']).result.verdict).not.toBe('DUNG');
  });
  it.each([
    ['Chu trình cần tìm: K-L-M-N-M-K có độ', 'dài: 30+6=36 (m) = 0,036 km'],
    ['Hành trình K → L → M → N → M → K', 'có độ dài là 30+6=36 m = 0,036 km'],
    ['Chu trình KLMNMK, thời gian: 30+6=36 (giờ)'],
  ])('retains the original postman total through wrappers and conversion: %j', (...texts) => {
    expect(grade(texts).result.verdict).toBe('DUNG');
    bad(texts.map((text) => text.replace('30+6=36', '30+7=37')), postman, texts.length - 1, 'SAI_LUA_CHON');
  });
  it.each(['Tổng các cạnh:', 'S =', 'Tổng độ dài các cạnh:'])('handles a repeated whole-route edge slot after %s', (title) => {
    expect(grade([`${title} KL+LM+MK+MN+NM =`, '7+8+9+6+6=36']).result.verdict).toBe('DUNG');
    bad([`${title} KL+LM+MK+MN+NM =`, '7+8+9+6+7=37'], postman, 1, 'HIEU_SAI_DE');
  });
  it.each(['K-L; L-M: 7+8=15', 'K -> L; L -> M = 7+8=15', 'Đi theo K-L; L-M có độ dài: 7+8=15'])('reads connected two-vertex segments as one route: %s', (text) => {
    expect(grade([text], path).result.verdict).toBe('DUNG');
    bad([text.replace('7+8', '8+7')], path, 0, 'HIEU_SAI_DE');
  });
  it.each(['qua mỗi cạnh đúng 1 lần và quay về đỉnh xuất phát K', 'Cạnh đúng một lần và quay về điểm K', 'Mỗi cạnh đúng 1 lần, quay về K'])('retains route anchors after qualitative quantifiers: %s', (text) => {
    const spec = { ...postman, graph: { ...graph, vertices: graph.vertices.slice(0, 3), edges: graph.edges.slice(0, 3) } };
    const texts = [text, 'Một tuyến đường:', 'K-L-M-K'];
    expect(grade(texts, spec).result.verdict).toBe('DUNG');
    expect(grade([text.replace(/K$/u, 'L'), ...texts.slice(1)], spec).result.verdict).not.toBe('DUNG');
  });
  it.each(['K-L; N-M', 'Chu trình Euler xuất phát từ N'])('keeps unsupported segments or assertions unchecked: %s', (text) => expect(parse([text], path).unchecked).toContain(0));
  it('grades the now-supported parity premise and its incorrect Euler conclusion', () => {
    bad(['M và N là hai đỉnh bậc lẻ nên không có đường đi Euler'], path, 0, 'SAI_DIEU_KIEN');
  });
  it.each(['Mọi đỉnh đều bậc chẵn và K là đỉnh cô lập', 'Các đỉnh đều bậc chẵn (nhưng K có bậc 0)', 'Mọi đỉnh đều bậc chẵn nhưng chưa liên thông'])('does not erase a sibling assertion after even parity: %s', (text) => expect(parse([text]).unchecked).toContain(0));
  it.each([
    ['Lộ trình 6: K-L-M-N-K=7+8+6+10=31; Lộ trình 8: K-M-L-N-K=9+8+12+10=39'],
    ['Lộ trình 6: K → L → M → N → K: 7+8+6+10=31; Lộ trình 8: K-M-L-', 'N-K:9+8+12+10=39'],
    ['Lộ trình 6: KLMNK:7+8+6+10=31; Lộ trình 8: KMLNK:9+8+12+10=39'],
  ])('registers every numbered candidate on a logical line: %j', (...texts) => {
    expect(grade([...texts, 'Lộ trình 6 ngắn nhất: 31'], tsp).result.verdict).toBe('DUNG');
    bad([...texts, 'Lộ trình 8 ngắn nhất: 39'], tsp, texts.length, 'KET_LUAN_KHONG_SUY_RA');
    expect(grade([...texts.map((text) => text.replace('Lộ trình 8', 'Lộ trình 6')), 'Lộ trình 6 ngắn nhất: 31'], tsp).result.verdict).toBe('CAN_XAC_NHAN');
  });
  it.each(['Đồ thị có bốn cạnh', 'Đồ thị đã cho có bốn cạnh', 'Đồ thị có 4 cạnh'])('preserves quantity claims instead of treating %s as prose', (text) => expect(grade([text]).result.verdict).toBe('DUNG'));
  it('keeps an unsupported written quantity unchecked', () => expect(parse(['Có ba cạnh ở đâu đó']).unchecked).toContain(0));
});
