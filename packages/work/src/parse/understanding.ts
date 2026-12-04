import type { ClaimBody } from '@mathtwin/core';
import type { WorkLine, WorkVocabulary } from '../types.js';
import { escapeRegex, fold, symbols } from './text.js';
import { labelList, LabelError } from './labels.js';
import { writtenRoute } from './narrative.js';
import { namedWalk } from './named-walk.js';
import { proseClause } from './prose.js';
import { educationalSlots } from './educational-slots.js';
import { listItems } from './syntax.js';
import { returnLegSlots, traversalSlots } from './traversal-slots.js';
import { structuralSlots } from './structural-slots.js';

type Pairing = Extract<ClaimBody, { type: 'postman_pairing' }>;
export interface UnderstandingContext {
  pairings: Map<string, Pairing | null>;
  numbers: Set<number>;
  previous?: { value: number; unit: string };
  nnWalk?: string[];
  chosen?: Pairing;
  totalHeading?: boolean;
  ordinalPairings?: (Pairing|null)[];
}
/** Grammar transactions mutate containers, never the claims held in them. */
export function copyUnderstanding(state: UnderstandingContext): UnderstandingContext {
  return {...state,numbers:new Set(state.numbers),pairings:new Map(state.pairings),
    ...(state.nnWalk?{nnWalk:[...state.nnWalk]}:{}),
    ...(state.ordinalPairings?{ordinalPairings:[...state.ordinalPairings]}:{})};
}
const num = '\\d+(?:[.,]\\d+)?';
const numberOf = (s: string): number => Number(s.replace(',', '.'));
/** Grammar validation only; arithmetic truth remains entirely in core. */
function numericSyntax(input: string): boolean {
  if (input.length > 2000 || /\d\s+\d/u.test(input)) return false;
  const source = input.replace(/\s+/gu, '').replace(/[−–]/gu, '-').replace(/[×·]/gu, '*').replace(/:/gu, '/').replace(/,/gu, '.');
  const tokens = source.match(/\d+(?:\.\d+)?|[+*/()\-]/gu) ?? [];
  if (!tokens.length || tokens.join('') !== source) return false;
  let i = 0;
  const atom = (): boolean => {
    const token = tokens[i++];
    if (token === '+' || token === '-') return atom();
    if (token === '(') return sum() && tokens[i++] === ')';
    return token !== undefined && /^\d/u.test(token);
  };
  const product = (): boolean => {
    if (!atom()) return false;
    while (tokens[i] === '*' || tokens[i] === '/') { i++; if (!atom()) return false; }
    return true;
  };
  const sum = (): boolean => {
    if (!product()) return false;
    while (tokens[i] === '+' || tokens[i] === '-') { i++; if (!product()) return false; }
    return true;
  };
  return sum() && i === tokens.length;
}
const unit = '(?:km|m|phút|ph\\.?|giờ|giây)';
const money = '(?:nghìn đồng|ngàn đồng|ngđ|đ|k)';
export function canonicalUnit(s: string): string {
  const key = fold(s).replace(/[().]/gu, '').trim();
  return ({ m: 'm', km: 'km', ph: 'phút', phut: 'phút', gio: 'giờ', giay: 'giây' } as Record<string, string>)[key] ?? '';
}
const list = (s: string, vocab: WorkVocabulary): string[] | undefined => {
  try { const found = labelList(s.replace(/\b(?:và|va)\b/giu, ','), vocab.vertexLabels); return found.length ? found : undefined; } catch { return undefined; }
};
export function initialUnderstanding(vocab: WorkVocabulary): UnderstandingContext {
  return { pairings: new Map(), numbers: new Set([60, 1000, 3600, ...questionNumbers(vocab.questionText)]) };
}
export function questionNumbers(texts: string[]): number[] {
  return texts.flatMap(text => [...text.matchAll(/(?<![\p{L}\p{N}_])\d+(?:[.,]\d+)?(?![\p{L}\p{N}_])/gu)].map(m => numberOf(m[0])));
}
export function recordUnderstanding(body: ClaimBody, raw: string, state: UnderstandingContext): void {
  if (body.type === 'postman_pairing' && body.chosen) state.chosen = body;
  // Only typed numeric claims contribute constants. Unknown fragments never do.
  if ('value' in body && typeof body.value === 'number') {
    state.numbers.add(body.value);
    const suffix = raw.match(new RegExp(`(${num})\\s*\\(?(${unit})\\)?[.\\s]*$`, 'iu'));
    if (suffix && numberOf(suffix[1]!) === body.value) state.previous = { value: body.value, unit: canonicalUnit(suffix[2]!) };
  }
  if (body.type === 'unit_conversion') { state.numbers.add(body.to.value); state.previous = body.to; }
  if (body.type === 'nn_step') {
    if (!state.nnWalk || state.nnWalk.at(-1) !== body.from) state.nnWalk = [body.from];
    state.nnWalk.push(body.to);
  }
}
/** Closed grammar for calculations, with provenance checked before producing claims. */
export function calculationClaims(input: string, state: UnderstandingContext): ClaimBody[] | undefined {
  const text = input.trim().replace(/[.]$/u, '').replace(/^(?:⇒\s*)?(?:Vậy\s+)?(?:(?:tổng\s+)?thời gian(?:\s+(?:đi|di chuyển|cả chuyến|cần(?: đi)?|ngắn nhất|nhỏ nhất))?|đổi đơn vị)\s*(?::|=|là|bằng)\s*:?\s*/iu, '');
  const timeScalar = text.match(new RegExp(`^(${num})\\s*\\(?giờ\\)?$`,'iu'));
  if (timeScalar && /thoi gian/u.test(fold(input))) {
    const value=numberOf(timeScalar[1]!);
    return state.numbers.has(value) ? [{type:'arithmetic',expression:String(value),value}] : undefined;
  }
  const continuation = text.match(new RegExp(`^=\\s*(${num})\\s*\\(?(${unit})\\)?$`, 'iu'));
  if (continuation) return state.previous ? [{ type: 'unit_conversion', from: state.previous, to: { value: numberOf(continuation[1]!), unit: canonicalUnit(continuation[2]!) } }] : undefined;
  const direct = text.match(new RegExp(`^(${num})\\s*\\(?(${unit})\\)?\\s*=\\s*(${num})\\s*\\(?(${unit})\\)?$`, 'iu'));
  if (direct) return state.numbers.has(numberOf(direct[1]!)) ? [{ type: 'unit_conversion', from: { value: numberOf(direct[1]!), unit: canonicalUnit(direct[2]!) }, to: { value: numberOf(direct[3]!), unit: canonicalUnit(direct[4]!) } }] : undefined;
  if (!/[=≈]/u.test(text) || /[^\d\s.,+−–\-×·*/:()=≈\p{L}]/u.test(text)) return undefined;
  const parts = text.split(/\s*([=≈])\s*/u);
  if (parts.length < 3) return undefined;
  const pieces = parts.filter((_, i) => i % 2 === 0).map(part => {
    const match = part.match(new RegExp(`^(.*?)\\s*\\(?(${unit})\\)?$`, 'iu'));
    return { expression: match ? match[1]!.trim() : part.trim(), unit: match ? canonicalUnit(match[2]!) : undefined };
  });
  const available = new Set(state.numbers), bodies: ClaimBody[] = [];
  for (let i = 0; i < pieces.length - 1; i++) {
    const lhs = pieces[i]!, rhs = pieces[i + 1]!;
    const constants = [...lhs.expression.matchAll(/\d+(?:[.,]\d+)?/gu)].map(m => numberOf(m[0]));
    if (!constants.length || constants.some(n => !available.has(n))) return undefined;
    // Preserve arithmetic as source text. Only a literal fraction with an
    // explicit unit needs lexical normalization into a conversion quantity.
    const quantity = (expression: string): number | undefined => {
      const m = expression.match(/^(\d+(?:[.,]\d+)?)(?:\s*\/\s*(\d+(?:[.,]\d+)?))?$/u);
      if (!m) return undefined;
      const n = numberOf(m[1]!) / (m[2] ? numberOf(m[2]) : 1);
      return Number.isFinite(n) ? n : undefined;
    };
    if (!numericSyntax(lhs.expression)) return undefined;
    const value = quantity(lhs.expression);
    const rhsValue = quantity(rhs.expression);
    const approx = parts[2 * i + 1] === '≈';
    if (/^\d+(?:[.,]\d+)?$/u.test(rhs.expression)) {
      if (rhsValue === undefined) return undefined;
      if (lhs.unit && rhs.unit && lhs.unit !== rhs.unit) {
        if (value === undefined) return undefined;
        bodies.push({ type: 'unit_conversion', from: { value, unit: lhs.unit }, to: { value: rhsValue, unit: rhs.unit } });
      } else bodies.push({ type: 'arithmetic', expression: lhs.expression, value: rhsValue, ...(approx ? { approx: true } : {}) });
      available.add(rhsValue);
    } else {
      // A fraction with a unit followed by its explicit conversion expression.
      const rhsConstants = [...rhs.expression.matchAll(/\d+(?:[.,]\d+)?/gu)].map(m => numberOf(m[0]));
      if (rhsConstants.some(n => !available.has(n)) || value === undefined || !lhs.unit || i + 2 >= pieces.length) return undefined;
      const final = pieces[i + 2]!;
      if (!final.unit || !/^\d+(?:[.,]\d+)?$/u.test(final.expression)) return undefined;
      bodies.push({ type: 'arithmetic', expression: lhs.expression, value }, { type: 'unit_conversion', from: { value, unit: lhs.unit }, to: { value: numberOf(final.expression), unit: final.unit } });
    }
  }
  return bodies.length ? bodies : undefined;
}
export function inlineConversion(input: string, bodies: ClaimBody[]): ClaimBody | undefined {
  const match = input.trim().replace(/[.]$/u, '').match(new RegExp(`(${num})\\s*\\(?(${unit})\\)?\\s*=\\s*(${num})\\s*\\(?(${unit})\\)?$`, 'iu'));
  if (!match || !bodies.some(body => 'value' in body && body.value === numberOf(match[1]!))) return undefined;
  return { type: 'unit_conversion', from: { value: numberOf(match[1]!), unit: canonicalUnit(match[2]!) }, to: { value: numberOf(match[3]!), unit: canonicalUnit(match[4]!) } };
}

/** Slot rules use vocabulary only; no graph or solver is available here. */
export function understandingClaims(input: string, vocab: WorkVocabulary, state: UnderstandingContext): ClaimBody[] | null | undefined {
  try { return readUnderstandingClaims(input, vocab, state); }
  catch (error) { if (error instanceof LabelError) return null; throw error; }
}
function readUnderstandingClaims(input: string, vocab: WorkVocabulary, state: UnderstandingContext): ClaimBody[] | null | undefined {
  const structural = structuralSlots(input, vocab);
  if (structural !== undefined) return structural;
  const returnLeg = returnLegSlots(input, vocab);
  if (returnLeg !== undefined) return returnLeg;
  if (vocab.task === 'shortest_path' && /^(?:ghi lai:\s*)?(?:nhan|khoang cach|do dai)\b/u.test(fold(input))) return undefined;
  const named = namedWalk(input, vocab);
  if (named !== undefined) return named;
  const traversal = traversalSlots(input, vocab);
  if (traversal !== undefined) return traversal;
  const educational = educationalSlots(input, vocab);
  if (educational !== undefined) return educational;
  if (/[-—–]{2,}/u.test(input)) return null;
  const text = fold(input).replace(/[.;]+$/u, '').replace(/^[+→)\s]+/u, '');
  if (/[?]|\b(?:hoac|co le)\b/u.test(text)) return undefined;
  // Endpoint-only narration cannot identify one of several parallel edges.
  // In particular, its written weight must never be used to pick an edge name.
  if (/\bluot\b/u.test(text) && /\bcanh\b/u.test(text) && /\bdai\b/u.test(text)) return null;
  const label = vocab.vertexLabels.map(v => escapeRegex(fold(v))).sort((a, b) => b.length - a.length).join('|');
  const exact = (s: string): string => vocab.vertexLabels.find(v => fold(v) === s)!;
  const count = text.match(/^(?:tu do thi (?:tren|nay) ta thay\s+)?do thi co (\d+) dinh(?: nhung)?$/u);
  if (count) return [{ type: 'vertex_count', value: Number(count[1]) }];
  const parityNote = input.match(/^(.*?)\s*:\s*d\s+(\S+)\s*=\s*(\d+)\s*(?:còn)?\s*$/iu);
  if (parityNote) {
    const prefix = understandingClaims(parityNote[1]!, vocab, state);
    const vertex = vocab.vertexLabels.find(v => fold(v) === fold(parityNote[2]!));
    if (prefix?.every(body => body.type === 'vertex_parity') && vertex) return [...prefix, { type: 'degree', v: vertex, value: Number(parityNote[3]) }];
  }
  const pair = `(?:(${label})\\s*,\\s*(${label})|(${label})(${label}))`;
  const dPair = `d\\s*\\(?\\s*${pair}\\s*\\)?`;
  if (vocab.task === 'postman') {
    const repeated = text.match(/^((?:(?:cac|hai) )?dinh (?:bac )?le(?: la)?\s*:?\s*.+?)\s*[,.;]\s*((?:ta )?di lap(?: lai)? duong .+)$/u);
    if (repeated) {
      const subject = repeated[1]!.replace(/^(?:(?:cac|hai) )?dinh (?:bac )?le(?: la)?\s*:?\s*/u,'');
      const vertices = list(subject.replace(/\bva\b/gu,','),vocab);
      const duplicate = understandingClaims(repeated[2]!,vocab,state);
      return vertices && duplicate?.length ? [{type:'odd_vertices',vertices},...duplicate] : null;
    }
    const ordinalCandidate=text.match(/^(.+?):\s*(.+),\s*tong\s+([\d.,]+)$/u);
    if(ordinalCandidate && /\bvoi\b/u.test(ordinalCandidate[1]!)) {
      const pairs=ordinalCandidate[1]!.split(/\s*,\s*/u).map(part=>list(part.replace(/\bvoi\b/gu,','),vocab));
      const fragments=ordinalCandidate[2]!.split(/,\s*(?=[\p{L}_][\p{L}\p{N}_]*\s*=)/u);
      if(pairs.some(pair=>pair?.length!==2) || fragments.length!==pairs.length) return null;
      const lengths: Extract<ClaimBody,{type:'length'}>[]=[];
      for(let i=0;i<fragments.length;i++) {
        const m=fragments[i]!.match(/^([\p{L}\p{N}_]+)\s*=\s*([\d.,+\s]+?)(?:\s*=\s*([\d.,]+))?$/u);
        const route=m && writtenRoute(m[1]!,{...vocab,vertexLabels:vocab.vertexLabels.map(fold)})?.map(exact);
        const terms=m?.[2]!.split('+').map(s=>numberOf(s.trim()));
        if(!m || !route || !terms || !m[3] && terms.length>1 || route[0]!==pairs[i]![0] || route.at(-1)!==pairs[i]![1]) return null;
        lengths.push({type:'length',vertices:route,value:numberOf(m[3]??m[2]!),...(m[3]?{terms}:{})});
      }
      const body: Pairing={type:'postman_pairing',pairs:pairs as [string,string][],terms:lengths.map(body=>body.value),value:numberOf(ordinalCandidate[3]!)};
      (state.ordinalPairings??=[]).push(body);
      return [...lengths,body];
    }
    const chosenOrdinal=text.match(/^cach ghep (?:thu )?(nhat|hai|ba|\d+) co tong (?:nho|ngan) nhat (?:la|bang) ([\d.,]+)\.\s*(.+)$/u);
    if(chosenOrdinal) {
      const ordinals: Record<string,number>={nhat:1,hai:2,ba:3};
      const previous=state.ordinalPairings?.[(ordinals[chosenOrdinal[1]!]??Number(chosenOrdinal[1]))-1];
      const duplicate=understandingClaims(chosenOrdinal[3]!,vocab,state);
      if(!previous || !duplicate?.length || !duplicate.every(body=>body.type==='postman_duplicate')) return null;
      const pairs=duplicate.map(body=>[body.vertices[0]!,body.vertices.at(-1)!]);
      if(JSON.stringify(pairs)!==JSON.stringify(previous.pairs)) return null;
      return [{...previous,value:numberOf(chosenOrdinal[2]!),chosen:true},...duplicate];
    }
    if (/^cac (?:cach|truong hop) ghep cap\s*:$/u.test(fold(input))) return [];
    const duplicatePaths = text.match(/^(?:(?:cac )?canh (?:phai )?di lap (?:la|gom)|(?:ta\s+)?di lap(?: lai)? (?:cac )?(?:duong|canh))\s+(.+)$/u);
    if (duplicatePaths) {
      const route = writtenRoute(duplicatePaths[1]!,{...vocab,vertexLabels:vocab.vertexLabels.map(fold)});
      if (route && /\bduong\b/u.test(duplicatePaths[0]!) && !/[,;]/u.test(duplicatePaths[1]!)) return [{type:'postman_duplicate',vertices:route.map(exact)}];
      const paths = duplicatePaths[1]!.split(/\s*(?:[,;]|\bva\b|\bvoi\b| - )\s*/u).filter(Boolean).map(path => list(symbols(path), vocab));
      if (!paths.length || paths.some(path => !path || path.length < 2)) return null;
      // Comma-separated consecutive edges denote one path. Disjoint paths
      // separated by “và” retain their independent pairing meaning.
      if (paths.slice(1).every((path, index) => path![0] === paths[index]!.at(-1))) {
        return [{ type: 'postman_duplicate', vertices: [paths[0]![0]!, ...paths.flatMap(path => path!.slice(1))] }];
      }
      // Split only at a literal endpoint discontinuity. Never reverse a piece
      // or consult graph adjacency to make the list fit.
      const groups: string[][] = [];
      for (const path of paths) {
        const previous=groups.at(-1);
        if (previous && previous.at(-1)===path![0]) previous.push(...path!.slice(1));
        else {
          // A shared endpoint in the wrong written orientation admits another
          // segmentation. Do not turn it into independent duplicated paths.
          if(previous?.some(vertex=>path!.includes(vertex))) return null;
          groups.push([...path!]);
        }
      }
      return groups.map(vertices => ({ type: 'postman_duplicate', vertices }));
    }
    const extra = text.match(new RegExp(`^(?:cong|them) chi phi (?:nhan doi|di lap|di lai) toi uu\\s*=\\s*(${num})\\s*(?:km|m|phut)?\\s*(?:=>|⇒|→)\\s*tong$`, 'u'));
    if (extra) {
      if (!state.chosen) return null;
      state.totalHeading = true;
      return [{ ...state.chosen, value: numberOf(extra[1]!), chosen: true }];
    }
    const distance = new RegExp(`${dPair}\\s*=\\s*(${num})`, 'gu');
    const matches = [...text.matchAll(distance)];
    const distanceResidue = text.replace(distance, '').replace(/^(?:(?:ta (?:co|tinh)|khoang cach)\s*:?\s*(?:=>|→|⇒)?\s*)/u, '').replace(/[\s,;]+/gu, '');
    const heading = distanceResidue.endsWith(':') ? distanceResidue.slice(0, -1) : undefined;
    const lexicalHeading = heading !== undefined && !/\d|[=?]/u.test(heading) && !vocab.vertexLabels.some(v => new RegExp(`\\b${escapeRegex(fold(v))}\\b`, 'u').test(heading));
    if (matches.length && (!distanceResidue || lexicalHeading)) return matches.map(m => ({ type: 'shortest_length', from: exact(m[1] ?? m[3]!), to: exact(m[2] ?? m[4]!), value: numberOf(m[5]!) }));
    // A failed list must never reach the legacy first-subject/last-value parser.
    if (matches.length > 1) return null;
    const numbered = text.match(/^(?:\((\d+)\)|(?:cach|truong hop|th)\s*\(?(\d+)\)?)\s*:?\s*(?:ghep\s+)?(.+)$/u);
    if (numbered) {
      const m = numbered[3]!.match(/^(.+?)\s*:\s*([\d.,+\s]+?)\s*=\s*([\d.,]+)$/u);
      if (m) {
        const pairs = listItems(m[1]!).map(p => list(symbols(p), vocab));
        if (!pairs.length || pairs.some(p => p?.length !== 2)) return null;
        const body: Pairing = { type: 'postman_pairing', pairs: pairs as [string,string][], terms: m[2]!.split('+').map(s => numberOf(s.trim())), value: numberOf(m[3]!) };
        const key = numbered[1] ?? numbered[2]!;
        state.pairings.set(key, state.pairings.has(key) ? null : body);
        return [body];
      }
    }
    const candidate = text.match(/^(?:th\s*|truong hop\s*)(\d+)\s*:\s*(.+)$/u);
    if (candidate) {
      const math = candidate[2]!.match(/^(.*?)=\s*([\d.,+\s]+?)(?:=\s*([\d.,]+))?$/u);
      if (!math) return undefined;
      // The explicit distance sum is authoritative; the introductory pair list
      // must name exactly the same pairs, in the same order.
      const pieces = math[1]!.split(/,?\s*ta co\s+/u);
      const expression = pieces.at(-1)!;
      const pairs: [string, string][] = [];
      const pattern = new RegExp(`(?:d\\s*)?\\(?\\s*${pair}\\s*\\)?`, 'gu');
      let residue = expression.replace(pattern, (_whole, a: string, b: string, c: string, d: string) => { pairs.push([exact(a ?? c), exact(b ?? d)]); return ''; });
      residue = residue.replace(/[+\s]+/gu, '');
      if (!pairs.length || residue) return undefined;
      if (pieces.length > 1) {
        const intro = pieces[0]!.replace(/[\s,]+$/u, '');
        const listed: [string, string][] = [];
        const rest = intro.replace(pattern, (_whole, a: string, b: string, c: string, d: string) => { listed.push([exact(a ?? c), exact(b ?? d)]); return ''; }).replace(/\bva\b|[\s,]+/gu, '');
        if (rest || JSON.stringify(listed) !== JSON.stringify(pairs)) return undefined;
      }
      const values = math[2]!.split('+').map(s => numberOf(s.trim()));
      if (values.length !== 1 && !math[3]) return undefined;
      const body: Pairing = { type: 'postman_pairing', pairs, value: math[3] ? numberOf(math[3]) : values[0]!, ...(math[3] ? { terms: values } : {}) };
      state.pairings.set(candidate[1]!, state.pairings.has(candidate[1]!) ? null : body);
      return [body];
    }
    const chosen = text.match(/^(?:ta thay de toi uu bai toan\s+)?(?:ta\s+)?chon (?:truong hop|th|cach)\s*\(?(\d+)\)?(.*)$/u);
    if (chosen) {
      const body = state.pairings.get(chosen[1]!);
      if (!body) return null;
      const tail = chosen[2]!.replace(/^[\s,]+/u, '');
      const value = tail.match(new RegExp(`^co tong (?:nho|ngan) nhat (${num})\\s*(?:km|m)?$`, 'u'));
      const reason = tail.match(/^vi (?:nho|ngan) nhat(?:,\s*(.+))?$/u);
      if (tail && !value && !reason) return null;
      const extra = reason?.[1] ? understandingClaims(reason[1], vocab, state) : [];
      if (!extra) return null;
      return [{ ...body, ...(value ? { value: numberOf(value[1]!) } : {}), chosen: true }, ...extra];
    }
    const duplicate = text.match(/^(?:ta\s+)?(?:chon\s+)?di lai canh\s+(.+?)(?:\s+voi tong (?:quang duong|do dai) (?:la|bang)\s+([\d.,]+))?$/u);
    if (duplicate) {
      const pairs = duplicate[1]!.split(/\s+va\s+/u).map(s => list(s, vocab));
      if (pairs.some(p => p?.length !== 2)) return undefined;
      const bodies: ClaimBody[] = pairs.map(p => ({ type: 'postman_duplicate', vertices: p! }));
      if (duplicate[2]) bodies.push({ type: 'postman_pairing', pairs: pairs as [string, string][], value: numberOf(duplicate[2]), chosen: true });
      return bodies;
    }
  }
  const all = text.match(/^(?:moi|tat ca(?: cac)?|cac) dinh\s+(?:deu\s+)?(?:co\s+|la\s+)?bac (le|chan)$/u);
  if (all) return [{ type: 'vertex_parity', vertices: vocab.vertexLabels, parity: all[1] === 'le' ? 'odd' : 'even' }];
  const parity = text.match(/^(?:(?:chi co|chi)\s+)?(?:(?:\d+|cac|nhung)\s+)?dinh\s+(.+?)\s+(?:deu\s+)?(?:la\s+|co\s+)?(?:bac dinh\s+)?bac\s+(le|chan)(.*)$/u)
    ?? text.match(/^(?:(?:chi co|chi)\s+)?(.+?)\s+(?:deu\s+)?(?:la\s+|co\s+)?bac\s+(le|chan)(.*)$/u);
  if (parity && !parity[3]!.trim()) {
    const vertices = /^(?:moi|tat ca(?: cac)?|cac)$/u.test(parity[1]!) ? vocab.vertexLabels : list(parity[1]!, vocab);
    if (vertices) return [{ type: 'vertex_parity', vertices, parity: parity[2] === 'le' ? 'odd' : 'even', ...(/^chi\b/u.test(text) ? { exclusive: true } : {}) }];
    if (/^[\p{L}\p{N}_]+(?:\s*(?:,|va)\s*[\p{L}\p{N}_]+)*$/u.test(parity[1]!)) return null;
  }
  const chain = new RegExp(`^(?:(?:va )?ta co\\s*)?((?:d\\s+(${label})\\s*=\\s*)+)(${num})$`, 'u').exec(text);
  if (chain) return [...chain[1]!.matchAll(new RegExp(`d\\s+(${label})\\s*=`, 'gu'))].map(m => ({ type: 'degree', v: exact(m[1]!), value: numberOf(chain[3]!) }));
  const grouped = text.split(/\s*,?\s*(?:va|nen|do do)\s+|,\s*(?=cac dinh)/u);
  const degreeBodies: ClaimBody[] = [];
  for (const clause of grouped) {
    const m = clause.match(/^(?:cac dinh\s+|dinh\s+)?([^()]+?)\s+co\s+(?:bac\s+(\d+)|(\d+)\s+bac)$/u);
    const vertices = m && list(m[1]!, vocab);
    if (!m || !vertices) { degreeBodies.length = 0; break; }
    degreeBodies.push(...vertices.map(v => ({ type: 'degree' as const, v, value: Number(m[2] ?? m[3]) })));
  }
  if (degreeBodies.length) return degreeBodies;
  const consequence = input.match(/^(.*?)\s+(?:nên|do đó)\s+(.+)$/iu);
  if (consequence) {
    const degree = understandingClaims(consequence[1]!, vocab, state);
    const conclusion = proseClause(consequence[2]!, vocab, { ...(/\bbac 1\b/u.test(text) ? { reason: 'degree1' as const } : {}) });
    if (degree?.length && degree.every(body => body.type === 'degree')) return conclusion?.length ? [...degree, ...conclusion] : null;
  }
  const noEdge = text.match(/^khong co canh(?: nao)? tu\s+(.+?)\s+(?:sang|den|toi)\s+(.+)$/u);
  if (noEdge) { const a = list(noEdge[1]!, vocab), b = list(noEdge[2]!, vocab); if (a && b) return [{ type: 'no_edge_between', a, b }]; }
  const reach = new RegExp(`^tu (${label})\\s+(chi\\s+)?(?:di (?:duoc )?(?:toi|den)|(?:toi|den) duoc)\\s+(.+)$`, 'u').exec(text);
  if (reach && ['path', 'connectivity'].includes(vocab.task)) { const vertices = list(reach[3]!, vocab); if (vertices) return [{ type: 'reachable', from: exact(reach[1]!), vertices, value: true, ...(reach[2] ? { exclusive: true } : {}) }]; }
  const disconnected = new RegExp(`^(?:do thi khong lien thong,?\\s*(?:chang han\\s+)?)?giua hai dinh (${label}) va (${label}) khong co duong di$`, 'u').exec(text);
  if (disconnected) return [...(/^do thi/u.test(text) ? [{ type: 'connected' as const, value: false }] : []), { type: 'reachable', from: exact(disconnected[1]!), vertices: [exact(disconnected[2]!)], value: false }];
  if (vocab.task === 'tsp') {
    const row = input.trim().replace(/[.]$/u,'').match(/^(?:Xuất phát từ|Bắt đầu tại)\s+(\S+)\s*[,;:]\s*(?:chu trình\s+)?(.+?)\s*[,;]\s*tổng (?:chiều dài|chi phí|độ dài)\s*:?\s*([\d.,]+)\s*(?:km|m)?$/iu)
      ?? input.trim().replace(/[.]$/u,'').match(/^Điểm xuất phát\s+(\S+)\s*(?:→|->)\s*(.+?)\s*(?:→|->)\s*([\d.,]+)\s*(?:km|m)?$/iu);
    if (row) {
      const vertices=writtenRoute(row[2]!,vocab), start=vocab.vertexLabels.find(v=>fold(v)===fold(row[1]!));
      return vertices && start===vertices[0] ? [{type:'walk',kind:'tsp_tour',vertices},{type:'length',vertices,value:numberOf(row[3]!)}] : null;
    }
    const nnText=text.replace(/^(?:xuat phat tu|bat dau tai)\b/u,'tu')
      .replace(/,\s*trong cac dinh chua (?:den|tham|di qua),\s*(?:dinh )?gan nhat/u,', dinh gan nhat');
    const nn = new RegExp(`^tu (${label}),?\\s*(?:dinh|lang gieng) (?:chua (?:den|tham|di qua) )?gan (?:(${label}) )?nhat la (${label}),?\\s*(.+?)\\s*=\\s*(${num})(?:\\s*\\(?(?:${fold(money)}|km|m)\\)?)?$`, 'u').exec(nnText);
    if (nn) {
      const from = exact(nn[1]!), to = exact(nn[3]!), vertices = list(nn[4]!, vocab);
      if (nn[2] && nn[2]!==nn[1]) return null;
      if (vertices?.length === 2 && vertices[0] === from && vertices[1] === to) return [{ type: 'nn_step', from, to }, { type: 'length', vertices, value: numberOf(nn[5]!) }];
    }
    const back = new RegExp(`^(?:(?:den day )?(?:het|khong con) dinh chua (?:den|tham|di qua),?\\s*)?(?:(?:vi vay|do do)\\s+)?quay (?:tro )?ve (${label})[,:]?\\s*(.+?)\\s*=\\s*(${num})(?:\\s*\\(?(?:${fold(money)}|km|m)\\)?)?$`, 'u').exec(text);
    if (back) {
      const vertices = list(back[2]!, vocab), walk = state.nnWalk;
      if (walk && vertices?.length === 2 && vertices[0] === walk.at(-1) && vertices[1] === exact(back[1]!)) return [{ type: 'walk', kind: 'tsp_tour', vertices: [...walk, exact(back[1]!)] }, { type: 'length', vertices, value: numberOf(back[3]!) }];
      return null;
    }
    const start = new RegExp(`^(?:\\+\\)\\s*)?(?:use|dung|su dung|ap dung) thuat toan lang gieng gan nhat (?:doi voi|tu) dinh xuat phat (${label}),?\\s*(?:ta co)?\\s*:$`, 'u').exec(fold(input));
    if (start) { state.nnWalk = [exact(start[1]!)]; return []; }
  }
  // In shortest_path tasks weights may themselves be hours. The common route
  // length/final-answer slots check these against the graph, like kilometres.
  // A calculation whose every constant has a provenance (earlier claim, question
  // text, unit factor) is still arithmetic, e.g. distance/speed then + rest time.
  const calculation=calculationClaims(input,state);
  if (vocab.task==='shortest_path' && /\bthoi gian\b/u.test(text)) return calculation?.length ? calculation : undefined;
  return calculation??(/^(?:⇒\s*)?(?:vay )?(?:tong )?thoi gian\b/u.test(text)?null:undefined);
}

/** A declared list of equal cheapest tours is a set of independent candidates. */
export function tourConclusion(input: string, vocab: WorkVocabulary): ClaimBody[] | undefined {
  if (vocab.task !== 'tsp') return undefined;
  const declaration=input.trim().replace(/^(?:⇒\s*|Vậy\s*)/iu,'').replace(/^[a-d][).]\s*/iu,'').replace(/[.]$/u,'')
    .match(/^Chu trình ngắn nhất (?:có (?:độ dài|chiều dài)|dài)\s+([\d.,]+)\s*(?:km|m)?\s*,\s*(?:gồm(?: các chu trình)?|đó là(?: các chu trình)?)\s*:\s*(.+)$/iu);
  if(declaration) {
    const tours=declaration[2]!.split(/\s*,\s*/u).map(route=>writtenRoute(route,vocab));
    if(tours.some(route=>!route)) return undefined;
    const value=numberOf(declaration[1]!);
    return [...tours.flatMap(vertices=>[{type:'walk' as const,kind:'tsp_tour' as const,vertices:vertices!},{type:'length' as const,vertices:vertices!,value}]),{type:'final_answer',value}];
  }
  const forward = input.trim().replace(/^[a-d][).]\s*/iu,'').replace(/[.]$/u,'').match(/^(?:(Một|Hai|Ba|Bốn|\d+)\s+(?:đường đi|chu trình)|Các chu trình)\s+ngắn nhất\s+có\s+(?:(?:cùng\s+)?(?:chiều dài|độ dài|tổng chi phí))\s+([\d.,]+)\s*(?:km|m)?\s*(?:,\s*đó là(?: các chu trình)?\s*)?:\s*(.+)$/iu);
  if (forward) {
    const tours=forward[3]!.split(/\s*,\s*/u).map(route=>writtenRoute(route,vocab));
    const counts: Record<string,number>={mot:1,hai:2,ba:3,bon:4};
    if (tours.some(route=>!route) || forward[1] && (counts[fold(forward[1])]??Number(forward[1]))!==tours.length) return undefined;
    const value=numberOf(forward[2]!);
    return [...tours.flatMap(vertices=>[{type:'walk' as const,kind:'tsp_tour' as const,vertices:vertices!},{type:'length' as const,vertices:vertices!,value}]),{type:'final_answer',value}];
  }
  const match = input.trim().replace(/[.]$/u, '').match(/^(?:Vậy\s+)?(?:có\s+(\d+)\s+chu trình|các chu trình)\s+(.+?)\s+(?:thỏa mãn đề bài và chi phí|(?:đều\s+)?có chi phí)\s+(?:thấp|nhỏ) nhất là\s+([\d.,]+)\s*(?:nghìn đồng|ngđ|đ|k)?$/iu);
  if (!match) return undefined;
  const tours = match[2]!.split(/\s*,\s*/u).map(route => writtenRoute(route, vocab));
  if (tours.some(route => !route) || match[1] && Number(match[1]) !== tours.length) return undefined;
  const value = numberOf(match[3]!);
  return [...tours.flatMap(vertices => [{ type: 'walk' as const, kind: 'tsp_tour' as const, vertices: vertices! }, { type: 'length' as const, vertices: vertices!, value }]), { type: 'final_answer', value }];
}

export function tspTable(lines: WorkLine[], vocab: WorkVocabulary): { body: ClaimBody; sources: WorkLine[] }[] | undefined {
  if (vocab.task !== 'tsp' || !/dinh.*\|.*chu trinh.*\|.*tong/u.test(fold(lines[0]?.text ?? ''))) return undefined;
  const entries: { body: ClaimBody; sources: WorkLine[] }[] = [];
  for (const line of lines.slice(1)) {
    const cells = line.text.split('|').map(s => s.trim());
    const vertices = cells[1] && writtenRoute(cells[1], vocab);
    if (cells.length !== 3 || !vocab.vertexLabels.includes(cells[0]!) || !vertices || vertices[0] !== cells[0] || !/^\d+(?:[.,]\d+)?$/u.test(cells[2]!)) return undefined;
    entries.push({ body: { type: 'walk', kind: 'tsp_tour', vertices }, sources: [line] }, { body: { type: 'length', vertices, value: numberOf(cells[2]!) }, sources: [line] });
  }
  return entries.length ? entries : undefined;
}
