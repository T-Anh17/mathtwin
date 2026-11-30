import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import type { Claim, ProblemSpec } from '@mathtwin/core';
import { applyWorkAnswers, createWorkParser, gradeWork, parseWork, vocabularyOf } from '../src/index.js';
import type { WorkLine, WorkTruth } from '../src/index.js';

const makeSpec = (labels: string[], edges: [string, string, number, string?][], task: ProblemSpec['task']): ProblemSpec => ({
  graph: { directed: false, vertices: labels.map(id => ({ id, label: id })), edges: edges.map(([u,v,w,name], i) => ({ id: `e${i}`, u,v,w, ...(name ? { name } : {}) })) }, task, questionFormat: 'tu_luan',
});
const postman = makeSpec(['U','V','W','Z'], [['U','V',1], ['U','W',3], ['U','Z',4], ['V','W',4], ['V','Z',3], ['W','Z',1]], { type: 'postman', start: 'U' });
const O = makeSpec(['P','Q','R','S'], [['P','Q',2], ['Q','R',3], ['R','S',1], ['S','P',6], ['P','R',6]], { type: 'postman', start: 'P' });
const K = makeSpec(['P','Q','R','S'], [['P','Q',2], ['Q','R',3], ['R','S',4], ['S','P',5], ['P','R',6], ['Q','S',7]], { type: 'hamilton', want: 'cycle' });
const T = makeSpec(['P','Q','R','S'], [['P','Q',2], ['Q','R',3], ['R','S',4], ['S','P',5], ['P','R',9], ['Q','S',8]], { type: 'tsp', method: 'nearest_neighbor', start: 'P' });
const tsp: ProblemSpec = { ...postman, task: { type: 'tsp', method: 'both', start: 'U' } };
const disconnected = makeSpec(['U','V','W','Z'], [['U','V',1], ['V','W',1]], { type: 'connectivity' });
const ore = makeSpec(['U','V','W','Z'], [['U','V',1], ['V','W',1], ['W','Z',1], ['Z','U',1]], { type: 'hamilton', want: 'cycle' });
const euler = makeSpec(['A','B','C','D','E'], [['A','B',1], ['B','E',1,'a'], ['E','B',1,'b'], ['B','C',1], ['C','D',1], ['D','E',1], ['E','A',1]], { type: 'euler', want: 'circuit', start: 'A' });
const linesOf = (texts: string[]): WorkLine[] => texts.map((text,index) => ({ text,index,page:0,conf:1,alternatives:[] }));
const parse = (texts: string[], spec = postman) => parseWork(linesOf(texts), vocabularyOf(spec));
const check = (texts: string[], spec = postman) => {
  const parsed = parse(texts, spec);
  expect(parsed.unchecked, JSON.stringify(parsed)).toEqual([]);
  expect(gradeWork(spec, parsed).result.verdict, JSON.stringify(parsed)).toBe('DUNG');
  return parsed;
};
const wrong = (texts: string[], at: number, spec = postman) => {
  const parsed = parse(texts, spec);
  const result = gradeWork(spec, parsed);
  expect(result, JSON.stringify(parsed)).toMatchObject({ result: { verdict: 'SAI' }, firstErrorLines: expect.arrayContaining([at]) });
  expect(Math.min(...result.firstErrorLines!)).toBe(at);
};

// Self-authored rewrites, independent of dev/held-out wording. Each of the nine
// review categories has three complete correct examples and a localized error.
describe('R3 category 1: parity, numeric degree notes and sibling clauses', () => {
  it('reads numeric degree followed by its parity note and another degree', () => {
    check(['Các đỉnh U, V đều có bậc 3 (bậc lẻ), đỉnh W có bậc 3.']);
  });
  it('reads an inverted subject followed by a duplication predicate', () => {
    check(['P và R là hai đỉnh bậc lẻ, đi lặp lại đường P–Q–R.'], O);
  });
  it('keeps function parentheses inside a subordinate degree chain', () => {
    check(['Các đỉnh U và V đều có bậc lẻ (d(U) = d(V) = 3).']);
  });
  it('grades the erroneous sibling on its actual source line', () => {
    wrong(['U và V là hai đỉnh bậc lẻ.', 'Các đỉnh W, Z đều có bậc 5 (bậc lẻ).'], 1);
  });
  it('asks about contradictory or unknown adjuncts', () => {
    for (const text of ['Đỉnh U có bậc 3 (bậc chẵn).', 'Đỉnh U có bậc 3 (bậc chưa rõ).']) expect(parse([text]).unchecked).toEqual([0]);
  });
});
describe('R3 category 2: noun headings and wrapped distance lists', () => {
  it.each([
    ['Bảng khoảng cách:', 'd(U, V) = 1, d(U, W) = 3,', 'd(W, Z) = 1.'],
    ['Những độ dài cần xét: d UV = 1,', 'd UW = 3, d WZ = 1.'],
    ['Khoảng cách giữa các cặp:', 'd(U, W) = 3,', 'd(V, Z) = 3.'],
  ])('%j', (...texts) => { expect(check(texts).steps).toHaveLength(texts.join('').includes('d WZ') || texts.join('').includes('d(W, Z)') ? 3 : 2); });
  it('keeps error provenance across the heading and comma wrap', () => {
    wrong(['Những độ dài cần xét:', 'd(U, V)=1,', 'd(W, Z)=9.'], 2);
  });
  it('does not carry a title across an unrelated proposition', () => {
    const parsed = parse(['Bảng khoảng cách:', 'Lời giải riêng.', 'số cạnh = 6.']);
    expect(parsed.steps.some(step => step.claim.type === 'shortest_length')).toBe(false);
  });
});
describe('R3 category 3: item labels, parenthesized pairs and chosen references', () => {
  it.each([
    ['Các cách ghép cặp:', 'TH 7: (U, V) và (W, Z): 1 + 1 = 2', 'Chọn TH 7 vì nhỏ nhất, đi lặp lại các đường U → V và W → Z.'],
    ['Các cách ghép cặp:', 'TH 3: (U, W) và (V, Z): 3+3=6', 'TH 8: (U, V) và (W, Z): 1+1=2', 'Chọn cách (8) có tổng nhỏ nhất 2 km.'],
    ['(6) Ghép U–V và W–Z: 1+1=2', 'Chọn cách (6) có tổng nhỏ nhất 2 m.'],
  ])('%j', (...texts) => { check(texts); });
  it('rejects the nonoptimal chosen case on the selection line', () => {
    wrong(['TH 3: (U, W) và (V, Z): 3+3=6', 'Chọn TH 3 vì nhỏ nhất, đi lặp lại các đường U → W và V → Z.'], 1);
  });
  it('asks if the item reference is missing or crosses unrelated prose', () => {
    for (const texts of [['Chọn cách (6) có tổng nhỏ nhất 2 km.'], ['TH 6: (U,V) và (W,Z): 1+1=2', 'Lời giải riêng.', 'Chọn TH 6 vì nhỏ nhất.']]) expect(parse(texts).unchecked).toContain(texts.length - 1);
  });
});
describe('R3 category 4: nearest neighbor subject synonyms and parenthesized units', () => {
  it.each([
    ['Từ U, láng giềng gần nhất là V, UV = 1 (km).', 'Từ V, đỉnh chưa thăm gần nhất là Z, VZ = 3 (km).'],
    ['Từ U, đỉnh gần nhất là V, UV = 1 (m).', 'Từ V, láng giềng chưa đi qua gần nhất là Z, VZ = 3 (m).'],
    ['Từ U, láng giềng chưa đến gần nhất là V, UV = 1 (ngđ).', 'Từ V, láng giềng chưa thăm gần nhất là Z, VZ = 3 (k).'],
  ])('%j', (...texts) => { expect(check(texts, tsp).steps.filter(s => s.claim.type === 'nn_step')).toHaveLength(2); });
  it('grades a wrong nearest neighbor on the second step', () => {
    wrong(['Từ U, láng giềng gần nhất là V, UV = 1 (km).', 'Từ V, láng giềng chưa thăm gần nhất là W, VW = 4 (km).'], 1, tsp);
  });
  it('asks when the destination is unreadable', () => { expect(parse(['Từ U, láng giềng gần nhất là ?, UV = 1 (km).'], tsp).unchecked).toEqual([0]); });
});
describe('R3 category 5: reachable object lists and component conclusions', () => {
  it.each([
    ['Từ U chỉ đi tới được V và W (qua các cạnh UV, VW).'],
    ['Từ W chỉ đi đến được U và V (qua các cạnh WV, VU).'],
    ['Từ U chỉ đi được tới V và W (qua các cạnh UV, VW).', 'Vậy đồ thị không liên thông, có 2 thành phần liên thông.'],
  ])('%j', (...texts) => { check(texts, disconnected); });
  it('grades an incorrect component count on its own line', () => {
    wrong(['Từ U chỉ đi tới được V và W (qua các cạnh UV, VW).', 'Vậy đồ thị không liên thông, có 3 thành phần liên thông.'], 1, disconnected);
  });
  it('keeps an unknown edge note unchecked', () => { expect(parse(['Từ U chỉ đi tới được V và W (qua các cạnh UX).'], disconnected).unchecked).toEqual([0]); });
  it('does not constrain an explanatory edge to the endpoints of a requested path', () => {
    const spec: ProblemSpec = { ...disconnected, task: { type: 'path', from: 'U', to: 'W' } };
    expect(gradeWork(spec, parse(['Từ U đi tới được V và W (qua các cạnh UV, VW).'], spec)).result.verdict).not.toBe('SAI');
  });
});
describe('R3 category 6: grouped degrees, wrapped predicate and Ore premise', () => {
  it.each([
    ['Các đỉnh U và V có', 'bậc 2, các đỉnh W và Z có bậc 2.', 'Tổng bậc của hai đỉnh không kề nhau bất kì đều không nhỏ hơn 4.', 'Theo định lí Ore, đồ thị có chu trình Hamilton.'],
    ['U, V, W và Z có', 'bậc 2.', 'Tổng bậc hai đỉnh không kề nhau bất kì không nhỏ hơn 4.', 'Theo định lý Ore, đồ thị có chu trình Hamilton.'],
    ['U và W có bậc 2, V và Z có', 'bậc 2.', 'Tổng bậc của hai đỉnh không kề nhau đều ít nhất 4.', 'Theo định lí Ore, đồ thị có chu trình Hamilton.'],
  ])('%j', (...texts) => { expect(check(texts, ore).steps.some(s => s.claim.type === 'vertex_count')).toBe(false); });
  it('grades a false degree bound as a theorem premise, never a vertex count', () => {
    wrong(['U, V, W, Z có bậc 2.', 'Tổng bậc của hai đỉnh không kề nhau bất kì đều không nhỏ hơn 5.', 'Theo định lí Ore, đồ thị có chu trình Hamilton.'], 1, ore);
  });
  it('does not assert the theorem from a weaker true numerical bound', () => {
    const spec = makeSpec(['U','V','W','Z'], [['U','V',1], ['V','W',1], ['W','Z',1]], { type: 'hamilton', want: 'cycle' });
    check(['Tổng bậc của hai đỉnh không kề nhau đều không nhỏ hơn 2.'], spec);
    wrong(['Tổng bậc của hai đỉnh không kề nhau đều không nhỏ hơn 2.', 'Theo định lí Ore, đồ thị có chu trình Hamilton.'], 1, spec);
  });
  it('asks about unknown labels in the grouped degree slot', () => { expect(parse(['Các đỉnh U và X có', 'bậc 2.'], ore).unchecked).toContain(0); });
});
describe('R3 category 7: example-introduced walks with arrows and continuation', () => {
  it.each([
    ['Ví dụ:', 'U → V → Z → W → U', 'Tổng chi phí: 1+3+1+3=8.'],
    ['Ví dụ: U → V →', 'Z → W → U', 'Tổng chi phí: 1+3+1+3=8.'],
    ['Ví dụ: hành trình xuất phát từ U:', 'U → V → Z →', 'W → U', 'Tổng chi phí: 1+3+1+3=8.'],
  ])('%j', (...texts) => { check(texts, tsp); });
  it('grades copied weights on the arithmetic source line', () => {
    wrong(['Ví dụ:', 'U → V → Z → W → U', 'Tổng chi phí: 1+9+1+3=14.'], 2, tsp);
  });
  it('does not turn an example title into an answer context', () => { expect(parse(['Ví dụ:', 'Lời giải riêng.', 'là 8 km.'], tsp).unchecked).toContain(2); });
});
describe('R3 category 8: additive conclusion in the following line', () => {
  it.each([
    ['Vậy quãng đường phải đi', 'là 16 + 2 = 18 m.'],
    ['Tổng quãng đường nhỏ nhất của hành trình', 'là 16+2=18 km.'],
    ['Quãng đường ngắn nhất mà xe phải đi', 'là 16 + 2 = 18 m.'],
  ])('%j', (...texts) => { check(texts); });
  it('grades an erroneous conclusion at the numeric line', () => { wrong(['Vậy quãng đường phải đi', 'là 16+2=19 m.'], 1); });
  it('does not carry a conclusion through an unrelated line', () => { expect(parse(['Quãng đường ngắn nhất mà xe phải đi', 'Lời giải riêng.', 'là 16+2=18 m.']).unchecked).toContain(2); });
});
describe('R3 category 9: named Euler edges and multiline explanatory parentheses', () => {
  it.each([
    ['Chu trình Euler là ABaEbBCDEA (đi từ B đến E', 'theo cạnh a, rồi từ E về B theo cạnh b).'],
    ['Một chu trình Euler xuất phát từ A là ABaEbBCDEA', '(đi từ B đến E theo cạnh a,', 'rồi từ E về B theo cạnh b).'],
    ['Một chu trình Euler là ABaEbBCDEA (đi từ B đến E', 'theo cạnh a, rồi từ E về B', 'theo cạnh b).'],
  ])('%j', (...texts) => { expect(check(texts, euler).steps[0]!.claim).toMatchObject({ type: 'walk', edgeIds: expect.any(Array) }); });
  it('grades an unclosed Euler route on its route line', () => {
    wrong(['Mọi đỉnh đều có bậc chẵn.', 'Chu trình Euler là ABaEbBCDE (đi từ B đến E theo cạnh a,', 'rồi từ E về B theo cạnh b).'], 1, euler);
  });
  it('asks when the note contradicts a named edge', () => {
    expect(parse(['Chu trình Euler là ABaEbBCDEA (đi từ B đến E theo cạnh b,', 'rồi từ E về B theo cạnh a).'], euler).unchecked).toEqual([0,1]);
  });
});

describe('R3 safety 1a–1e', () => {
  it.each(['Theo định lí Dirac, đồ thị có ít nhất 1 chu trình Hamilton.', 'Theo định lí Dirac, đồ thị G có ít nhất 1 chu trình Hamilton.'])('1a never throws for %s', text => {
    const parsed = parse([text], K);
    expect(parsed.unchecked).toEqual([]);
    expect(gradeWork(K, parsed).result.verdict).toBe('DUNG');
  });
  it('1a fuzzes 600 deterministic generated strings from vocabulary, foreign labels and numbers', () => {
    const tokens = ['Theo', 'định lí', 'Dirac', 'Ore', 'đồ thị', 'G', 'ít nhất', 'chu trình', 'Hamilton', 'bậc', 'lẻ', '(', ')', '=', ',', 'P', 'Q', 'X99', 'ζ', '0', '1', '97', '→'];
    fc.assert(fc.property(fc.array(fc.constantFrom(...tokens), { minLength: 1, maxLength: 24 }), words => {
      const lines = linesOf([words.join(' ')]);
      const vocab = vocabularyOf(K);
      expect(() => parseWork(lines, vocab)).not.toThrow();
      expect(() => createWorkParser()(lines, vocab)).not.toThrow();
    }), { seed: 20261130, numRuns: 600 });
  });
  it('1a contains pathological nesting at the public boundary', () => {
    const text = '(' .repeat(15000) + '1' + ')'.repeat(15000);
    expect(() => parse([text])).not.toThrow();
    expect(parse([text]).unchecked).toEqual([0]);
  });
  it.each(['Chu trình P–Q–R–S–P qua mỗi đỉnh 1 lần.', 'Đồ thị có ít nhất 1 chu trình Hamilton.', 'Đồ thị có 1 thành phần liên thông.'])('1b keeps unrelated numbers out of vertex count: %s', text => {
    const parsed = parse([text], K);
    expect(parsed.steps.some(s => s.claim.type === 'vertex_count')).toBe(false);
    expect(gradeWork(K, parsed).result.verdict).not.toBe('SAI');
  });
  it.each(['Đồ thị có 4 đỉnh.', 'Số đỉnh là 4.', '4 đỉnh.'])('1b preserves cardinality slots: %s', text => { expect(parse([text], K).steps.map(s => s.claim)).toContainEqual(expect.objectContaining({ type: 'vertex_count', value: 4 })); });
  it.each(['Lộ trình', 'Hành trình', 'Đường đi', 'Đường'])('1c distinguishes shortest subroutes for %s', noun => {
    for (const endpoint of ['về', 'đến', 'tới']) {
      const parsed = check([`${noun} ngắn nhất từ R ${endpoint} P là R → Q → P, dài 3 + 2 = 5.`], O);
      expect(parsed.steps.some(s => s.claim.type === 'walk' && s.claim.kind === 'postman_tour')).toBe(false);
      expect(parsed.steps.some(s => s.claim.type === 'final_answer')).toBe(false);
      // A shortest subroute need not connect two odd vertices or be selected
      // for duplication; do not accidentally grade it as a matching decision.
      const segment = check([`${noun} ngắn nhất từ R ${endpoint} S là R → S, dài 1.`], O);
      expect(segment.steps.some(s => s.claim.type === 'postman_duplicate')).toBe(false);
    }
  });
  it('1c joins the split noun and endpoint before classifying a route', () => {
    const parsed = check(['Lộ', 'trình ngắn nhất từ R về', 'P là R → Q → P, dài 3+2=5.'], O);
    expect(parsed.steps.some(s => s.claim.type === 'walk' && s.claim.kind === 'postman_tour')).toBe(false);
  });
  it('1d and 1e keep a return length separate and merge listed duplicate edges', () => {
    const parsed = check(['Đường ngắn nhất từ R đến P là RQP, độ dài 5. Các cạnh đi lặp là RQ, QP.'], O);
    expect(parsed.steps.filter(s => s.claim.type === 'postman_duplicate').map(s => s.claim)).toEqual([
      expect.objectContaining({ vertices: ['R','Q','P'] }),
    ]);
    expect(parsed.steps.some(s => s.claim.type === 'final_answer')).toBe(false);
    for (const text of ['Vậy độ dài đường quay về là 5.', 'Vậy độ dài đường lặp là 5.']) {
      const reading = parse([text], O);
      expect(reading.steps.some(s => s.claim.type === 'final_answer')).toBe(false);
      expect(gradeWork(O, reading).result.verdict).not.toBe('SAI');
    }
    expect(parse(['Các cạnh đi lặp là RQ, PS.'], O).steps.map(s=>s.claim)).toMatchObject([
      {type:'postman_duplicate',vertices:['R','Q']},{type:'postman_duplicate',vertices:['P','S']},
    ]);
    for (const separator of [',', ' và ', ' với ']) {
      const parsed = check([`Các cạnh đi lặp là RQ${separator}QP.`], O);
      expect(parsed.steps).toHaveLength(1);
      expect(parsed.steps[0]!.claim).toMatchObject({ type: 'postman_duplicate', vertices: ['R','Q','P'] });
    }
    expect(parse(['TH 1: U-V-W-Z: 1+1=2']).unchecked).toEqual([0]);
  });
  it('1e asks to restore a skipped NN state update and still rejects an independent arithmetic error', () => {
    let lines = linesOf(['Từ P, đỉnh ??? Q, PQ = 2 (km).', 'Từ Q, đỉnh chưa thăm gần nhất là R, QR = 3 (km).']);
    lines = applyWorkAnswers(lines, [{ line: 0, skip: true }]);
    const graded = gradeWork(T, parseWork(lines, vocabularyOf(T)));
    expect(graded).toMatchObject({ result: { verdict: 'CAN_XAC_NHAN' }, questions: [{ kind: 'reading', lines: [0], options: [] }] });
    const arithmetic = [...lines.slice(0,1), ...linesOf(['Bậc Q = 9.']).map(line => ({ ...line, index: 1 }))];
    expect(gradeWork(T, parseWork(arithmetic, vocabularyOf(T))).result.verdict).toBe('SAI');
  });
  it('1e asks to restore skipped Dijkstra labels before rejecting a later state-dependent label', () => {
    const spec = makeSpec(['A','B','C','D'], [['A','B',2], ['A','D',20], ['B','C',5], ['C','D',10]], { type: 'shortest_path', from: 'A', to: 'D' });
    const lines = linesOf(['Khoanh A.', 'Từ B cập nhật nhãn C = 7 và từ C đổi D thành 17.', 'n_D = 7 + 10 = 17.']);
    const skipped = applyWorkAnswers(lines, [{ line:1, skip:true }]);
    expect(gradeWork(spec, parseWork(skipped, vocabularyOf(spec)))).toMatchObject({ result: { verdict: 'CAN_XAC_NHAN' }, questions: [expect.objectContaining({ kind: 'reading', lines: [1] })] });
  });
});

describe('R3 skip every asked line and regrade permitted repository fixtures', () => {
  const root = fileURLToPath(new URL('../../../testdata/', import.meta.url));
  const read = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
  const coreDirs = readdirSync(join(root, 'core'), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
  const correctFixtures = (families: string[]) => {
  const cases: { id: string; spec: ProblemSpec; lines: WorkLine[] }[] = [];
  // Explicit allowlist: no real/SGK holdouts, parser-test or prohibited reports.
  for (const family of families) {
    const dir = join(root, family);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const path = join(dir, entry.name);
      if (!existsSync(join(path,'work.json')) || !existsSync(join(path,'lines.json'))) continue;
      const truth = read<WorkTruth>(join(path,'work.json'));
      if (truth.expected.verdict !== 'DUNG') continue;
      const coreId = coreDirs.find(name => name.startsWith(entry.name.slice(0,3)));
      const specPath = existsSync(join(path,'truth.json')) ? join(path,'truth.json') : existsSync(join(path,'spec.json')) ? join(path,'spec.json') : join(root,'core',coreId ?? '', 'spec.json');
      cases.push({ id: `${family}/${entry.name}`, spec: read<ProblemSpec>(specPath), lines: read<WorkLine[]>(join(path,'lines.json')) });
    }
  }
  return cases;
  };
  const fixtureCases = correctFixtures(['work-text/dev', 'work-text-tables/dev', 'images-synthetic-hw']);
  for (const id of coreDirs) {
    const path = join(root,'core',id);
    if (read<{ grade?: { verdict: string } }>(join(path,'expected.json')).grade?.verdict !== 'DUNG') continue;
    fixtureCases.push({ id: `core/${id}`, spec: read<ProblemSpec>(join(path,'spec.json')), lines: linesOf(read<Claim[]>(join(path,'claims.json')).map(claim => claim.raw ?? '')) });
  }
  it('actually discovers the correct fixture corpus', () => { expect(fixtureCases.length).toBeGreaterThan(100); });
  it.each(fixtureCases)('$id', ({ spec, lines }) => {
    const parser = createWorkParser();
    for (let pass = 0; pass <= 4; pass++) {
      const result = gradeWork(spec, parser(lines, vocabularyOf(spec)));
      expect(result.result.verdict, JSON.stringify({ result, lines: lines.map(({ text, index, skipped }) => ({ text,index,skipped })), pass })).not.toBe('SAI');
      if (!result.questions.length) break;
      lines = applyWorkAnswers(lines, result.questions.flatMap(q => q.lines.map(line => ({ line, skip: true as const }))));
    }
  });
  it('checks both frozen test wording splits using aggregate counts only', () => {
    // These pre-existing synthetic wording splits are checked only after the
    // parser is frozen. Never print their text or use their wording to add rules.
    const fixtures = correctFixtures(['work-text/test', 'work-text-tables/test']);
    let falseWrong = 0;
    for (const fixture of fixtures) {
      let lines = fixture.lines;
      const parser = createWorkParser();
      for (let pass = 0; pass <= 4; pass++) {
        const result = gradeWork(fixture.spec, parser(lines, vocabularyOf(fixture.spec)));
        if (result.result.verdict === 'SAI') { falseWrong++; break; }
        if (!result.questions.length) break;
        lines = applyWorkAnswers(lines, result.questions.flatMap(q => q.lines.map(line => ({ line, skip: true as const }))));
      }
    }
    console.log('R3 frozen synthetic fixture totals:', { correct: fixtures.length, falseWrong });
    expect(fixtures.length).toBeGreaterThan(100);
    expect(falseWrong).toBe(0);
  }, 120000);
});
