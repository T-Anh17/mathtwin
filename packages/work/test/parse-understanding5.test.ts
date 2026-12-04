import { describe, expect, it } from 'vitest';
import type { ProblemSpec } from '@mathtwin/core';
import { applyWorkAnswers, createWorkParser, gradeWork, parseWork, vocabularyOf } from '../src/index.js';
import type { WorkLine } from '../src/index.js';

const spec: ProblemSpec = {
  graph: { directed: false, vertices: ['P','Q','R','S'].map(id => ({id,label:id})),
    edges: [['P','Q',2],['Q','R',3],['R','P',4],['P','S',5]].map(([u,v,w],i) => ({id:`e${i}`,u:String(u),v:String(v),w:Number(w)})) },
  task: {type:'postman',start:'P'}, questionFormat:'tu_luan',
};
const linesOf = (texts: string[]): WorkLine[] => texts.map((text,index) => ({text,index,page:0,region:'solution',conf:1,alternatives:[]}));
const run = (lines: WorkLine[], problem = spec) => {
  const parsed = parseWork(lines,vocabularyOf(problem));
  return {parsed,graded:gradeWork(problem,parsed)};
};

describe('unfinished mathematical sentences around skipped decorations', () => {
  const heading = 'Vậy tổng quãng đường ngắn nhất phải đi';
  it.each(['SỔ TAY','TRANG VỞ','Ghi chú riêng'])('bridges an explicitly skipped decoration: %s', decoration => {
    const lines=linesOf([heading,decoration,'là 14 + 5 = 19']);
    lines[1]!.skipped=true;
    const {parsed,graded}=run(lines);
    expect(parsed.unchecked).toEqual([]);
    expect(graded.result.verdict).toBe('DUNG');
    expect(parsed.steps.find(s=>s.claim.type==='postman_total_length')?.lines).toEqual([2]);
  });
  it.each(['P','P = 7','Nhãn Q','14','không','Tổng độ dài'])('keeps skipped mathematical content as a boundary: %s', decoration => {
    const lines=linesOf([heading,decoration,'là 14 + 5 = 19']); lines[1]!.skipped=true;
    expect(run(lines).parsed.unchecked).toContain(2);
  });
  it('keeps an alternative with a number as a boundary',()=>{
    const lines=linesOf([heading,'SỔ TAY','là 14 + 5 = 19']);
    lines[1]!.skipped=true; lines[1]!.alternatives=['P = 7'];
    expect(run(lines).parsed.unchecked).toContain(2);
  });
  it('does not cross unrelated active prose or an unknown statement',()=>{
    for(const middle of ['Ghi chú riêng.','Xét trường hợp khác.','P có bậc 3.']) {
      expect(run(linesOf([heading,middle,'là 14 + 5 = 19'])).parsed.unchecked).toContain(2);
    }
  });
  it('reports a wrong sum and a copied term on the numeric source',()=>{
    for(const [sum,code] of [['14+5=20','SAI_PHEP_TINH'],['14+6=20','SAI_LUA_CHON']]) {
      const lines=linesOf([heading,'SỔ TAY',`là ${sum}`]);lines[1]!.skipped=true;
      expect(run(lines).graded).toMatchObject({result:{verdict:'SAI',errorCode:code},firstErrorLines:[2]});
    }
  });
  it('does not clear OCR doubt on the continuation',()=>{
    const lines=linesOf([heading,'SỔ TAY','là 14+5=19']);lines[1]!.skipped=true;lines[2]!.conf=.5;
    expect(run(lines).graded.result.verdict).toBe('CAN_XAC_NHAN');
  });
  it('keeps incremental parsing identical after restoring skipped mathematical content',()=>{
    const lines=linesOf([heading,'SỔ TAY','là 14+5=19']);lines[1]!.skipped=true;
    const parser=createWorkParser(),vocab=vocabularyOf(spec);
    parser(lines,vocab);
    const edited=lines.map(l=>l.index===1?{...l,text:'P = 7',skipped:false}:l);
    expect(parser(edited,vocab)).toEqual(parseWork(edited,vocab));
  });
});

describe('sets and numbered degree subjects',()=>{
  const degree: ProblemSpec={...spec,task:{type:'degree'}};
  const elements: ProblemSpec={...spec,task:{type:'elements'}};
  it.each(['a) d(P) = 3, d(Q) = 2, d(R) = 2, d(S) = 1.',
    'b) Các đỉnh bậc lẻ của đồ thị là P, S.'])('parses the subject after an item marker: %s',text=>{
    const {parsed,graded}=run(linesOf([text]),degree);
    expect(parsed.unchecked).toEqual([]); expect(graded.result.verdict).toBe('DUNG');
  });
  it('reads explicit sets after noun headings',()=>{
    const {parsed,graded}=run(linesOf(['Tập hợp các đỉnh của đồ thị là','V(G) = {P,Q,R,S}.',
      'Tập hợp các cạnh của đồ thị là','E(G) = {PQ,QR,RP,PS}.']),elements);
    expect(parsed.unchecked).toEqual([]);expect(graded.result.verdict).toBe('DUNG');
    expect(parsed.steps.map(s=>s.claim.type)).toEqual(['vertex_list','edge_list']);
  });
  it('checks wrong degrees and omitted set members',()=>{
    expect(run(linesOf(['a) d(P)=2, d(Q)=2.']),degree).graded).toMatchObject({result:{verdict:'SAI'},firstErrorLines:[0]});
    expect(run(linesOf(['V(G) = {P,Q,R}.']),elements).graded.result.verdict).toBe('SAI');
  });
  it('retains ambiguous predicates, unknown labels and low confidence',()=>{
    for(const text of ['a) có bậc 3.','V(G)={P,Q,R,X}.','E(G)={PQ,QR,XX}.','a) d(P)=3 và điều chưa hiểu.']) {
      expect(run(linesOf([text]),degree).graded.result.verdict,text).toBe('CAN_XAC_NHAN');
    }
    const lines=linesOf(['V(G)={P,Q,R,S}.']);lines[0]!.conf=.5;
    expect(run(lines,elements).graded.result.verdict).toBe('CAN_XAC_NHAN');
  });
  it('never grades a correct authored solution wrong while skipping every question',()=>{
    let lines=linesOf(['a) d(P)=3, d(Q)=2, d(R)=2, d(S)=1.','Nhận xét P: chưa rõ.']);
    const parser=createWorkParser(),vocab=vocabularyOf(degree);
    for(let i=0;i<4;i++) {
      const g=gradeWork(degree,parser(lines,vocab));expect(g.result.verdict).not.toBe('SAI');
      if(!g.questions.length)break;
      lines=applyWorkAnswers(lines,g.questions.flatMap(q=>q.lines.map(line=>({line,skip:true as const}))));
    }
  });
});

describe('candidate lengths and shortest return legs',()=>{
  const shortest: ProblemSpec={...spec,task:{type:'shortest_path',from:'S',to:'Q'}};
  it.each(['S-P-Q = 7; S-P-R-Q = 12', 'S → P → Q = 7; S → P → R → Q = 12',
    'S -> P -> Q = 7; S -> P -> R -> Q = 12'])('checks every candidate without declaring it optimal: %s',text=>{
    const {parsed,graded}=run(linesOf([text]),shortest);
    expect(parsed.unchecked).toEqual([]);expect(graded.result.verdict).toBe('DUNG');
    expect(parsed.steps.map(s=>s.claim.type)).toEqual(['length','length']);
  });
  it('checks a wrong candidate on its own source',()=>{
    expect(run(linesOf(['S-P-Q=8; S-P-R-Q=12']),shortest).graded)
      .toMatchObject({result:{verdict:'SAI',errorCode:'SAI_PHEP_TINH'},firstErrorLines:[0]});
  });
  it.each(['Quãng đường quay lại điểm P ngắn nhất là: SP (5km)',
    'Đường đi ngắn nhất quay về đỉnh P là SP (5 m).',
    'Lộ trình quay trở lại P ngắn nhất: P-S (5km)'])('reads a shortest return subroute: %s',text=>{
    const {parsed,graded}=run(linesOf([text]));
    expect(parsed.unchecked).toEqual([]);expect(graded.result.verdict).toBe('DUNG');
    expect(parsed.steps.map(s=>s.claim.type)).toEqual(['length','shortest_length']);
  });
  it('checks the route length and its shortest assertion separately',()=>{
    expect(run(linesOf(['Đường đi quay về P ngắn nhất là SP (6km)'])).graded)
      .toMatchObject({result:{verdict:'SAI',errorCode:'SAI_PHEP_TINH'},firstErrorLines:[0]});
    expect(run(linesOf(['Đường đi quay về Q ngắn nhất là PRQ (7km)'])).graded.result.verdict).toBe('SAI');
  });
  it.each(['Xét đường đi từ S đến X.', 'S-P-Q=7; X-Q=8', 'S-P-Q=7; điều chưa hiểu = 12',
    'Quãng đường quay về Q ngắn nhất là SP (5km)', 'Đường đi quay về P ngắn nhất là PQRP (9km)',
    'Đường đi quay về P không ngắn nhất là SP (5km)'])('leaves incomplete or conflicting slots unchecked: %s',text=>{
    expect(run(linesOf([text]),text.startsWith('Xét') || text.startsWith('S-')?shortest:spec).graded.result.verdict).toBe('CAN_XAC_NHAN');
  });
  it('does not leak planning context or clear low reading confidence',()=>{
    expect(run(linesOf(['Xét đường đi từ S đến Q.','Ghi chú riêng.','=7']),shortest).parsed.unchecked).toContain(2);
    const lines=linesOf(['S-P-Q=7; S-P-R-Q=12']);lines[0]!.conf=.6;
    expect(run(lines,shortest).graded.result.verdict).toBe('CAN_XAC_NHAN');
  });
});

describe('numeric answers after skipped working calculations',()=>{
  it('keeps asking rather than grading a detached answer wrong after every skip',()=>{
    let lines=linesOf(['Tổng các trọng số:','2+3+4+5=14','Vậy quãng đường ngắn nhất là 6.']);
    lines[1]!.skipped=true;
    for(let pass=0;pass<3;pass++) {
      const {graded}=run(lines);
      expect(graded.result.verdict).toBe('CAN_XAC_NHAN');
      expect(graded.questions.some(q=>q.lines.includes(1))).toBe(true);
      lines=applyWorkAnswers(lines,graded.questions.flatMap(q=>q.lines.map(line=>({line,skip:true as const}))));
    }
  });
  it('still reports an explicit wrong answer with all working present',()=>{
    expect(run(linesOf(['Tổng các trọng số:','2+3+4+5=14','Vậy quãng đường ngắn nhất là 6.'])).graded.result.verdict).toBe('SAI');
  });
  it('allows restored text to settle the question',()=>{
    const lines=linesOf(['2+3+4+5=14','Vậy quãng đường ngắn nhất là 6.']);lines[0]!.skipped=true;
    const restored=applyWorkAnswers(lines,[{line:0,text:'Tổng các trọng số: 2+3+4+5=14'}]);
    expect(run(restored).graded.result.verdict).toBe('SAI');
  });
  it('does not confuse skipped question data with skipped working',()=>{
    const lines=linesOf(['2+3=5','Vậy quãng đường ngắn nhất là 6.']);lines[0]!.skipped=true;lines[0]!.region='question';
    expect(run(lines).graded.result.verdict).toBe('SAI');
  });
});
