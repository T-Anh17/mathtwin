import { describe, expect, it } from 'vitest';
import type { ProblemSpec } from '@mathtwin/core';
import { applyWorkAnswers, createWorkParser, gradeWork, parseWork, vocabularyOf } from '../src/index.js';
import type { WorkLine } from '../src/index.js';

const make = (labels: string[], edges: [string,string,number,string?][], task: ProblemSpec['task']): ProblemSpec => ({
  graph: { directed:false,vertices:labels.map(id=>({id,label:id})),edges:edges.map(([u,v,w,name],i)=>({id:`e${i}`,u,v,w,...(name?{name}:{})})) }, task,questionFormat:'tu_luan',
});
const postman = make(['P','Q','R','S'],[['P','Q',2],['Q','R',3],['R','P',4],['P','S',5]],{type:'postman',start:'P'});
const shortest: ProblemSpec = {...postman,task:{type:'shortest_path',from:'S',to:'Q'}};
const complete = make(['U','V','W','Z'],[['U','V',1],['U','W',3],['U','Z',4],['V','W',4],['V','Z',3],['W','Z',1]],{type:'hamilton',want:'cycle'});
const tsp: ProblemSpec = {...complete,task:{type:'tsp',method:'both',start:'U'}};
const leaf = make(['A','B','C','D'],[['A','B',1],['B','C',1],['C','A',1],['A','D',1]],{type:'hamilton',want:'path',start:'D'});
const linesOf = (texts: string[]): WorkLine[] => texts.map((text,index)=>({text,index,page:0,region:'solution',conf:1,alternatives:[]}));
const parse = (texts: string[],spec=postman,question: string[]=[]) => parseWork(linesOf(texts),vocabularyOf(spec,question));
const good = (texts: string[],spec=postman,question: string[]=[]) => {
  const parsed=parse(texts,spec,question), graded=gradeWork(spec,parsed);
  expect(parsed.unchecked,JSON.stringify(parsed)).toEqual([]);
  expect(graded.result.verdict,JSON.stringify({parsed,graded})).toBe('DUNG');
  return parsed;
};

// Authored before implementation: at least three rewrites for every new slot
// family, using different labels/numbers and wording from development records.
export const wrappedTours = [
  ['Hành trình ngắn nhất cần đi:', 'P -> Q -> R -> P -> S', '-> P.', 'Tổng chiều dài:', '2 + 3 + 4 + 5 + 5 = 19 m.'],
  ['Thứ tự đi là', 'PQ - QR; RP - PS -', 'SP.', 'Chiều dài hành trình là', '2+3+4+5+5=19 km.'],
  ['Chu trình cần tìm:', 'P-Q-R-P-S', '→ P', 'Tổng độ dài của hành trình:', '14 + 5 = 19 (m).'],
];
describe('K1 route headings, mixed segments and wrapped totals',()=>{
  it.each(wrappedTours)('%j',(...texts)=>{good(texts);});
  it.each([
    ['Tổng các trọng số là', '2+3+4+5=14.'],
    ['Độ dài quãng đường phải đi là tổng các trọng số:', '2 + 3 + 4 + 5 = 14 km.'],
    ['Tổng trọng số của các cạnh:', '2 + 3 +', '4 + 5 = 14 m.'],
  ])('base sum %j',(...texts)=>{good(texts);});
  it.each([
    ['Một ví dụ đi như vậy là SPQRP, với tổng độ', 'dài là 5+2+3+4=14.'],
    ['Ví dụ một đường đi Euler:', 'S → P → Q → R → P', 'với tổng chiều dài', '5+2+3+4=14 km.'],
    ['Một đường đi Euler từ S đến P', 'là SPQRP và có độ dài', 'là 5+2+3+4=14.'],
  ])('Euler example %j',(...texts)=>{good(texts);});
  it.each([
    ['Để quay về điểm xuất phát với đường đi ngắn', 'nhất từ đỉnh S đến đỉnh P.', 'Đường đi ngắn nhất từ S đến P là SP và có độ dài', 'là 5.'],
    ['Ta cần tìm đường đi ngắn', 'nhất từ S về P.', 'Đường đi ngắn nhất từ S đến P là SP, độ', 'dài là 5.'],
    ['Để quay trở lại điểm xuất phát, ta cần', 'tìm một đường ngắn nhất từ S đến P.', 'Đường đi ngắn nhất từ S đến P', 'là SP và dài 5.'],
  ])('plan and shortest return %j',(...texts)=>{good(texts);});
  it.each([
    ['Vậy quãng đường ngắn nhất người đó phải đi', 'là 19 km.'],
    ['Tổng quãng đường nhỏ nhất cần đi', 'bằng 19 m.'],
    ['Quãng đường ngắn nhất của người đưa thư', 'là 19 (km).'],
  ])('standalone conclusion %j',(...texts)=>{good(texts);});
  it.each([
    ['Đường đi ngắn nhất:', 'S → P', '→ Q', 'Tổng chiều dài:', '5+2=7 m.'],
    ['S-P-Q với tổng độ', 'dài 5 + 2 = 7.'],
    ['Đường đi từ S đến Q là SPQ và có độ dài', 'là 5+2=7.'],
  ])('shortest path %j',(...texts)=>{good(texts,shortest);});
  it.each([
    ['Thời gian cần là: 0,4 + 0,8 + 0,3 = 1,5 (giờ).', '⇒ Thời gian ngắn nhất là 1,5 (giờ).'],
    ['Tổng thời gian cần đi:', '0,4+0,8+0,3=1,5 giờ.', 'Thời gian nhỏ nhất bằng 1,5 giờ.'],
    ['Thời gian đi là 0,4 + 0,8 + 0,3', '= 1,5 (giờ).', 'Vậy thời gian ngắn nhất:', '1,5 giờ.'],
  ])('hours arithmetic %j',(...texts)=>{good(texts,postman,['Thời gian ba đoạn là 0,4; 0,8 và 0,3 giờ.']);});
  it.each([
    ['Hành trình cần tìm:', 'Ghi chú riêng.', 'SPQRP'],
    ['Tổng các trọng số:', 'Nhận xét riêng.', '2+3+4+5=14'],
    ['Để quay về với đường đi ngắn', 'Nhận xét riêng.', 'nhất từ S đến P.'],
    ['SPQRP'], ['Ví dụ: SPQR'],
    ['Thời gian cần là: 0,4+99=99,4 giờ.'],
    ['Hành trình: PQ - QR; PS - SP.'],
  ])('unclear or broken binding stays unchecked %j',(...texts)=>{expect(parse(texts).unchecked.length).toBeGreaterThan(0);});
  it.each([['2+3+4+6=15','HIEU_SAI_DE'],['2+3+4+5=15','SAI_PHEP_TINH']])('sum error %s', (sum,code)=>{
    const parsed=parse(['Tổng các trọng số:',sum]);
    expect(parsed.unchecked).toEqual([]);
    expect(gradeWork(postman,parsed)).toMatchObject({result:{verdict:'SAI',errorCode:code},firstErrorLines:[1]});
  });
  it.each(['Thời gian cần là: 0,4+99=99,4 giờ.','Thời gian nhỏ nhất là 99,4 giờ.','Vậy thời gian ngắn nhất: 99,4 giờ.'])('unknown time stays outside the graph answer slot %s',text=>{
    const parsed=parse([text]);expect(parsed.unchecked).toEqual([0]);expect(parsed.steps).toEqual([]);
  });
  it('reports a wrapped hours arithmetic error on the numeric line',()=>{
    const parsed=parse(['Thời gian cần đi:', '0,4+0,8+0,3=2 giờ.'],postman,['0,4 giờ, 0,8 giờ, 0,3 giờ.']);
    expect(gradeWork(postman,parsed)).toMatchObject({result:{verdict:'SAI',errorCode:'SAI_PHEP_TINH'},firstErrorLines:[1]});
  });
});

describe('K1 duplicate path list splits at a written discontinuity',()=>{
  const spec=make(['J','K','L','M','N','O'],[['J','L',2],['L','K',3],['N','M',4],['M','O',5]],{type:'postman',start:'J'});
  it.each(['Các cạnh phải đi lặp là JL, LK, NM, MO.','Cạnh đi lặp gồm JL, LK; NM, MO.','Ta đi lặp các cạnh JL - LK, NM - MO.'])('%s',text=>{
    const parsed=parse([text],spec);
    expect(parsed.unchecked).toEqual([]);
    expect(parsed.steps.map(s=>s.claim)).toMatchObject([{type:'postman_duplicate',vertices:['J','L','K']},{type:'postman_duplicate',vertices:['N','M','O']}]);
  });
  it('does not guess orientation or unknown labels',()=>{
    expect(parse(['Các cạnh phải đi lặp là JL, KL, NX.'],spec).unchecked).toEqual([0]);
    expect(parse(['Các cạnh phải đi lặp là JL, KL.'],spec).unchecked).toEqual([0]);
  });
});

describe('K1 parallel edges require lexical identity',()=>{
  const parallel=make(['P','Q'],[['P','Q',2,'a'],['P','Q',5,'b']],{type:'postman',start:'P'});
  it.each([
    'Chu trình Euler là PaQbP (đi từ P đến Q theo cạnh a, rồi từ Q về P theo cạnh b).',
    'Một chu trình Euler xuất phát từ P là PaQbP.',
    'Một chu trình Euler là PbQaP (đi từ P đến Q theo cạnh b, rồi từ Q về P theo cạnh a).',
  ])('binds written names %s',text=>{const parsed=good([text],parallel);expect(parsed.steps[0]!.claim).toMatchObject({type:'walk',edgeIds:expect.any(Array)});});
  it.each([
    'Ở đây, lượt P đến Q đi theo cạnh PQ dài 2, lượt Q về P đi theo cạnh PQ dài 5.',
    'Lượt P đến Q theo cạnh PQ dài 2.',
    'Lượt về từ Q đến P qua PQ có chiều dài 5.',
  ])('does not use weights to choose edge names %s',text=>{expect(parse([text],parallel).unchecked).toEqual([0]);});
});

describe('K1 written pairing reference and disconnected repeated paths',()=>{
  const candidates=['U với V, W với Z: UV = 1, WZ = 1, tổng 2;','U với W, V với Z: UW = 3, VZ = 3, tổng 6;','U với Z, V với W: UZ = 4, VW = 4, tổng 8.'];
  const spec: ProblemSpec={...complete,task:{type:'postman',start:'U'}};
  it.each(['Ghép các đỉnh bậc lẻ thành các cặp:', 'Ghép bốn đỉnh bậc lẻ thành hai cặp và tính độ dài đường đi ngắn nhất nối mỗi cặp:', 'Ghép bốn đỉnh bậc lẻ thành hai cặp:'])('pairing plan heading %s',heading=>{good([heading,...candidates,'Cách ghép thứ nhất có tổng nhỏ nhất là 2. Các cạnh phải đi lặp là UV, WZ.'],spec);});
  it.each(['Cách ghép thứ nhất có tổng nhỏ nhất là 2. Các cạnh phải đi lặp là UV, WZ.', 'Cách ghép thứ 1 có tổng nhỏ nhất là 2. Cạnh đi lặp gồm UV, WZ.', 'Cách ghép 1 có tổng nhỏ nhất là 2. Ta đi lặp các cạnh UV, WZ.'])('%s',text=>{good([...candidates,text],spec);});
  it('does not borrow the reference over unrelated prose',()=>{expect(parse([...candidates,'Nhận xét riêng.','Cách ghép thứ nhất có tổng nhỏ nhất là 2. Các cạnh phải đi lặp là UV, WZ.'],spec).unchecked).toContain(4);});
  it('checks the selected nonminimal pairing',()=>{
    const parsed=parse([...candidates,'Cách ghép thứ 2 có tổng nhỏ nhất là 6. Các cạnh phải đi lặp là UW, VZ.'],spec);
    expect(gradeWork(spec,parsed)).toMatchObject({result:{verdict:'SAI',errorCode:'SAI_LUA_CHON'},firstErrorLines:[3]});
  });
  it('does not reindex a skipped pairing candidate',()=>{
    const lines=linesOf([...candidates,'Cách ghép thứ nhất có tổng nhỏ nhất là 2. Các cạnh phải đi lặp là UV, WZ.']);
    const skipped=applyWorkAnswers(lines,[{line:0,skip:true}]);
    const parsed=parseWork(skipped,vocabularyOf(spec));
    expect(parsed.unchecked).toContain(3);expect(gradeWork(spec,parsed).result.verdict).not.toBe('SAI');
  });
});

describe('K2 Euler causal premises stay separate assertions',()=>{
  const spec=make(['L','M','N'],[['L','M',2],['M','N',3],['N','L',4]],{type:'postman',start:'L'});
  it.each(['Vì đồ thị là liên thông và các đỉnh đều có bậc chẵn nên đồ thị có chu trình Euler.', 'Đồ thị liên thông và mọi đỉnh đều có bậc chẵn nên có chu trình Euler.', 'Vì đồ thị liên thông và tất cả các đỉnh có bậc chẵn nên G có một chu trình Euler.'])('%s',text=>{good([text],spec);});
  it('does not discard an unknown numeric premise',()=>{expect(parse(['Vì đồ thị liên thông với 9 cạnh và mọi đỉnh bậc chẵn nên có chu trình Euler.'],spec).unchecked).toEqual([0]);});
});

describe('K2 wrapped degree / Ore / Dirac slots and abbreviations',()=>{
  it.each([
    ['U, V','có 3','bậc, W và Z có','bậc 3.'],
    ['U và V có 3','bậc, W','và Z đều có bậc 3.'],
    ['Các đỉnh U,','V, W và Z','đều có bậc 3.'],
  ])('predicate fragments %j',(...texts)=>{good(texts,complete);});
  it.each([
    ['U, V có bậc', '3, W có 3 bậc và Z có', 'bậc 3.', 'Tổng bậc 2 đỉnh ko kề nhau bất kì đều ko nhỏ hơn 4.', 'Vì vậy theo Ore, G có ít nhất 1 chu trình Hamilton.'],
    ['Các đỉnh U, V, W, Z có', '3 bậc.', 'Tổng bậc hai đỉnh k kề nhau', 'đều k nhỏ hơn 4.', 'Do đó theo định lý Ore, đồ thị có chu trình Hamilton.'],
    ['U và V có bậc 3, W và Z có bậc 3.', 'Theo Dirac, G có dc một chu', 'trình Hamilton.'],
  ])('%j',(...texts)=>{good(texts,complete);});
  it.each([
    ['a) Hamilton','Đồ thị G có một chu','trình Hamilton:','UVZWU.'],
    ['b) Chu trình Hamilton','Có chu trình Hamilton là','U-V-Z-W-U.'],
    ['c) Hamilton:','Đồ thị H có chu trình Hamilton, chẳng hạn:','U → V → Z → W → U.'],
  ])('item headings and existential route %j',(...texts)=>{good(texts,complete);});
  it.each([
    ['Đồ thị G có đường đi Hamilton bắt đầu tại D, ví dụ, DABC.','Đồ thị G không có chu trình Hamilton, vì một chu trình đi qua đỉnh D (bậc 1) phải qua cạnh AD hai lần.'],
    ['Đồ thị H có đường đi Hamilton từ D, chẳng hạn: D-A-B-C.','Không có chu trình Hamilton vì đỉnh D có bậc 1.'],
    ['Có đường đi Hamilton bắt đầu tại D: DABC.','Đồ thị H không có chu trình Hamilton, vì đỉnh D (bậc 1) buộc phải đi qua cạnh AD ít nhất hai lần.'],
  ])('graph names and degree reasons %j',(...texts)=>{good(texts,leaf);});
  it('degree copied incorrectly is wrong on its own line',()=>{
    const parsed=parse(['U, V có bậc 3,','W có 2 bậc và Z có bậc 3.','Theo Ore, G có chu trình Hamilton.'],complete);
    expect(parsed.unchecked).toEqual([]);
    expect(gradeWork(complete,parsed)).toMatchObject({result:{verdict:'SAI',errorCode:'SAI_PHEP_TINH'},firstErrorLines:[1]});
  });
  it.each([
    ['Tổng bậc 2 đỉnh ko kề nhau có lẽ ko nhỏ hơn 4.'],
    ['U, V có bậc','Ghi chú riêng.','3.'],
    ['Đồ thị H có chu','Ghi chú riêng.','trình Hamilton: UVZWU.'],
    ['Đồ thị H không có chu trình Hamilton vì đỉnh X có bậc 1.'],
  ])('unsafe theorem binding %j',(...texts)=>{expect(parse(texts,complete).unchecked.length).toBeGreaterThan(0);});
  it('never discards an unknown clause before a witness route',()=>{
    expect(parse(['Đồ thị H có chu trình Hamilton, giả thiết lạ: UVZWU.'],complete).unchecked).toEqual([0]);
  });
});

const nnPrefix=['Từ U, đỉnh gần nhất là V, UV=1.','Từ V, đỉnh chưa đến gần nhất là Z, VZ=3.','Từ Z, đỉnh chưa thăm gần nhất là W, ZW=1.'];
describe('K3 negative candidate-set phrase, return and tour lists',()=>{
  it.each([
    'Đến đây không còn đỉnh chưa thăm, vì vậy quay về U, WU=3 km.',
    'Không còn đỉnh chưa đến, quay về U: WU = 3.',
    'Đến đây hết đỉnh chưa đi qua, vì vậy quay trở về U, WU=3 m.',
  ])('%s',last=>{good([...nnPrefix,last],tsp);});
  it.each([
    'b) Ba đường đi ngắn nhất có cùng chiều dài 8 km, đó là các chu trình: UVZWU, UWZVU, VUWZV.',
    'Hai chu trình ngắn nhất có độ dài 8 m: UVZWU, UWZVU.',
    'Các chu trình ngắn nhất có cùng tổng chi phí 8, đó là: UVZWU, UWZVU.',
  ])('equal shortest candidates %s',text=>{const parsed=good([text],tsp);expect(parsed.steps.filter(s=>s.claim.type==='length').length).toBeGreaterThanOrEqual(2);});
  it.each([
    'Xuất phát từ V, chu trình VUWZV, tổng chiều dài 8 km.',
    'Điểm xuất phát V → VUWZV → 8 m.',
    'Bắt đầu tại V: V-U-W-Z-V; tổng chi phí: 8.',
  ])('prose table row %s',text=>{good([text],tsp);});
  it.each([
    ['Đến đây không còn đỉnh chưa đến, quay về U, WU=3.'],
    [...nnPrefix,'Không quay về U, WU=3.'],
    ['Các chu trình ngắn nhất có cùng độ dài 8: UVZWU, UXU.'],
    ['Điểm xuất phát V → UVZWU → 8.'],
    [...nnPrefix,'Nhận xét riêng.','Đến đây không còn đỉnh chưa đến, quay về U, WU=3.'],
  ])('missing or contradictory slots %j',(...texts)=>{expect(parse(texts,tsp).unchecked.length).toBeGreaterThan(0);});
  it('wrong NN choice is wrong at the actual line',()=>{
    const parsed=parse([nnPrefix[0]!,'Từ V, đỉnh chưa đến gần nhất là W, VW=4.'],tsp);
    expect(gradeWork(tsp,parsed)).toMatchObject({result:{verdict:'SAI',errorCode:'SAI_LUA_CHON'},firstErrorLines:[1]});
  });
  it('wrong return target is checked instead of dropped',()=>{
    const parsed=parse([...nnPrefix,'Đến đây không còn đỉnh chưa đến, quay về V, WV=4.'],tsp);
    expect(parsed.unchecked).toEqual([]);
    expect(gradeWork(tsp,parsed)).toMatchObject({result:{verdict:'SAI',errorCode:'HIEU_SAI_DE'},firstErrorLines:[3]});
  });
});

describe('K4 OCR line fragmentation, confidence, noise and parser totality',()=>{
  it.each(['=','x','Bài giải','Giải','Lời giải'])('harmless high-confidence %s',noise=>{
    const parsed=parse([noise,'Hành trình: PQRPSP.']);
    expect(parsed.unchecked).toEqual([]);expect(parsed.ignored).toContainEqual({line:0,reason:'prose'});
  });
  it.each(['=','x','Bài giải','P 8'])('never hides low-confidence %s',text=>{
    const parsed=parseWork([{...linesOf([text])[0]!,conf:0.4}],vocabularyOf(postman));
    expect(parsed.unchecked).toContain(0);
  });
  it('vertex plus number always carries grading content',()=>{expect(parse(['P 8']).unchecked).toEqual([0]);});
  it.each([
    ['Đồ thị chỉ có 2 đỉnh bậc lẻ P','và S nên ta có thể tìm được một đường','đi Euler từ P đến S (đường này đi qua mỗi cạnh','đúng một lần'],
    ['Chỉ có hai đỉnh bậc lẻ P và S nên','có thể tìm được đường đi Euler từ P đến S.'],
    ['Hai đỉnh bậc lẻ là P và S nên có đường đi Euler','từ P đến S.'],
  ])('OCR wraps quantified endpoint sentence %j',(...texts)=>{good(texts);});
  it('never throws for malformed input and long ambiguous label runs',()=>{
    for(const text of ['(',')','=','.','P'.repeat(1000),'Thời gian: '+'('.repeat(2000)+'1=1']) expect(()=>parse([text])).not.toThrow();
  });
  it('same result after incremental edit and skip with every wrapper',()=>{
    for(const texts of wrappedTours){
      const parser=createWorkParser(), vocab=vocabularyOf(postman), lines=linesOf(texts);
      expect(parser(lines,vocab)).toEqual(parseWork(lines,vocab));
      for(let i=0;i<lines.length;i++){
        const changed=applyWorkAnswers(lines,[{line:i,skip:true}]);
        expect(parser(changed,vocab)).toEqual(parseWork(changed,vocab));
        const graded=gradeWork(postman,parser(changed,vocab));
        expect(graded.result.verdict,JSON.stringify({texts,i,graded,parsed:parser(changed,vocab)})).not.toBe('SAI');
      }
    }
  });
  it('invalidates the missing-continuation guard when preceding skipped text changes',()=>{
    const parser=createWorkParser(),vocab=vocabularyOf(postman);
    const lines=applyWorkAnswers(linesOf(['P → Q →','PQRPSP.']),[{line:0,skip:true}]);
    expect(parser(lines,vocab).unchecked).toContain(1);
    const changed=lines.map(line=>line.index===0?{...line,text:'Nhận xét riêng.'}:line);
    expect(parser(changed,vocab)).toEqual(parseWork(changed,vocab));
    expect(parser(changed,vocab).unchecked).toEqual([]);
  });
});

// Round 2: authored rewrites of the eight review families before changing rules.
const revisionCases: { name:string; spec:ProblemSpec; variants:string[][]; error:string[]; errorLine:number }[] = [
  {name:'1 Ore across subject, negation and theorem breaks',spec:complete,variants:[
    ['Đồ thị có 4 đỉnh, các đỉnh U, V có','bậc 3, W và Z có 3 bậc, nên tổng bậc của hai đỉnh ko','kề nhau bất kỳ đều ko nhỏ hơn 4. Do đó theo định lý','Ore, đồ thị có một chu trình Hamilton.'],
    ['Các đỉnh U và V đều có','3 bậc, W, Z có bậc 3. Tổng bậc hai đỉnh k','kề nhau bất kì đều k nhỏ hơn 4. Theo định lí','Ore, G có ít nhất 1 chu trình Hamilton.'],
    ['Đồ thị có 4 đỉnh. U, V, W, Z có','bậc 3, nên tổng bậc 2 đỉnh không','kề nhau bất kỳ đều không nhỏ hơn 4. Vì vậy theo','Ore, H có chu trình Hamilton.'],
  ],error:['U, V có bậc 3,','W, Z có bậc 2.','Theo Ore, G có chu trình Hamilton.'],errorLine:1},
  {name:'2 negative Hamilton with a parenthesized neighbor',spec:leaf,variants:[
    ['Không tồn tại chu trình Hamilton vì đỉnh D có bậc 1 (chỉ kề với A),','do đó chu trình nào qua D cũng phải dùng cạnh AD hai lần.'],
    ['Đồ thị H không có chu trình Hamilton vì đỉnh D (bậc 1, chỉ kề A),','nên chu trình đi qua D phải đi qua cạnh DA ít nhất 2 lần.'],
    ['G không có một chu trình Hamilton, vì đỉnh D có bậc 1','(chỉ kề với A), do đó chu trình qua D buộc phải dùng cạnh AD hai lần.'],
  ],error:['Không có chu trình Hamilton vì đỉnh D có bậc 2 (chỉ kề A),','do đó chu trình qua D phải dùng cạnh DA hai lần.'],errorLine:0},
  {name:'3 NN subject, candidate set and return',spec:tsp,variants:[
    ['Xuất phát từ U, đỉnh gần U nhất là V, UV=1.','Từ V, trong các đỉnh chưa đi qua, gần nhất là Z, VZ=3.','Từ Z, đỉnh chưa đến gần nhất là W, ZW=1.','Đến đây không còn đỉnh chưa đến, vì vậy quay về U, WU=3.'],
    ['Bắt đầu tại U, đỉnh gần U nhất là V, UV=1.','Từ V, trong các đỉnh chưa thăm, đỉnh gần nhất là Z, VZ=3.','Từ Z, đỉnh chưa thăm gần nhất là W, ZW=1.','Hết đỉnh chưa đi qua, do đó quay trở về U, WU=3.'],
    ['Từ U, đỉnh gần U nhất là V, UV=1.','Từ V, trong các đỉnh chưa đến, gần nhất là Z, VZ=3.','Từ Z, đỉnh gần nhất là W, ZW=1.','Vì vậy quay về U, WU=3.'],
  ],error:['Xuất phát từ U, đỉnh gần U nhất là V, UV=1.','Từ V, trong các đỉnh chưa đi qua, gần nhất là W, VW=4.'],errorLine:1},
  {name:'4 candidate heading and shortest tour enumeration',spec:tsp,variants:[
    ['Các chu trình có thể:','UVZWU: 1+3+1+3=8.','UWZVU: 3+1+3+1=8.','b) Chu trình ngắn nhất dài 8 km, gồm các chu trình: UVZWU, UWZVU.'],
    ['Các chu trình ứng viên:','U-V-Z-W-U: 1+3+1+3=8.','U-W-Z-V-U: 3+1+3+1=8.','Vậy chu trình ngắn nhất có độ dài 8 m, đó là các chu trình: UVZWU, UWZVU.'],
    ['Những chu trình có thể đi:','U → V → Z → W → U: 1+3+1+3=8.','⇒ Chu trình ngắn nhất dài 8 km, gồm: UVZWU, UWZVU.'],
  ],error:['Các chu trình có thể:','UVZWU: 1+3+1+3=9.'],errorLine:1},
  {name:'5 decimal graph travel times',spec:make(['J','K','L'],[['J','K',1.2],['K','L',0.6],['J','L',3]],{type:'shortest_path',from:'J',to:'L'}),variants:[
    ['Đường nhanh nhất: J → K → L','Thời gian là: 1,2+0,6=1,8 (giờ)','⇒ Thời gian ít nhất là 1,8 (giờ).'],
    ['Tuyến đi nhanh nhất:','J-K-L.','Tổng thời gian: 1,2 + 0,6 = 1,8 giờ.','Vậy thời gian ngắn nhất bằng 1,8 giờ.'],
    ['Đường đi nhanh nhất là JKL,','với tổng thời gian là: 1,2 +','0,6 = 1,8 (giờ).','Thời gian nhỏ nhất là 1,8 giờ.'],
  ],error:['Đường nhanh nhất: JKL.','Thời gian là: 1,2+0,6=1,9 giờ.'],errorLine:1},
  {name:'6 duplicate segments then wrapped edge itinerary',spec:postman,variants:[
    ['Đỉnh lẻ: P và S, đi lặp đường S - P.','Lần lượt đi các cạnh PQ - QR; RP - PS -','SP.','Tổng: 14+5=19 km.'],
    ['Các đỉnh bậc lẻ là P và S, ta đi lặp đường S-P.','Hành trình theo các cạnh: PQ - QR -','RP; PS - SP.','Tổng độ dài: 14+5=19 km.'],
    ['Hai đỉnh bậc lẻ P và S. Đi lặp đường S → P.','Thứ tự đi các cạnh là PQ; QR - RP -','PS; SP.','Vậy tổng: 14+5=19 m.'],
  ],error:['Đỉnh lẻ: P và S, đi lặp đường S-P.','Lần lượt đi các cạnh PQ - QR; RP - PS -','SP.','Tổng: 14+5=20 km.'],errorLine:3},
  {name:'7 shortest between endpoints with inline sum',spec:postman,variants:[
    ['Đường ngắn nhất giữa S và Q là S → P → Q, dài 5+2=7.'],
    ['Giữa S và Q, đường đi ngắn nhất là SPQ với độ dài 5 + 2 = 7 km.'],
    ['Lộ trình ngắn nhất giữa đỉnh S và đỉnh Q: S-P-Q, tổng chiều dài là 5+2=7 m.'],
  ],error:['Đường ngắn nhất giữa S và Q là SPQ, dài 5+3=8.'],errorLine:0},
  {name:'8 Euler example, return and total wrapped separately',spec:postman,variants:[
    ['Một ví dụ đường đi Euler là SPQRP, với tổng độ','dài là 5+2+','3+4=14.','Đường quay về ngắn nhất từ P về S đi theo','P → S, với tổng độ dài là: 5.','Tổng cả hành trình:','14+5=19 km.'],
    ['Ví dụ đi như vậy: S-P-Q-R-P, tổng độ','dài: 5+2+3+','4=14.','Lộ trình ngắn nhất từ P về S là P → S,','với tổng độ dài là: 5.','Vậy tổng quãng đường phải đi: 14 +','5 = 19 m.'],
    ['Một đường đi Euler từ S đến P là SPQRP, tổng độ','dài là: 5 + 2 + 3 + 4 = 14.','Lộ trình ngắn nhất là P → S,','với tổng độ dài là: 5.','Tổng độ dài của cả hành trình là:','14 + 5 = 19 km.'],
  ],error:['Ví dụ đường đi Euler: SPQRP, với tổng độ','dài là: 5+2+3+4=15.'],errorLine:1},
];
describe('round 2 shared slots for all eight review families',()=>{
  for(const c of revisionCases) describe(c.name,()=>{
    it.each(c.variants)('authored rewrite %j',(...texts)=>{good(texts,c.spec);});
    it('grades its deliberate error at the written line',()=>{
      const parsed=parse(c.error,c.spec);
      expect(parsed.unchecked,JSON.stringify(parsed)).toEqual([]);
      expect(gradeWork(c.spec,parsed)).toMatchObject({result:{verdict:'SAI'},firstErrorLines:[c.errorLine]});
    });
    it('does not guess an unknown label in the same grammar',()=>{
      const variants=c.variants[0]!;
      const texts=variants.map(text=>text.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${c.spec.graph.vertices[0]!.label}(?![\\p{L}\\p{N}_])`,'gu'),'UNKNOWN'));
      // Compact route candidates are also lexical tokens, so use an explicit
      // unknown route rather than the prose-only heading in family 4.
      if(c.name.startsWith('4 ')) texts[1]='UXZWU: 1+3+1+3=8.';
      expect(parse(texts,c.spec).unchecked.length).toBeGreaterThan(0);
    });
    it('never falsely rejects a correct rewrite after repeated skips',()=>{
      for(const texts of c.variants){
        let lines=linesOf(texts);const seen=new Set<string>();
        for(let pass=0;pass<=lines.length+1;pass++){
          const graded=gradeWork(c.spec,parseWork(lines,vocabularyOf(c.spec)));
          expect(graded.result.verdict,JSON.stringify({texts,graded})).not.toBe('SAI');
          const key=JSON.stringify(graded.questions.map(q=>q.lines));
          if(!graded.questions.length||seen.has(key)) break;
          seen.add(key);lines=applyWorkAnswers(lines,graded.questions.flatMap(q=>q.lines.map(line=>({line,skip:true}))));
        }
        for(const line of linesOf(texts)) {
          const parser=createWorkParser(),vocab=vocabularyOf(c.spec);
          parser(linesOf(texts),vocab);
          let skipped=applyWorkAnswers(linesOf(texts),[{line:line.index,skip:true}]);
          const seen=new Set<string>();
          for(let pass=0;pass<=skipped.length+1;pass++){
            const cached=parser(skipped,vocab);
            expect(cached).toEqual(parseWork(skipped,vocab));
            const graded=gradeWork(c.spec,cached);
            expect(graded.result.verdict,JSON.stringify({texts,line,graded})).not.toBe('SAI');
            const key=JSON.stringify(graded.questions.map(q=>q.lines));
            if(!graded.questions.length||seen.has(key)) break;
            seen.add(key);skipped=applyWorkAnswers(skipped,graded.questions.flatMap(q=>q.lines.map(line=>({line,skip:true}))));
          }
        }
      }
    });
  });
  it('regresses degree notes scoped to their own subject before a pairing',()=>{
    const spec:ProblemSpec={...complete,task:{type:'postman',start:'U'}};
    good(['Các đỉnh U, V, W, Z đều có bậc 3 (bậc lẻ), đỉnh R có bậc 2.'],make(['U','V','W','Z','R'],[['U','V',1],['U','W',1],['U','R',1],['R','Z',1],['V','W',1],['V','Z',1],['W','Z',1]],spec.task));
    good(['Các đỉnh U, V có bậc 3 (bậc lẻ), các đỉnh W, Z đều có bậc 3.','TH1: UV và WZ: 1+1=2.','Chọn trường hợp 1.'],spec);
  });
  it('checks pairing arithmetic after the degree-note regression sentence',()=>{
    const spec=make(['U','V','W','Z','R'],[['U','V',1],['U','W',1],['U','R',1],['R','Z',1],['V','W',1],['V','Z',1],['W','Z',1]],{type:'postman',start:'U'});
    const parsed=parse(['Các đỉnh U, V, W, Z đều có bậc 3 (bậc lẻ), đỉnh R có bậc 2.','TH1: UV và WZ: 1+1=3.'],spec);
    expect(parsed.unchecked).toEqual([]);
    expect(gradeWork(spec,parsed)).toMatchObject({result:{verdict:'SAI',errorCode:'SAI_PHEP_TINH'},firstErrorLines:[1]});
  });
  it('keeps mutable caller results out of the incremental grammar cache',()=>{
    const parser=createWorkParser(),vocab=vocabularyOf(tsp),lines=linesOf([...nnPrefix,'Vì vậy quay về U, WU=3.']);
    const original=parseWork(lines,vocab),first=parser(lines,vocab);
    first.steps[0]!.claim.raw='changed by caller';first.unchecked.push(99);
    const length=first.steps.find(s=>s.claim.type==='length');
    if(length?.claim.type==='length') length.claim.vertices.push('X');
    first.steps[0]!.candidates.length=0;
    expect(parser(lines,vocab)).toEqual(original);
    const edited=applyWorkAnswers(lines,[{line:1,text:'Từ V, đỉnh chưa đến gần nhất là Z, VZ=3.'}]);
    expect(parser(edited,vocab)).toEqual(parseWork(edited,vocab));
  });
  it('keeps a closed shortest itinerary in the whole-tour slot',()=>{
    const parsed=good(['Lộ trình ngắn nhất là PQRPSP, tổng độ dài: 2+3+4+5+5=19.']);
    expect(parsed.steps.some(step=>step.claim.type==='walk'&&step.claim.kind==='postman_tour')).toBe(true);
    expect(parsed.steps.some(step=>step.claim.type==='shortest_length')).toBe(false);
  });
  it.each([
    ['Các đỉnh U, V có bậc 3 (bậc chẵn), W có bậc 3.'],
    ['Các chu trình có thể:','Ghi chú riêng.','UXU: 8.'],
    ['Đường nhanh nhất:','Ghi chú riêng.','1,2+0,6=1,8 giờ.'],
    ['Không có chu trình Hamilton vì đỉnh D có bậc 1 (chỉ kề X).'],
    ['Từ U, trong các đỉnh chưa biết, gần nhất là V, UV=1.'],
    ['Đường ngắn nhất giữa S và X là SPQ, dài 7.'],
  ])('unknown or contradictory slots remain unchecked %j',(...texts)=>{expect(parse(texts,tsp).unchecked.length).toBeGreaterThan(0);});
});
