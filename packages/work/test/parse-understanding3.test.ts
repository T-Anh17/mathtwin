import { describe, expect, it } from 'vitest';
import type { ProblemSpec } from '@mathtwin/core';
import { gradeWork, parseWork, vocabularyOf, applyWorkAnswers } from '../src/index.js';
import type { WorkLine } from '../src/index.js';

const graph: ProblemSpec['graph'] = { directed: false, vertices: ['U', 'V', 'W', 'Z'].map(id => ({ id: `id${id}`, label: id })), edges: [
  ['U', 'V', 1], ['U', 'W', 3], ['U', 'Z', 4], ['V', 'W', 4], ['V', 'Z', 3], ['W', 'Z', 1],
].map(([u, v, w], i) => ({ id: `e${i}`, u: `id${u}`, v: `id${v}`, w: Number(w) })) };
const postman: ProblemSpec = { graph, task: { type: 'postman', start: 'idU' }, questionFormat: 'tu_luan' };
const tsp: ProblemSpec = { ...postman, task: { type: 'tsp', method: 'both', start: 'idU' } };
const linesOf = (texts: string[], conf = 1): WorkLine[] => texts.map((text, index) => ({ text, index, page: 0, conf, alternatives: [] }));
const parse = (texts: string[], spec = postman, question: string[] = [], conf = 1) => parseWork(linesOf(texts, conf), vocabularyOf(spec, question));
const graded = (texts: string[], spec = postman, question: string[] = []) => gradeWork(spec, parse(texts, spec, question));
const wrong = (texts: string[], at: number, code: string, spec = postman, question: string[] = []) => expect(graded(texts, spec, question)).toMatchObject({ result: { verdict: 'SAI', errorCode: code }, firstErrorLines: [at] });

describe('H1 lexical distances and perfect pairings', () => {
  it.each(['Như vậy: Tổng trọng số ban đầu', 'Tổng trọng số ban đầu', 'Ta có: Tổng trọng số ban đầu'])('joins wrapped base sums: %s', title => {
    const texts = [`${title} = 1+3+4+`, '4+3+1 = 16 km'];
    expect(graded(texts).result.verdict).toBe('DUNG');
    expect(parse([texts[0]!, 'Lời giải riêng', texts[1]!]).unchecked).toContain(2);
  });
  it.each(['Cộng chi phí nhân đôi tối ưu', 'Thêm chi phí đi lặp tối ưu', 'Cộng chi phí đi lại tối ưu'])('binds the duplication header only to the next total: %s', title => {
    const texts = ['TH4: d UV+d WZ=2', 'chọn TH4', `${title} = 2 km => tổng`, '= 16+2=18 km'];
    expect(graded(texts).result.verdict).toBe('DUNG');
    wrong(texts.map((s, i) => i === 2 ? s.replace('= 2 km', '= 3 km') : s), 2, 'SAI_PHEP_TINH');
    expect(parse([texts[0]!, texts[1]!, 'Lời giải riêng', texts[2]!, texts[3]!]).unchecked).toContain(3);
    expect(parse([texts[0]!, texts[1]!, 'Tổng quan cách khác', texts[2]!, texts[3]!]).unchecked).toContain(3);
    expect(parse([...texts.slice(0, 3), 'Lời giải riêng', texts[3]!]).unchecked).toContain(4);
  });
  it.each(['d(U, V) = 1', 'd U,V = 1', 'd UV = 1, d WZ = 1'])('checks shortest distance slots: %s', text => {
    expect(graded([text]).result.verdict).toBe('DUNG');
    wrong([text.replace('= 1', '= 7')], 0, 'SAI_PHEP_TINH');
  });
  it.each([
    'TH4: d(U,V) + d(W,Z) = 2',
    'Trường hợp 4: d UV + d WZ = 1+1=2',
    'TH 4: U,V và W,Z, ta có d U,V + d W,Z = 2',
  ])('checks each pairing and its chosen reference: %s', text => {
    expect(graded([text, 'Ta chọn trường hợp 4']).result.verdict).toBe('DUNG');
    wrong([text, 'TH5: d UW + d VZ = 6', 'chọn TH 5'], 2, 'SAI_LUA_CHON');
  });
  it('reports incomplete pairing, wrong distance term and wrong sum on their own lines', () => {
    wrong(['d UV = 1', 'TH1: d UV + d VZ = 4'], 1, 'HIEU_SAI_DE');
    wrong(['d UV = 1', 'TH1: d UV + d WZ = 2+0=2'], 1, 'SAI_PHEP_TINH');
    wrong(['d UV = 1', 'TH1: d UV + d WZ = 1+1=3'], 1, 'SAI_PHEP_TINH');
  });
  it.each(['chọn TH 9', 'TH1: d UQ + d WZ = 2', 'TH1: U,W và V,Z, ta có d UV + d WZ = 2'])('leaves unsupported pairs/references unchecked: %s', text => expect(parse([text]).unchecked).toContain(0));
  it('rejects reused numbers and does not carry a pairing through an unrelated line', () => {
    expect(parse(['TH1: d UV + d WZ = 2', 'TH1: d UW + d VZ = 6', 'chọn TH1']).unchecked).toContain(2);
    expect(parse(['TH1: d UV + d WZ = 2', 'Lời giải riêng', 'chọn TH1']).unchecked).toContain(2);
  });
  it.each(['Đi lại cạnh U,V và W,Z', 'Chọn đi lại cạnh UV và WZ', 'Ta chọn đi lại cạnh U,V và W,Z với tổng độ dài là 2'])('checks duplicated pairs: %s', text => expect(graded([text]).result.verdict).toBe('DUNG'));
});

describe('H2 vertex sets', () => {
  it.each([
    ['U, V có bậc 3,', 'các đỉnh W, Z có 3 bậc'],
    ['U, V có bậc 3 và', 'W, Z có bậc 3'],
    ['U, V, W có bậc 3 và Z có', 'bậc 3'],
  ])('checks wrapped groups without losing subjects: %j', (...texts) => expect(graded(texts).result.verdict).toBe('DUNG'));
  it.each(['Các đỉnh U, V, W, Z đều có bậc lẻ', 'U, V, W, Z có bậc lẻ', 'Mọi đỉnh đều có bậc lẻ'])('checks parity: %s', text => expect(graded([text]).result.verdict).toBe('DUNG'));
  it('reports parity and exclusive omission at the asserted line', () => {
    wrong(['d U = d V = 3', 'Các đỉnh U, W có bậc chẵn'], 1, 'SAI_PHEP_TINH');
    wrong(['d U = d V = 3', 'Chỉ có đỉnh U là bậc lẻ'], 1, 'BO_SOT');
  });
  it.each(['U, V có bậc 3 và W, Z có 3 bậc', 'd U = d V = d W = d Z = 3', 'Các đỉnh U, V có bậc 3, các đỉnh W, Z có bậc 3'])('checks grouped degrees: %s', text => expect(graded([text]).result.verdict).toBe('DUNG'));
  it('does not discard a conclusion following a grouped degree', () => {
    wrong(['U, V có bậc 3 nên đồ thị có chu trình Euler'], 0, 'SAI_DIEU_KIEN');
  });
  it.each(['Các đỉnh U hoặc V có bậc lẻ', 'Chỉ có đỉnh Q có bậc chẵn', 'd U = d Q = 3'])('keeps an ambiguous/unknown set unchecked: %s', text => expect(parse([text]).unchecked).toContain(0));
  const disconnected: ProblemSpec = { ...postman, task: { type: 'connectivity' }, graph: { ...graph, edges: [graph.edges[0]!, graph.edges[5]!] } };
  it.each(['Từ U đi được tới V', 'Từ U chỉ đi được tới V', 'Từ U đến được V'])('checks reachability: %s', text => expect(graded([text], disconnected).result.verdict).toBe('DUNG'));
  it.each(['Không có cạnh nào từ U, V sang W, Z', 'Không có cạnh từ U và V tới W và Z', 'Không có cạnh nào từ U,V đến W,Z'])('checks absence of crossing edges: %s', text => expect(graded([text], disconnected).result.verdict).toBe('DUNG'));
  it('checks a disconnected witness and false reachability', () => {
    expect(graded(['Đồ thị không liên thông, chẳng hạn giữa hai đỉnh U và Z không có đường đi'], disconnected).result.verdict).toBe('DUNG');
    wrong(['Từ U đi được tới Z'], 0, 'KET_LUAN_KHONG_SUY_RA', disconnected);
    wrong(['Không có cạnh từ U sang V'], 0, 'KET_LUAN_KHONG_SUY_RA', disconnected);
    expect(parse(['Từ U đi tới V hoặc W'], disconnected).unchecked).toContain(0);
  });
});

describe('H3 prose nearest neighbor', () => {
  it.each(['Từ U, đỉnh gần nhất là V, UV = 1 nghìn đồng', 'Từ U đỉnh gần nhất là V, UV = 1 k', 'Từ U, đỉnh chưa đến gần nhất là V, UV = 1 đ'])('checks chosen vertex and written weight: %s', text => {
    expect(graded([text], tsp).result.verdict).toBe('DUNG');
    wrong([text.replace('= 1', '= 7')], 0, 'SAI_PHEP_TINH', tsp);
    wrong([text.replace('là V', 'là W').replace('UV', 'UW')], 0, 'SAI_LUA_CHON', tsp);
  });
  it('checks the return as a closed tour, not another nearest choice', () => {
    const texts = ['Từ U, đỉnh gần nhất là V, UV = 1 k', 'Từ V, đỉnh chưa đến gần nhất là Z, VZ = 3 k', 'Từ Z, đỉnh chưa đến gần nhất là W, ZW = 1 k', 'Đến đây hết đỉnh chưa đến, vì vậy quay về U, WU = 3 k'];
    expect(graded(texts, tsp).result.verdict).toBe('DUNG');
    expect(parse(texts, tsp).steps.filter(s => s.claim.type === 'nn_step')).toHaveLength(3);
    expect(parse([texts[3]!], tsp).unchecked).toContain(0);
  });
  it('does not guess the erased selection', () => expect(parse(['Từ U, đỉnh ———— V, UV = 1 k'], tsp).unchecked).toContain(0));
  it('does not retain an NN return route through unrelated text', () => {
    expect(parse(['Từ U, đỉnh gần nhất là V, UV=1k', 'Lời giải riêng', 'quay về U, VU=1k'], tsp).unchecked).toContain(2);
  });
  it.each([
    ['Vậy có 2 chu trình UVZWU, WZVUW thỏa mãn đề bài và chi', 'phí thấp nhất là 8 nghìn đồng.'],
    ['Các chu trình UVZWU, WZVUW có chi phí nhỏ nhất là 8 k'],
    ['Vậy các chu trình UVZWU, WZVUW đều có chi phí thấp nhất là 8 ngđ'],
  ])('checks all named minimum tours: %j', (...texts) => {
    expect(graded(texts, tsp).result.verdict).toBe('DUNG');
    expect(parse(texts.map(s => s.replace('UVZWU', 'UQZWU')), tsp).unchecked.length).toBeGreaterThan(0);
  });
  it.each(['ngđ', 'k', 'nghìn đồng'])('checks tour costs with currency %s', suffix => {
    expect(graded([`Tổng chi phí theo chu trình UVZWU là 1+3+1+3=8 (${suffix})`], tsp).result.verdict).toBe('DUNG');
  });
  it('checks each independent table tour', () => {
    const lines = linesOf(['Đỉnh bắt đầu | Chu trình | Tổng', 'U | UVZWU | 8', 'V | VUZWV | 10']).map(line => ({ ...line, region: 'table' as const }));
    const p = parseWork(lines, vocabularyOf(tsp));
    expect(gradeWork(tsp, p).result.verdict).toBe('DUNG');
    expect(gradeWork(tsp, parseWork(lines.map(l => l.index === 2 ? { ...l, text: 'V | VUZWV | 11' } : l), vocabularyOf(tsp)))).toMatchObject({ result: { verdict: 'SAI' }, firstErrorLines: [2] });
  });
});

describe('H4 provenance and calculations', () => {
  it.each(['m', '(m)', 'M'])('checks inline conversion following a graph sum: %s', sourceUnit => {
    const text = `Tổng trọng số ban đầu = 1+3+4+4+3+1 = 16 ${sourceUnit} = 0,016 km`;
    expect(graded([text]).result.verdict).toBe('DUNG');
    wrong([text.replace('0,016', '0,017')], 0, 'SAI_PHEP_TINH');
  });
  it('preserves written rounding precision and decimal arithmetic', () => {
    expect(graded(['0,1+0,2=0,3'], postman, ['0,1 0,2']).result.verdict).toBe('DUNG');
    wrong(['1,21≈1,20'], 0, 'SAI_PHEP_TINH', postman, ['1,21']);
    expect(parse(['60++=1']).unchecked).toContain(0);
  });
  it('asks instead of sourcing a number from a claim that core skipped', () => {
    const unweighted: ProblemSpec = { ...postman, graph: { ...graph, edges: graph.edges.map(({ w: _w, ...edge }) => edge) }, task: { type: 'elements' } };
    const g = graded(['Đường đi ngắn nhất từ U đến V dài 123', '123+60=183'], unweighted);
    expect(g.result.verdict).toBe('CAN_XAC_NHAN');
  });
  it.each(['1000 m = 1 km', '60 phút = 1 giờ', '60 giây = 1 phút'])('checks fixed conversions: %s', text => {
    const g = graded([text]);
    expect(g.result.verdict).toBe('DUNG');
    expect(g.result.notes.some(note => note.includes('chỉ kiểm phép tính'))).toBe(true);
    wrong([text.replace('= 1', '= 2')], 0, 'SAI_PHEP_TINH');
  });
  it.each(['6/4 · 60 = 90', '6 : 4 × 60 = 90', '(6 + 6)/4*60 = 180'])('checks pure arithmetic: %s', text => expect(graded([text], postman, ['Các số 6 và 4']).result.verdict).toBe('DUNG'));
  it('checks arithmetic and approximations at the correct line', () => {
    wrong(['6/4 · 60 = 91'], 0, 'SAI_PHEP_TINH', postman, ['6, 4']);
    expect(graded(['6/4 · 60 = 90', '90 + 9,5 = 99,5 phút ≈ 100 phút'], postman, ['6 4 9,5']).result.verdict).toBe('DUNG');
    wrong(['6/4 · 60 = 90', '90 + 9,5 = 99,5 phút ≈ 101 phút'], 1, 'SAI_PHEP_TINH', postman, ['6 4 9,5']);
  });
  it('checks fraction time conversion with every constant sourced', () => {
    expect(graded(['Thời gian = 6/4 (giờ) = 6/4 · 60 = 90 ph.'], postman, ['6 4']).result.verdict).toBe('DUNG');
  });
  it('uses typed earlier values, clears immediate conversion at barriers', () => {
    const texts = ['Tổng trọng số ban đầu = 1+3+4+4+3+1=16 m', '= 0,016 km'];
    expect(graded(texts).result.verdict).toBe('DUNG');
    wrong([texts[0]!, '= 0,017 km'], 1, 'SAI_PHEP_TINH');
    expect(parse([texts[0]!, 'Lời giải riêng', texts[1]!]).unchecked).toContain(2);
    expect(parse(['= 0,016 km']).unchecked).toContain(0);
    expect(parse(['123+60=183']).unchecked).toContain(0);
    expect(parse(['60 kg = 1 phút']).unchecked).toContain(0);
    expect(parse(['123+60=183'], postman, ['Đỉnh v123']).unchecked).toContain(0);
  });
  it('does not source constants from unparsed or struck text', () => {
    expect(parse(['Đại lượng lạ 123', '123+60=183']).unchecked).toContain(1);
    const lines = linesOf(['123+60=183', '123+60=183']); lines[0]!.struck = true;
    expect(parseWork(lines, vocabularyOf(postman)).unchecked).toContain(1);
  });
});

describe('H5 multiline syntax and barriers', () => {
  it.each(['Quãng đường ngắn nhất phải đi', 'Vậy quãng đường ngắn nhất mà xe phải đi', 'Tổng quãng đường nhỏ nhất'])('binds a standalone scalar to its immediate conclusion: %s', title => {
    expect(graded([title, 'là 18 km.']).result.verdict).toBe('DUNG');
    expect(parse([title, 'Lời giải riêng', 'là 18 km.']).unchecked).toContain(2);
  });
  it.each([
    ['Để quay trở lại điểm đầu và có đường ngắn nhất,', 'ta cần tìm đường ngắn nhất từ đỉnh W đến', 'đỉnh U.'],
    ['Ta cần tìm đường ngắn nhất từ Z đến', 'đỉnh V.'],
    ['Ta cần tìm đường ngắn nhất từ U tới', 'đỉnh W.'],
  ])('joins planning to its full endpoint: %j', (...texts) => {
    expect(parse(texts).unchecked).toEqual([]);
    expect(parse(texts, postman, [], 0.4).unchecked.length).toBeGreaterThan(0);
    expect(parse([...texts, 'U = ?']).unchecked).toContain(texts.length);
  });
  it.each([['UVZWU'], ['U → V →', 'Z → W', '→ U'], ['U - V; V - Z; Z - W; W - U']])('joins a candidate walk without losing length: %j', (...route) => {
    expect(graded(['Chu trình:', ...route, 'Tổng chi phí: 1+3+1+3=8'], tsp).result.verdict).toBe('DUNG');
  });
  it('does not bind a scalar through unrelated content', () => {
    expect(parse(['Quãng đường ngắn nhất phải đi', 'Lời giải khác', 'là 18 km']).unchecked).toContain(2);
  });
});

describe('H6 named parallel Euler edges', () => {
  const euler: ProblemSpec = { ...postman, task: { type: 'euler', want: 'circuit', start: 'idU' }, graph: { ...graph, vertices: graph.vertices.slice(0, 3), edges: [
    { id: 'uv', u: 'idU', v: 'idV' }, { id: 'aId', name: 'p', u: 'idV', v: 'idW' },
    { id: 'bId', name: 'q', u: 'idV', v: 'idW' }, { id: 'vv', u: 'idV', v: 'idV' }, { id: 'vu', u: 'idV', v: 'idU' },
  ] } };
  it.each([
    'Một chu trình Euler xuất phát từ U là UVpWqVVU',
    'Chu trình Euler là UVpWqVVU (đi từ V đến W theo cạnh p, rồi từ W về V theo cạnh q)',
    'Một chu trình Euler là UVpWqVVU (từ W về V theo cạnh q)',
  ])('retains explicit named edge ids and redundant notes: %s', text => {
    expect(graded([text], euler).result.verdict).toBe('DUNG');
    expect(parse([text], euler).steps[0]?.claim).toMatchObject({ type: 'walk', edgeIds: expect.arrayContaining(['{"name":"p"}', '{"name":"q"}']) });
  });
  it('keeps contradictory notes and lexical ambiguity unchecked', () => {
    expect(parse(['Chu trình Euler là UVpWqVVU (từ V đến W theo cạnh q)'], euler).unchecked).toContain(0);
    const ambiguous = { ...euler, graph: { ...euler.graph, vertices: [...euler.graph.vertices, { id: 'uvId', label: 'UV' }] } };
    expect(parse(['Chu trình Euler là UVpWqVVU'], ambiguous).unchecked).toContain(0);
  });
});

describe('H7 bounded lexical work and regrading', () => {
  it('finishes ambiguous dead suffixes and repeated confirmation under the CI budget', () => {
    const ambiguous: ProblemSpec = { ...tsp, graph: { ...graph, vertices: [...graph.vertices, { id: 'uu', label: 'UU' }] } };
    const lines = linesOf(['Chu trình Euler là ' + 'U'.repeat(36) + 'Q', ...Array.from({ length: 16 }, () => 'Từ U, đỉnh gần nhất là V, UV = 1 k')]);
    lines.forEach((line, i) => { line.alternatives = [line.text + '?', line.text + '!', 'nhãn không đọc được']; if (i > 1) line.region = 'question'; });
    let current = lines;
    for (let i = 0; i < 4; i++) {
      const start = performance.now();
      const result = gradeWork(ambiguous, parseWork(current, vocabularyOf(ambiguous)));
      expect(performance.now() - start).toBeLessThan(3000);
      expect(result.result.verdict).toBe('CAN_XAC_NHAN');
      const q = result.questions[0]!;
      current = applyWorkAnswers(current, q.lines.map(line => ({ line, text: current.find(l => l.index === line)!.text })));
    }
  });
});
