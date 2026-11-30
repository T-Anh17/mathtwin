import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { Claim, ProblemSpec } from '@mathtwin/core';
import { applyWorkAnswers, createWorkParser, gradeWork, vocabularyOf } from '../src/index.js';
import type { WorkLine, WorkTruth } from '../src/index.js';

// Explicit repository fixture allowlist; never walk the testdata root recursively.
const root=fileURLToPath(new URL('../../../testdata/',import.meta.url));
const read=<T>(path: string): T => JSON.parse(readFileSync(path,'utf8')) as T;
const coreDirs=readdirSync(join(root,'core'),{withFileTypes:true}).filter(e=>e.isDirectory()).map(e=>e.name);
const cases: {id:string;spec:ProblemSpec;lines:WorkLine[]}[]=[];
for(const family of ['work-text/dev','work-text/test','work-text-tables/dev','work-text-tables/test','images-synthetic-hw']) {
  const dir=join(root,family);
  if(!existsSync(dir)) continue;
  for(const entry of readdirSync(dir,{withFileTypes:true})) {
    if(!entry.isDirectory()) continue;
    const path=join(dir,entry.name);
    if(!existsSync(join(path,'work.json')) || !existsSync(join(path,'lines.json'))) continue;
    if(read<WorkTruth>(join(path,'work.json')).expected.verdict!=='DUNG') continue;
    const coreId=coreDirs.find(name=>name.startsWith(entry.name.slice(0,3)));
    const specPath=['truth.json','spec.json'].map(name=>join(path,name)).find(existsSync)??join(root,'core',coreId??'','spec.json');
    cases.push({id:`${family}/${entry.name}`,spec:read<ProblemSpec>(specPath),lines:read<WorkLine[]>(join(path,'lines.json'))});
  }
}
for(const id of coreDirs) {
  const path=join(root,'core',id);
  if(read<{grade?:{verdict:string}}>(join(path,'expected.json')).grade?.verdict!=='DUNG') continue;
  cases.push({id:`core/${id}`,spec:read<ProblemSpec>(join(path,'spec.json')),lines:read<Claim[]>(join(path,'claims.json')).map((claim,index)=>({text:claim.raw??'',index,page:0,conf:1,alternatives:[]}))});
}
it('K4 skips every asked line until stable on every correct permitted repository fixture',()=>{
  let falseWrong=0,attempts=0,blocked=0;
  for(const fixture of cases) {
    let lines=fixture.lines;
    const parser=createWorkParser(), vocab=vocabularyOf(fixture.spec), seen=new Set<string>();
    for(let pass=0;pass<=lines.length+1;pass++) {
      const graded=gradeWork(fixture.spec,parser(lines,vocab));attempts++;
      if(graded.result.verdict==='SAI'){falseWrong++;break;}
      if(!graded.questions.length) break;
      const key=JSON.stringify(graded.questions.map(q=>q.lines));
      if(seen.has(key)){blocked++;break;}
      seen.add(key);
      lines=applyWorkAnswers(lines,graded.questions.flatMap(q=>q.lines.map(line=>({line,skip:true as const}))));
    }
  }
  // Aggregate results only, including the frozen synthetic wording split.
  console.log('K4 repository skip simulation:',{correctFixtures:cases.length,attempts,falseWrong,blocked});
  expect(cases.length).toBeGreaterThan(100);
  expect(falseWrong).toBe(0);
},120000);
