import type { ClaimBody } from '@mathtwin/core';
import type { WorkVocabulary } from '../types.js';
import { escapeRegex, fold } from './text.js';
import { writtenRoute } from './narrative.js';

/** Return subject, destination, route and written length are separate slots.
 * The anchor may be at either end in an undirected graph. This is a subroute,
 * never the complete postman tour or its final answer. */
export function returnLegSlots(input: string, vocab: WorkVocabulary): ClaimBody[] | null | undefined {
  if (vocab.task !== 'postman') return undefined;
  const text = fold(input).replace(/[.;]+$/u, '');
  if (!/\bquay (?:tro )?(?:ve|lai)\b/u.test(text)) return undefined;
  const declaration = text.match(/^(.*?)\s*(?:\bla\b\s*:?|:)\s*(.+)$/u);
  if (!declaration) return undefined;
  const head = declaration[1]!;
  const anchor = head.match(/\bquay (?:tro )?(?:ve|lai)\s+(?:(?:diem|dinh)\s+)?(\S+)/u);
  if (!anchor || !/\bngan nhat\b/u.test(head)) return undefined;
  const subject = head.replace(anchor[0], '').replace(/\bngan nhat\b/u, '').replace(/\s+/gu, ' ').trim();
  if (!/^(?:quang duong|duong di|duong|lo trinh)$/u.test(subject)) return undefined;
  const length = declaration[2]!.match(/^(.+?)\s*\(\s*(\d+(?:[.,]\d+)?)\s*(?:km|m)\s*\)$/u);
  if (!length) return undefined;
  const foldedLabels = vocab.vertexLabels.map(fold);
  const route = writtenRoute(length[1]!, { ...vocab, vertexLabels: foldedLabels });
  if (!route || new Set(foldedLabels).size !== foldedLabels.length) return null;
  if (!foldedLabels.includes(anchor[1]!) || ![route[0], route.at(-1)].includes(anchor[1]) || route[0] === route.at(-1)) return null;
  const vertices = route.map(label => vocab.vertexLabels[foldedLabels.indexOf(label)]!);
  const value = Number(length[2]!.replace(',', '.'));
  return [{ type: 'length', vertices, value }, { type: 'shortest_length', from: vertices[0]!, to: vertices.at(-1)!, value }];
}

/** Graph names occupy their own slot; they are never passed to labelList. */
export function traversalSlots(input: string, vocab: WorkVocabulary): ClaimBody[] | null | undefined {
  if(/^vay\b/u.test(fold(input))) return undefined;
  const text = fold(input.replace(/(?<![\p{L}\p{N}_])(?:ko|k)(?![\p{L}\p{N}_])/gu,'không').replace(/(?<![\p{L}\p{N}_])dc(?![\p{L}\p{N}_])/gu,'được'))
    .replace(/^[a-d][).]\s*/u, '').replace(/[.;]+$/u, '').replace(/^(?:vi vay|do do|vay),?\s*/u, '');
  if (/[?]|\b(?:hoac|co le)\b/u.test(text)) return undefined;
  if (!/\b(?:hamilton|euler|ore|dirac|tong bac)\b/u.test(text)) return undefined;
  const labels = vocab.vertexLabels.map(v=>escapeRegex(fold(v))).sort((a,b)=>b.length-a.length).join('|');
  const exact = (s: string): string => vocab.vertexLabels.find(v=>fold(v)===s)!;
  const foldedRoute = (s: string): string[] | undefined => writtenRoute(s,{...vocab,vertexLabels:vocab.vertexLabels.map(fold)})?.map(exact);
  const causalEuler = text.match(/^(?:vi )?do thi (?:la )?lien thong va (.+?) nen (.+)$/u);
  if(causalEuler) {
    const parity=causalEuler[1]!.match(/^(?:moi|cac|tat ca(?: cac)?) dinh (?:deu )?(?:co )?bac chan$/u);
    const conclusion=traversalSlots(causalEuler[2]!,vocab);
    return parity && conclusion?.length && conclusion.every(body=>body.type==='euler_exists')
      ? [{type:'connected',value:true},{type:'vertex_parity',vertices:vocab.vertexLabels,parity:'even'},...conclusion] : undefined;
  }
  const theorem = text.match(/^theo (?:dinh (?:li|ly) )?(ore|dirac),?\s+(.+)$/u);
  if (theorem) {
    const conclusion = traversalSlots(theorem[2]!,vocab);
    const name=theorem[1] as 'ore'|'dirac';
    return conclusion?.length ? [{type:'theorem',name,holds:true},...conclusion.map(body=>body.type==='hamilton_exists'?{...body,reason:name}:body)] : undefined;
  }
  const ore = text.match(/^tong bac (?:cua )?(?:hai|2) dinh khong ke nhau(?: bat (?:ki|ky))?(?: deu)? (?:khong nho hon|it nhat|>=|≥) (\d+)$/u);
  if (ore) return [{type:'theorem',name:'ore',holds:true,threshold:Number(ore[1])}];

  const existence = text.match(/^(?:do thi(?: [gh])?\s+|[gh]\s+)?(khong\s+)?(?:co(?: duoc)?|ton tai)\s+(?:(?:it nhat )?(?:mot|1)\s+)?(duong di|chu trinh)\s+(hamilton|euler)(.*)$/u);
  if (!existence) return undefined;
  const positive = !existence[1], hamilton = existence[3]==='hamilton', cycle = existence[2]==='chu trinh';
  const kind = hamilton ? cycle?'cycle':'path' : cycle?'circuit':'path';
  const body: ClaimBody = hamilton ? {type:'hamilton_exists',kind:kind as 'cycle'|'path',value:positive}
    : {type:'euler_exists',kind:kind as 'circuit'|'path',value:positive};
  let tail = existence[4]!.trim();
  if (!tail || tail===':') return [body];
  if (!hamilton) return undefined;
  // A degree-one rationale is checked for its explicit degree. Other prose in
  // this narrowly specified explanation is not a new claim of edge coverage.
  if (!positive && hamilton && cycle && /^,?\s*vi\s+/u.test(tail)) {
    const reason = tail.replace(/^,?\s*vi\s+/u,'');
    const degree = reason.match(new RegExp(`^(?:(?:mot )?chu trinh di qua )?dinh (${labels})\\s*(?:\\(bac (\\d+)(?:\\)|(?=,))|co bac (\\d+))(.*)$`,'u'));
    if (!degree) return null;
    let rest = degree[4]!.trim();
    // A neighbor note is a checkable one-edge path. It must name a lexical
    // vertex; an unknown neighbor never becomes harmless explanation.
    const neighbor = rest.match(/^\(chi ke (?:voi )?([^()]+)\)\s*,?\s*/u)
      ?? rest.match(/^,\s*chi ke (?:voi )?([^()]+)\)\s*,?\s*/u);
    const notes: ClaimBody[] = [];
    if (neighbor) {
      const vertex = vocab.vertexLabels.find(v => fold(v) === neighbor[1]);
      if (!vertex) return null;
      notes.push({type:'walk',kind:'path',vertices:[exact(degree[1]!),vertex]});
      rest = rest.slice(neighbor[0].length);
    }
    rest = rest.replace(/^,?\s*(?:do do|nen)\s+/u,'');
    const repeatedSubject=rest.match(/^(?:mot )?chu trinh (?:nao )?(?:di )?qua (\S+)\s+(?:cung )?/u);
    if(repeatedSubject && repeatedSubject[1]!==degree[1]) return null;
    if(repeatedSubject) rest=rest.slice(repeatedSubject[0].length);
    const edgeReason = rest.match(/^(?:(?:deu|buoc)\s+)?phai (?:(?:di )?qua|dung) canh (\S+) (?:it nhat )?(?:hai|2) lan(?:,\s*tuc phai qua dinh (\S+) (?:it nhat )?(?:hai|2) lan)?$/u);
    if (rest && !edgeReason) return null;
    if (edgeReason && (!foldedRoute(edgeReason[1]!) || edgeReason[2] && !vocab.vertexLabels.some(v=>fold(v)===edgeReason[2]))) return null;
    return [body,{type:'degree',v:exact(degree[1]!),value:Number(degree[2]??degree[3])},...notes];
  }
  if (!positive) return null;
  const start = tail.match(new RegExp(`^(?:bat dau (?:tai|tu)|tu|xuat phat tu)(?: dinh)? (${labels})(?=$|[,:\\s])`,'u'));
  if (start) tail=tail.slice(start[0].length).trim();
  tail=tail.replace(/^[,:]\s*/u,'').replace(/^(?:chang han|vi du)\b\s*[:,]?\s*/u,'').replace(/^la\b\s*/u,'');
  // Every word after the declaration must belong to the route slot. Never
  // search backward from the last colon and silently drop an unknown clause.
  const vertices = foldedRoute(tail);
  if (!vertices || start && fold(vertices[0]!)!==start[1]) return null;
  const walkKind = hamilton ? cycle?'hamilton_cycle':'hamilton_path' : cycle?'euler_circuit':'euler_path';
  return [body,{type:'walk',kind:walkKind,vertices}];
}
