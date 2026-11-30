import type { ClaimBody } from '@mathtwin/core';
import type { WorkLine, WorkVocabulary } from '../types.js';
import { escapeRegex, fold, symbols } from './text.js';
import { labelList } from './labels.js';
import { hasWrittenLabel, planningProse, proseClause, qualitativeProse } from './prose.js';
import { readingConfidence } from './confidence.js';
import { strikeUncertain } from '../strikes.js';
import { copyUnderstanding, understandingClaims, tourConclusion } from './understanding.js';
import type { UnderstandingContext } from './understanding.js';
import { assertionClauses } from './syntax.js';

interface Entry { body: ClaimBody; sources: WorkLine[] }
export interface NarrativeResult { count: number; entries: Entry[]; routes?: { number: string; vertices: string[] }[]; unchecked?: boolean; prose?: boolean }
export type NumberedRoutes = Map<string, string[] | null>;
const degreeSubjectCache = new Map<string, RegExp>();
function degreeSubject(input: string, vocab: WorkVocabulary): boolean {
  const key=JSON.stringify(vocab.vertexLabels);
  let pattern=degreeSubjectCache.get(key);
  if(!pattern) {
    const label=vocab.vertexLabels.map(v=>escapeRegex(fold(v))).sort((a,b)=>b.length-a.length).join('|');
    if(!label) return false;
    pattern=new RegExp(`^(?:(?:cac dinh|dinh)\\s+)?(?:${label})(?:\\s*(?:,|va)\\s*(?:${label})|\\s+(?:${label}))*[,]?$`,'u');
    if(degreeSubjectCache.size>=1024) degreeSubjectCache.clear();
    degreeSubjectCache.set(key,pattern);
  }
  return pattern.test(input);
}

/** Lexical segmentation only. Adjacency, weights and optimality are unavailable here. */
const routeCache = new Map<string, string[] | null>();
export function writtenRoute(input: string, vocab: WorkVocabulary): string[] | undefined {
  const key = JSON.stringify([input, vocab.vertexLabels]);
  const cached = routeCache.get(key);
  if (cached !== undefined) return cached === null ? undefined : [...cached];
  const result = readWrittenRoute(input, vocab);
  if (routeCache.size >= 8192) routeCache.clear();
  routeCache.set(key, result ?? null);
  return result ? [...result] : undefined;
}
function readWrittenRoute(input: string, vocab: WorkVocabulary): string[] | undefined {
  const source = symbols(input).replace(/^[\s:]+|[\s:,.=]+$/gu, '');
  if (!source || /(?:→|-)\s*$/u.test(source)) return undefined;
  if (/[→,\s-]/u.test(source)) {
    const tokens = source.split(/\s*(?:→|-|,)\s*|\s+/u).filter(Boolean);
    const labels = tokens.map((token) => {
      const exact = vocab.vertexLabels.filter((label) => label.toLowerCase() === token.toLowerCase());
      return exact.length === 1 ? exact : exact.length > 1 ? undefined : writtenRoute(token, vocab);
    });
    const vertices = labels.every((choices) => choices !== undefined) ? labels.flatMap((choices) => choices!) : [];
    return vertices.length >= 2 ? vertices : undefined;
  }
  // Dynamic programming caps alternatives at two without exponential search.
  const ways: string[][][] = Array.from({ length: source.length + 1 }, () => []);
  ways[source.length] = [[]];
  for (let offset = source.length - 1; offset >= 0; offset--) {
    for (const label of vocab.vertexLabels) {
      if (!source.startsWith(label, offset)) continue;
      for (const tail of ways[offset + label.length] ?? []) {
        ways[offset]!.push([label, ...tail]);
        if (ways[offset]!.length === 2) break;
      }
      if (ways[offset]!.length === 2) break;
    }
  }
  return ways[0]!.length === 1 && ways[0]![0]!.length >= 2 ? ways[0]![0] : undefined;
}

const number = '\\d+(?:[.,]\\d+)?';
const unit = '(?:km|m|cm|mm|phut|ph\\.?|gio|giay|dong|vnd|nghin dong|ngan dong|trieu dong|ngd|d|k)';
const unitSuffix = new RegExp(`\\s*\\(?\\s*${unit}\\s*\\)?\\s*$`, 'u');
const scalar = (text: string): number => Number(text.replace(',', '.'));
interface Sum { terms?: number[]; value: number }
interface Arithmetic { sum?: Sum; edges?: string[]; start: number }
interface Slots {
  vertices?: string[]; edges?: string[] | undefined; sum?: Sum; number?: string | undefined;
  euler?: 'euler_path' | 'euler_circuit' | undefined; duplicate: boolean; conclusion: boolean;
  allEdges: boolean; base: boolean; total: boolean; subject: boolean;
  anchor?: string;
  endpoints: string[][]; pending: 'route' | 'sum' | 'syntax' | undefined;
  invalid: boolean;
  shortestSubroute?: boolean;
  routeAttempt?: boolean;
}
const topic = /\b(?:duong|dg|chu trinh|lo trinh|hanh trinh|thu tu|lan luot|tuyen|tong|quang|chi phi|thoi gian|do dai|trong so|dai|lap|di lai|nhan doi)\b/u;
const lengthTopic = /\b(?:tong|do dai|chieu dai|trong so|quang duong|chi phi|thoi gian|dai|q\.d)\b/u;
const connectors = new Set('va voi co tong la bang s nay no cua tuong ung do chieu dai trong so quang duong dg q d chi phi thoi gian dai ngan nhanh it nhat nho thap duong di chu trinh hanh lo can tim gia tri ghi nhan duoc nguoi phai cac ca vay'.split(' '));
// Grammar words surrounding slots. Numbers, unknown words and negation are never padding.
const routeWords = new Set(('thu tu lan luot mot moi cac nhung xet ta co the duoc xac dinh vi du ve duong dg di dc chu trinh lo tuyen hanh '
  + 'euler ngan nhat nho thap lap lai nhan doi quay tro ve diem dinh xuat phat bat dau ket thuc '
  + 'tu den o tai va la voi can tim vay nen suy ra thoa man tong do dai cua no nay '
  + 'de cho nguoi dua thu chi phi quang thoi gian trong so the nao theo thuat toan gan nhan vi do canh tat ca qua s ban dau '
  + 'dung lien thong nhan vien phut km gio giay nghin dong dijkstra thi them gia tri ghi nhan duoc chon toi cuoi noi tiep tuc du lich nhu vay phai ma xe chieu nhanh it ca').split(' '));
function orthography(input: string): string {
  return symbols(input).replace(/đ\.?\s*dài/giu, 'độ dài').replace(/t\.?\s*số/giu, 'trọng số')
    .replace(/quảng/giu, 'quãng');
}
/** Masks retain source offsets; ordinary fold() also collapses whitespace. */
function alignedFold(input: string): string {
  return input.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/gu, 'd').toLowerCase();
}
function withoutNotes(input: string, vocab: WorkVocabulary): string {
  return input.replace(/\(([^()]*)\)/gu, (whole, note: string) => qualitativeProse(note, vocab) ? ' '.repeat(whole.length) : whole);
}
function allowed(input: string, words: Set<string>): boolean {
  return fold(input).replace(/[\s:,.=()→•-]|⇒|=>/gu, ' ').split(/\s+/u).filter(Boolean).every((word) => words.has(word));
}
function edgeRefs(input: string, vocab: WorkVocabulary): string[] | undefined {
  const tokens = input.replace(/^\s*=\s*|\s*=\s*$/gu, '').split(/\s*\+\s*/u);
  if (tokens.length < 2) return undefined;
  const refs = tokens.map((token) => {
    const named = vocab.edgeNames.filter((name) => name === token.trim());
    const route = writtenRoute(token, vocab);
    if (named.length && route) return undefined;
    return named.length === 1 ? named[0] : route?.length === 2 ? JSON.stringify(route) : undefined;
  });
  return refs.every((ref) => ref !== undefined) ? refs as string[] : undefined;
}
/** Numbers and optional named terms occupy a single arithmetic slot. */
function arithmetic(input: string, vocab: WorkVocabulary): Arithmetic | undefined {
  let text = input.trim().replace(/[.;]+$/u, '');
  // A trailing unit conversion is outside graph arithmetic; retain the original sum.
  const conversion = text.match(new RegExp(`^(.*?${number}\\s*\\(?${unit}\\)?)[ ]*=\\s*${number}\\s*\\(?${unit}\\)?$`, 'iu'));
  if (conversion) text = conversion[1]!;
  const folded = fold(text).replace(unitSuffix, '').replace(/\)\s*$/u, '').trim().replace(/\+\s*$/u, '');
  const match = folded.match(new RegExp(`(${number}(?:\\s*\\+\\s*${number})*)(?:\\s*=\\s*(${number}))?$`, 'u'));
  if (!match || match.index === undefined || /[\p{L}\p{N}_]/u.test(folded[match.index - 1] ?? '')) return undefined;
  const terms = match[1]!.split(/\s*\+\s*/u).map(scalar);
  const partial = match[2] === undefined && terms.length > 1 || /[+]\s*$/u.test(text);
  const sum: Sum | undefined = partial ? undefined : match[2] === undefined ? { value: terms[0]! } : { terms, value: scalar(match[2]) };
  const before = text.slice(0, match.index).trimEnd();
  // Read edge references immediately before the numeric equality, preserving identity.
  if (before) {
    const lhs = before.replace(/=\s*$/u, '');
    const boundaries = [0, ...[...lhs.matchAll(/[:=]/gu)].map((m) => m.index + 1)];
    for (const start of boundaries) {
      const edges = edgeRefs(lhs.slice(start).trim(), vocab);
      if (edges) return { ...(sum ? { sum } : {}), edges, start };
    }
  }
  return { ...(sum ? { sum } : {}), start: match.index };
}
function endpointPattern(label: string): RegExp {
  const vertex=`(?:(?:dinh|diem)\\s+)?(${label})`;
  return new RegExp(`\\b(?:tu\\s+${vertex}\\s*(?:(?:den|toi|ve|→|-)\\s*|va\\s+ket thuc\\s+(?:tai|o)\\s+)${vertex}|giua\\s+${vertex}\\s+va\\s+${vertex})(?=$|[\\s:.,(])`,'gu');
}
function endpoints(input: string, vocab: WorkVocabulary): { pairs: string[][]; rest: string } {
  const label = vocab.vertexLabels.map((v) => escapeRegex(fold(v))).join('|');
  if (!label) return { pairs: [], rest: input };
  const pairs: string[][] = [];
  const pattern = endpointPattern(label);
  const rest = fold(input).replace(pattern, (_whole, start: string|undefined, end: string|undefined, betweenStart: string|undefined, betweenEnd: string|undefined) => {
    const from=start??betweenStart, to=end??betweenEnd;
    pairs.push([vocab.vertexLabels.find((v) => fold(v) === from)!, vocab.vertexLabels.find((v) => fold(v) === to)!]);
    return ' ';
  });
  return { pairs, rest };
}
/** Find maximal lexical label runs. Graph adjacency and weights never participate. */
function routeSlot(input: string, vocab: WorkVocabulary): { vertices: string[]; start: number; end: number } | undefined {
  const tokens = [...input.matchAll(/[\p{L}\p{N}_]+/gu)];
  const atom = (word: string): boolean => vocab.vertexLabels.includes(word) || writtenRoute(word, vocab) !== undefined;
  const found: { vertices: string[]; start: number; end: number }[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const first = tokens[i]!;
    if (!atom(first[0])) continue;
    let end = first.index + first[0].length;
    while (i + 1 < tokens.length && atom(tokens[i + 1]![0]) && /^[\s→,;-]*$/u.test(input.slice(end, tokens[i + 1]!.index))) {
      const next = tokens[++i]!; end = next.index + next[0].length;
    }
    const run = input.slice(first.index, end);
    let vertices = writtenRoute(run, vocab);
    // A route can be written as contiguous segments K-L; L-M; M-N or as an
    // edge list KL, LM, MN. Joining such segments shares the meeting vertex;
    // concatenating them (K,L,L,M) would invent a different route.
    if (/[;,]/u.test(run) || /[→-]/u.test(run) && run.split(/\s*[→-]\s*/u).every(part => writtenRoute(part, vocab)?.length === 2)) {
      // Edge tokens can use a mixture of separators: PQ - QR; RP - PS.
      const edgeTokens = run.split(/\s*(?:[;,]|[→-])\s*/u).map(part => writtenRoute(part, vocab));
      if (edgeTokens.length > 1 && edgeTokens.every(part => part?.length === 2)) {
        vertices = edgeTokens.slice(1).every((part, index) => part![0] === edgeTokens[index]!.at(-1))
          ? [edgeTokens[0]![0]!, ...edgeTokens.map(part => part![1]!)] : undefined;
      } else {
      const segments = run.split(/[;,]/u).map((part) => writtenRoute(part, vocab));
      if (segments.every((part) => part?.length === 2) && segments.slice(1).every((part, index) => part![0] === segments[index]!.at(-1))) {
        vertices = [segments[0]![0]!, ...segments.map((part) => part![1]!)];
      } else if (/[→-]/u.test(run) || !segments.every((part) => part?.length === 1)) vertices = undefined;
      }
    }
    if (vertices) found.push({ vertices, start: first.index, end });
  }
  return found.length === 1 ? found[0] : undefined;
}
function readSlots(input: string, vocab: WorkVocabulary): Slots {
  const source = orthography(input).replace(/^(?:[-→•]|⇒|=>)\s*/u, '').replace(/[.;]+$/u, '').trim();
  const text = fold(source);
  const slots: Slots = { duplicate: false, conclusion: false, allEdges: false, base: false, total: false, subject: topic.test(text), endpoints: [], invalid: false, pending: undefined };
  if (/[?]|\b(?:khong|chua|hoac|chang)\b/u.test(text)) { slots.invalid = true; return slots; }
  let sourceWithoutNotes = withoutNotes(source, vocab);
  for (const match of alignedFold(sourceWithoutNotes).matchAll(/\b(?:dung|it nhat)\s+(?:1|mot)\s+lan\b/gu)) sourceWithoutNotes = sourceWithoutNotes.slice(0, match.index) + ' '.repeat(match[0].length) + sourceWithoutNotes.slice(match.index + match[0].length);
  // Numbered length headings are not route labels (notably Q in Q.đ).
  const numberedLength = /\b(?:quang duong|q\.d)\s+\d+\s*:/gu;
  for (const match of alignedFold(sourceWithoutNotes).matchAll(numberedLength)) sourceWithoutNotes = sourceWithoutNotes.slice(0, match.index) + ' '.repeat(match[0].length) + sourceWithoutNotes.slice(match.index + match[0].length);
  const endpoint = endpoints(sourceWithoutNotes, vocab);
  slots.endpoints = endpoint.pairs;
  const anchor = text.match(/\b(?:quay (?:tro )?(?:ve|lai)|ket thuc (?:tai|o)|xuat phat tu)\s+(?:(?:diem|dinh)\s+)?(?:xuat phat\s+)?([\p{L}\p{N}_]+)/u);
  const anchorLabel = vocab.vertexLabels.find((v) => fold(v) === anchor?.[1]);
  if (anchorLabel) { slots.anchor = anchorLabel; slots.subject = true; }
  slots.euler = /\beuler\b/u.test(text) ? /\bchu trinh\b/u.test(text) ? 'euler_circuit' : 'euler_path' : undefined;
  const shortestSubroute = /\b(?:(?:duong|dg)(?: di)?|lo trinh|hanh trinh)(?: quay ve)? ngan nhat\b/u.test(text)
    && (slots.endpoints.length > 0 || /\bquay ve\b/u.test(text));
  slots.shortestSubroute = vocab.task === 'postman' && shortestSubroute;
  slots.duplicate = vocab.task === 'postman' && !slots.euler && (shortestSubroute || /\b(?:lap|di lai|nhan doi|quay (?:tro )?lai|(?:duong|dg)(?: di)? ngan nhat)\b/u.test(text.replace(/\bquang duong\b/gu, 'quang')));
  slots.conclusion = /\b(?:ngan|nhanh|it|nho|thap) nhat\b/u.test(text) && !slots.duplicate;
  slots.allEdges = /\btong\b.*\b(?:canh|tuyen|cac trong so)\b/u.test(text);
  slots.base = slots.allEdges || /\bban dau\b/u.test(text) || /^\s*(?:(?:ta )?co\s+)?tong (?:quang duong|do dai)\b/u.test(text)
    && !slots.conclusion && !/\b(?:hanh trinh|chu trinh)\b/u.test(text);
  if (/\btong\b.*\bdo thi\b/u.test(text)) slots.base = true;
  slots.total = vocab.task === 'postman' && slots.conclusion && !slots.euler;
  slots.number = text.match(/\b(?:lo trinh|quang duong|q\.d)\s+(\d+)\b/u)?.[1];
  const math = arithmetic(source, vocab);
  let routePart = math ? sourceWithoutNotes.slice(0, math.start) : sourceWithoutNotes;
  if (math) { if (math.sum) slots.sum = math.sum; slots.edges = math.edges; }
  // The symbolic half of a sum is a slot even before any numbers are written.
  if (!math) {
    const lhs = sourceWithoutNotes.split('=')[0]!;
    const boundaries = [0, ...[...lhs.matchAll(/:/gu)].map((m) => m.index + 1)];
    const variable = sourceWithoutNotes.match(/^\s*[A-Z]\s*=\s*/u);
    if (variable) boundaries.push(variable[0].length);
    for (const start of boundaries) {
      const refs = edgeRefs(sourceWithoutNotes.slice(start).replace(/\s*=.*$/u, ''), vocab);
      if (refs) { slots.edges = refs; routePart = sourceWithoutNotes.slice(0, start); break; }
    }
  }
  // Endpoint phrases are not a second route. Preserve offsets while removing them.
  const label = vocab.vertexLabels.map((v) => escapeRegex(fold(v))).join('|');
  if (label) {
    const ep = endpointPattern(label);
    for (const match of alignedFold(routePart).matchAll(ep)) routePart = routePart.slice(0, match.index) + ' '.repeat(match[0].length) + routePart.slice(match.index + match[0].length);
    const point = new RegExp(`\\b(?:diem|dinh)\\s+(?:xuat phat\\s+)?(?:${label})(?=$|[\\s:.,(])`, 'gu');
    for (const match of alignedFold(routePart).matchAll(point)) routePart = routePart.slice(0, match.index) + ' '.repeat(match[0].length) + routePart.slice(match.index + match[0].length);
    if (anchorLabel && anchor?.index !== undefined) {
      const start = anchor.index + anchor[0].length - anchor[1]!.length;
      routePart = routePart.slice(0, start) + ' '.repeat(anchor[1]!.length) + routePart.slice(start + anchor[1]!.length);
    }
  }
  const route = routeSlot(routePart, vocab);
  if (route) {
    slots.vertices = route.vertices;
    // An open shortest itinerary without endpoints denotes the return leg.
    // A closed itinerary still denotes the whole postman tour.
    if (vocab.task==='postman' && !slots.euler && !slots.endpoints.length
      && route.vertices[0]!==route.vertices.at(-1) && /^lo trinh ngan nhat\b/u.test(text)) {
      slots.shortestSubroute=true;slots.duplicate=true;slots.conclusion=false;slots.total=false;
    }
    let before = routePart.slice(0, route.start), after = routePart.slice(route.end);
    before = fold(before).replace(/\b(?:lo trinh|quang duong|q\.d)\s+\d+\b/gu, 'lo trinh').replace(/\b1\s+(?=tuyen|duong|dg|chu trinh)/gu, 'mot ');
    after = fold(after).replace(/\b(?:quang duong|q\.d)\s+\d+\b/gu, 'quang duong');
    slots.routeAttempt = allowed(before, routeWords);
    // A label run following "từ" is an endpoint specification. A subsequent
    // walk needs its own declaration separator, even for malformed endpoints.
    if (/\btu\b/u.test(before) && !/(?:\bla\b|:)\s*$/u.test(before)) slots.invalid = true;
    const reversedSubject = route.start === 0 && /^(?:la|bang)\b/u.test(after)
      && allowed(after.replace(/^(?:la|bang)\b/u, ''), routeWords);
    if (!allowed(before, routeWords) || !allowed(after, connectors) && !reversedSubject) slots.invalid = true;
    if (slots.endpoints.some(([from, to]) => route.vertices[0] !== from || route.vertices.at(-1) !== to)) slots.invalid = true;
    if (slots.anchor && !slots.endpoints.length && !slots.duplicate && (route.vertices[0] !== slots.anchor || route.vertices.at(-1) !== slots.anchor)) slots.invalid = true;
    const returnPoint = text.match(/\bquay (?:tro )?lai\s+(?:diem|dinh)\s+(\S+)/u)?.[1];
    if (returnPoint && ![route.vertices[0], route.vertices.at(-1)].some((v) => v && fold(v) === returnPoint)) slots.invalid = true;
  } else {
    const residue = endpoints(routePart, vocab).rest.replace(/\b1\s+(?=tuyen|duong|dg|chu trinh)/u, 'mot ')
      .replace(/\b(?:lo trinh|quang duong|q\.d)\s+\d+\b/u, 'lo trinh');
    if (!allowed(residue, routeWords) && !allowed(residue, connectors)) slots.invalid = true;
  }
  if (!slots.vertices && !slots.endpoints.length && !/\b(?:lap|di lai|nhan doi|quay (?:tro )?lai)\b/u.test(text)) {
    slots.duplicate = false;
    slots.conclusion = /\b(?:ngan|nhanh|it|nho|thap) nhat\b/u.test(text);
    slots.total = vocab.task === 'postman' && slots.conclusion && !slots.euler;
  }
  if (!slots.vertices && lengthTopic.test(text) && /\b(?:hanh trinh|chu trinh)\b/u.test(text) && !slots.euler) slots.total = vocab.task === 'postman';
  if (slots.base && slots.total) slots.invalid = true;
  if ((slots.vertices || slots.edges) && !slots.sum) slots.pending = 'sum';
  else if (!slots.sum && slots.subject) slots.pending = 'route';
  if (/(?:[:=+→-]|\b(?:la|va|co|do|tong|tu|den|ve|toi))\s*$/u.test(text) || math && !math.sum) slots.pending = 'syntax';
  return slots;
}
function canonicalEdge(ref: string): string {
  try { const pair: unknown = JSON.parse(ref); return Array.isArray(pair) ? [...pair].sort().join('\u0000') : ref; } catch { return ref; }
}
function matchesEdges(edges: string[], vertices: string[]): boolean {
  return edges.length === vertices.length - 1 && edges.every((ref, index) => canonicalEdge(ref) === canonicalEdge(JSON.stringify(vertices.slice(index, index + 2))));
}
/** A line may break inside a multiword grammar token as well as at punctuation. */
export function compoundJoin(before: string, after: string): boolean {
  const phrases = ['thuat toan', 'do dai', 'chieu dai', 'trong so', 'duong di', 'chu trinh', 'lo trinh', 'quang duong', 'bat dau', 'ket thuc', 'xuat phat', 'ngan nhat', 'gan nhat', 'khong nho', 'ko nho', 'k nho', 'khong ke', 'ko ke', 'k ke', 'dinh li', 'dinh ly', 'co bac'];
  return phrases.some((phrase) => {
    const [first, second] = phrase.split(' ');
    return new RegExp(`\\b${first}$`, 'u').test(before) && new RegExp(`^${second}\\b`, 'u').test(after);
  });
}
/** Shared subject/endpoint/route/arithmetic slots for N1, N2, N5 and N6. */
export function parseNarrative(lines: WorkLine[], vocab: WorkVocabulary, routes: NumberedRoutes, threshold: number, understanding?: UnderstandingContext, precedingWalk?: string[]): NarrativeResult | undefined {
  const eligible = (line: WorkLine | undefined): line is WorkLine => !!line && !line.skipped && !line.struck && !strikeUncertain(line)
    && !['question', 'figure', 'table'].includes(line.region ?? '') && readingConfidence(line) >= threshold;
  if (!eligible(lines[0])) return undefined;
  const sources = [lines[0]];
  let input = orthography(lines[0].text);
  // Algorithm notation and explicit answer markers keep their established parsers.
  if (/\b(?:n|l|d)\([^)]*\).*\bw\(/u.test(fold(input))
    || /\b(?:dap so|dap an|ket luan|ket qua)\b|^kl\s*:/u.test(fold(input)) && !/\b(?:ngan|nho|thap) nhat\b/u.test(fold(input))) return undefined;
  const take = (): boolean => {
    const next = lines[sources.length];
    if (!eligible(next) || next.page > sources.at(-1)!.page + 1) return false;
    sources.push(next); input += ' ' + orthography(next.text); return true;
  };
  const blocked = (): NarrativeResult => ({ count: sources.length, entries: [], unchecked: true });
  const result = (bodies: ClaimBody[]): NarrativeResult => ({ count: sources.length, entries: bodies.map((body) => {
    if(body.type!=='degree') return {body,sources:[...sources]};
    const label=vocab.vertexLabels.map(escapeRegex).join('|');
    const items=[...input.matchAll(new RegExp(`(?:(?:Các )?đỉnh\\s+)?((?:${label})(?:\\s*(?:,|và)\\s*(?:${label}))*)\\s+(?:đều\\s+)?(?:có\\s+)?(?:\\(?bậc\\s+(\\d+)|(\\d+)\\s+bậc)`,'gu'))];
    const item=items.find(item=>item[1]!.split(/\s*(?:,|và)\s*/u).includes(body.v) && Number(item[2]??item[3])===body.value);
    if(!item) return {body,sources:[...sources]};
    const position=item.index+item[0].lastIndexOf(item[2]??item[3]!);let cursor=0;
    return {body,sources:sources.filter(source=>{const start=cursor;cursor+=orthography(source.text).length+1;return start<=position && cursor>position;})};
  }) });
  if (/[-—–]{2,}/u.test(lines[0].text) && !/->/u.test(lines[0].text)) return blocked();
  if (/^[a-d][).]\s*(?:(?:chu trinh|duong di)\s+)?(?:hamilton|euler)\s*:?$/u.test(fold(input))) return {count:1,entries:[],prose:true};
  if (vocab.task==='tsp' && /^(?:cac|nhung) chu trinh (?:co the(?: di)?|ung vien)\s*:$/u.test(fold(input))) return {count:1,entries:[],prose:true};
  if (/^ghep (?:cac|bon) dinh bac le thanh (?:cac|hai) cap(?: va tinh do dai duong di ngan nhat noi moi cap)?\s*:\s*$/u.test(fold(input))
    && !hasWrittenLabel(input,vocab)) return {count:1,entries:[],prose:true};

  // H1–H6 share the narrative logical-line boundary before claims are emitted.
  if (understanding) {
    const distanceHeading = /:\s*$/u.test(input) && !/\d|[=?]/u.test(input) && !hasWrittenLabel(input, vocab) && /^d\s*(?:\(|[\p{L}\d_]+\s*[,=])/u.test(fold(lines[1]?.text ?? ''));
    const specialized = distanceHeading || degreeSubject(fold(input),vocab) || /\bbac\b|\bco(?:\s+\d+)?\s*$|\bd\s*\(|\bd\s+[\p{L}\d_,]+\s*=|\b(?:ghep|chon|ore|dirac|lien thong|gan nhat|di duoc|thoi gian|doi don vi|hamilton|euler)\b/u.test(fold(input)) || compoundJoin(fold(input),fold(lines[1]?.text??''));
    if (specialized) {
      while (sources.length < 6) {
        const next = lines[sources.length];
        if (!eligible(next)) break;
        const before = fold(input), after = fold(next.text);
        const openNote = (input.match(/\(/gu)?.length ?? 0) > (input.match(/\)/gu)?.length ?? 0);
        const note = /^\s*\(\s*(?!\d+\))/u.test(next.text) && !/[.]\s*$/u.test(input);
        const degreeBreak = /\b(?:co|bac)\s*$/u.test(before) && /^(?:bac\b|\d+(?:\s+bac\b|[,.;]|$))/u.test(after);
        const degreeList = /\bbac\b/u.test(before) && /(?:,|\bva)\s*$/u.test(before) && !/\b(?:tu|theo)\b/u.test(after);
        const degreeContinuation = degreeSubject(before,vocab) && (/^(?:co|deu|bac|va)\b/u.test(after) || /,$/u.test(before) && degreeSubject(after,vocab))
          || /\bco\s+\d+$/u.test(before) && /^bac\b/u.test(after)
          || /\bbac\b/u.test(before) && degreeSubject(before.split(/\bbac\s+\d+|\d+\s+bac/u).at(-1)!.replace(/^\s*,\s*/u,''),vocab) && /^(?:co|deu|va)\b/u.test(after);
        const distanceList = /\bd\s*\(/u.test(before) && /[,;]\s*$/u.test(before) && /^d\s*\(/u.test(after);
        const mathHeading = /^(?:vay )?(?:tong )?thoi gian\b/u.test(before) && (/[:=]\s*$/u.test(before) && /^\d/u.test(after) || !/[=.]\s*$/u.test(before) && /^=/u.test(after));
        const title = sources.length === 1 && distanceHeading;
        const phrase = compoundJoin(before, after);
        const theoremBreak = /^(?:tong bac|(?:vi vay |do do )?theo (?:dinh (?:li|ly) )?(?:ore|dirac))\b/u.test(before)
          && !/[.]\s*$/u.test(before) && /^(?:deu|khong|ko|k|nho|hon|hai|2|dinh|ke|nhau|bat|ki|mot|1|chu|trinh)\b/u.test(after);
        const theoremName = /\btheo(?: dinh (?:li|ly))?$/u.test(before) && /^(?:ore|dirac)\b/u.test(after);
        const rationale = /\bkhong (?:co|ton tai)\b.*\bhamilton\b/u.test(before) && /[,1-9]\s*$/u.test(before)
          && /^(?:\(|do do\b|nen\b)/u.test(after);
        const existenceBreak = /\b(?:hamilton|euler)(?:\s+la|,?\s*chang han)?\s*:?$/u.test(before) && /\bco\b/u.test(before)
          && (writtenRoute(next.text,vocab)!==undefined || /^(?:la|chang han|vi du)\b/u.test(after));
        // Euler examples with a numeric tail retain the route/sum grammar below.
        const existenceRoute = existenceBreak && /\bhamilton\b/u.test(before);
        if (!(openNote || note || degreeBreak || degreeList || degreeContinuation || distanceList || mathHeading || title || phrase || theoremBreak || theoremName || rationale || existenceRoute)) break;
        if (!take()) break;
      }
    }
    if (/^(?:⇒\s*|vay\s*)?(?:[a-d][).]\s*)?(?:cac chu trinh|chu trinh|(?:mot|hai|ba|bon|\d+) (?:duong di|chu trinh))\s+ngan nhat\b/u.test(fold(input)) && vocab.task==='tsp') {
      // Only a declared list of tours is handled here; a single named tour keeps the route/sum slots.
      const tours=tourConclusion(input,vocab);
      if (tours) return result(tours);
      if (/(?:cac chu trinh|(?:hai|ba|bon|\d+) (?:duong di|chu trinh))|:/u.test(fold(input))) return blocked();
    }
    const bodies = understandingClaims(input, vocab, understanding);
    const clauses = assertionClauses(input);
    if (bodies==null && clauses.length > 1) {
      const trial = copyUnderstanding(understanding), trialRoutes = new Map(routes);
      const groups = clauses.map(text => parseNarrative([{ ...sources[0]!, text }], vocab, trialRoutes, threshold, trial));
      if (groups.every(group => group && !group.unchecked)) {
        Object.assign(understanding, trial);
        return result(groups.flatMap(group => group!.entries.map(entry => entry.body)));
      }
      if (groups.some(group => group?.unchecked)) return blocked();
    }
    if (bodies === null) return blocked();
    if(bodies?.length && bodies.every(body=>body.type==='arithmetic' || body.type==='unit_conversion')) {
      const evidence=sources.filter(source=>/\d/u.test(source.text));
      return {count:sources.length,entries:bodies.map(body=>({body,sources:evidence.length?evidence:[...sources]}))};
    }
    if (bodies?.length && bodies.every(body=>body.type==='degree')) {
      const label=vocab.vertexLabels.map(escapeRegex).join('|');
      const items=[...input.matchAll(new RegExp(`(?:(?:Các )?đỉnh\\s+)?((?:${label})(?:\\s*(?:,|và)\\s*(?:${label}))*)\\s+(?:đều\\s+)?(?:có\\s+)?(?:bậc\\s+(\\d+)|(\\d+)\\s+bậc)`,'gu'))];
      if (items.length) return {count:sources.length,entries:bodies.map(body=>{
        const item=items.find(item=>item[1]!.split(/\s*(?:,|và)\s*/u).includes(body.v) && Number(item[2]??item[3])===body.value);
        if (!item) return {body,sources:[...sources]};
        let cursor=0;
        return {body,sources:sources.filter(source=>{const start=cursor;cursor+=orthography(source.text).length+1;return start<item.index+item[0].length && cursor-1>item.index;})};
      })};
    }
    if (bodies?.length && bodies.every(body => body.type === 'shortest_length')) {
      const items = [...input.matchAll(/\bd\s*(?:\([^()]*\)|[\p{L}\p{N}_]+\s*,\s*[\p{L}\p{N}_]+|[\p{L}\p{N}_]+)\s*=\s*\d+(?:[.,]\d+)?/gu)];
      if (items.length === bodies.length) return { count: sources.length, entries: bodies.map((body, index) => {
        const item = items[index]!;
        let cursor = 0;
        const evidence = sources.filter(source => {
          const start = cursor; cursor += orthography(source.text).length + 1;
          return start < item.index + item[0].length && cursor - 1 > item.index;
        });
        return { body, sources: evidence };
      }) };
    }
    if (bodies !== undefined) return bodies.length ? result(bodies) : { count: sources.length, entries: [], prose: true };
  }

  if (/^de\b/u.test(fold(input)) && !/[.]\s*$/u.test(input) && eligible(lines[sources.length]) && planningProse(input + ' ' + lines[sources.length]!.text)) take();
  if (planningProse(input)) {
    while (sources.length < 6) {
      const next = lines[sources.length];
      if (!eligible(next)) break;
      const before = fold(input), after = fold(next.text);
      if (/[.]\s*$/u.test(input)) break;
      const continuation = /\b(?:tim|tu|den|ve|va|theo|thuat)\s*$/u.test(before)
        || /\b(?:den|toi)\s*$/u.test(before) && /^dinh\b/u.test(after)
        || /^(?:ta can|tu|den|ve|theo|ngan nhat)\b/u.test(after) || compoundJoin(before, after);
      if (!continuation || !planningProse(input + ' ' + next.text) || !take()) break;
    }
    return { count: sources.length, entries: [], prose: true };
  }

  const evenText = alignedFold(withoutNotes(input, vocab));
  const even = evenText.match(/\b(?:moi|tat ca(?: cac)?|cac) dinh\s+(?:deu\s+)?(?:co\s+)?bac chan\b/u);
  if (even?.index !== undefined) {
    const residue = input.slice(0, even.index) + input.slice(even.index + even[0].length);
    if (qualitativeProse(residue, vocab)) return result([{ type: 'odd_vertices', vertices: [] }]);
    return blocked();
  }

  // N3 uses the same lexical list on either side of the parity subject.
  if (/\bbac le\b/u.test(fold(input)) || /\bco\s+\d+$/u.test(fold(input)) && /^bac le\b/u.test(fold(lines[1]?.text ?? ''))) {
    while ((/\b(?:va|la)\s*$/u.test(fold(input)) || /^va\b|^bac le\b/u.test(fold(lines[sources.length]?.text ?? ''))) && sources.length < 4 && take()) { /* list continuation */ }
    if (/\b(?:bat dau|tu)\s*$/u.test(fold(input)) && /^(?:tu|ket thuc)\b/u.test(fold(lines[sources.length]?.text ?? ''))) take();
    // Finish only the Euler endpoint/quantifier clause, never the next route.
    while (sources.length < 6 && eligible(lines[sources.length])) {
      const next = lines[sources.length]!, after = fold(next.text), before = fold(input);
      if (/[.]\s*$/u.test(input) || !(/\b(?:duong|chu|tu|den|dinh|canh|mot|nen|euler)\s*$/u.test(before)
        || compoundJoin(before, after)) || !/^(?:di|trinh|tu|den|dinh|dung|mot|lan|co|ta|the)\b/u.test(after)) break;
      if (!take()) break;
    }
    const odd = oddSlots(input, vocab);
    if (odd) return result(odd);
    // An unfinished Euler conclusion can continue after the complete odd list.
    if ((/\b(?:bat dau|tu|va)\s*$/u.test(fold(input)) || /^(?:tu|ket thuc)\b/u.test(fold(lines[sources.length]?.text ?? ''))) && take()) {
      const joined = oddSlots(input, vocab); if (joined) return result(joined);
    }
    // A failed compound parity assertion must stay atomic; the legacy clause
    // splitter may otherwise keep only its Euler conclusion.
    if (/\bbac le\b.*\b(?:nen|do do)\b/u.test(fold(input))) return blocked();
    return undefined;
  }
  if (!['postman', 'tsp', 'shortest_path'].includes(vocab.task)) return undefined;
  let slots = readSlots(input, vocab);
  if (/\bbac\b/u.test(fold(input))) return undefined;
  if (slots.invalid && !slots.routeAttempt && !slots.edges && slots.pending !== 'syntax' && !input.includes(';') && !compoundJoin(fold(input), fold(lines[1]?.text ?? ''))) return undefined;
  const firstCandidate = readSlots(input.split(';')[0]!, vocab);
  if (!slots.subject && !slots.vertices && !slots.edges && !(firstCandidate.vertices && !firstCandidate.invalid)
    && !/^vi du\s*:\s*$/u.test(fold(input)) && !compoundJoin(fold(input), fold(lines[1]?.text ?? ''))) return undefined;
  // A complete existential sentence does not introduce the next arithmetic
  // proposition. In particular, its endpoints never become a route context.
  if (slots.euler && slots.endpoints.length && !slots.vertices && !slots.sum && !slots.invalid && slots.pending !== 'syntax'
    && /\bco\b.*\beuler\b/u.test(fold(input))) {
    const found = bodiesOf(slots, input, vocab, routes);
    return found ? result(found) : blocked();
  }
  // Only grammatical continuations can extend a logical line. An unrelated prose
  // line is a barrier even when a subject still awaits its arithmetic value.
  while (sources.length < 6) {
    const next = lines[sources.length];
    if (!eligible(next)) break;
    const nextText = orthography(next.text), nextFold = fold(nextText);
    // An explicit answer is a new proposition, never a route's length slot.
    if (/\b(?:dap so|dap an|ket luan|ket qua)\b|^kl\s*:/u.test(nextFold)) break;
    // A total heading after a duplicated path starts the tour total (base +
    // duplicate), unless it explicitly names the duplicated path's own length.
    if (slots.duplicate && !slots.sum && /^(?:vay\s+)?tong\b/u.test(nextFold) && !/\b(?:lap|duong lap|di lai)\b/u.test(nextFold)) break;
    const nextSlots = readSlots(nextText, vocab);
    const numbered = nextFold.match(/\b(?:quang duong|q\.d)\s+(\d+)\b/u)?.[1];
    if (numbered && numbered !== slots.number) break;
    // A long sum may wrap: "2 + 3 + … +" / "6 + 3" / "= 29" are its fragments.
    const numericFragment = /^[=+]?\s*\d[\d\s.,+]*(?:=\s*\d[\d.,]*)?\s*\+?\s*$/u.test(nextText) && /[+=]/u.test(nextText);
    const arithmeticLine = numericFragment || arithmetic(nextText, vocab) !== undefined && !nextSlots.vertices && !nextSlots.invalid;
    const routeLine = nextSlots.vertices !== undefined && !nextSlots.invalid;
    const bridge = allowed(nextText, connectors) && (lengthTopic.test(nextFold) || /^(?:la|nay|=|va|co)\b|^=/u.test(nextFold));
    const arrow = /^(?:→|\+|=)/u.test(nextText) && (slots.vertices !== undefined || slots.edges !== undefined || /[=+→-]\s*$/u.test(input) || slots.pending === 'syntax');
    const labelContinuation = /[→-]\s*$/u.test(input) && vocab.vertexLabels.some((v) => nextText.startsWith(v))
      || /[;,]\s*$/u.test(input) && vocab.vertexLabels.some((v) => nextText.startsWith(v)) && /[→-]/u.test(nextText);
    const compoundContinuation = compoundJoin(fold(input), nextFold);
    const compactContinuation = slots.vertices !== undefined && !slots.sum && /[A-Z]{2,}$/u.test(input)
      && /^[A-Z]{2,}\s*:/u.test(nextText) && /\b(?:chu trinh|hanh trinh)\b/u.test(fold(input));
    const leadingRoute = /^(?:la|bang)\s+/u.test(nextFold) && nextSlots.vertices!==undefined && !nextSlots.invalid;
    const syntax = slots.pending === 'syntax' && (routeLine || leadingRoute || arithmeticLine || bridge || arrow || labelContinuation
      || /^ket thuc\b/u.test(nextFold)
      || /\b(?:tu|den|ve|toi)\s*$/u.test(fold(input)) && /^(?:dinh\s+)?[\p{L}\p{N}_]+(?:[.]?$|\s+la\b)/u.test(nextFold));
    const exampleTitle = /^vi du\s*:\s*$/u.test(fold(input)) && routeLine;
    const subjectContinuation = slots.pending === 'route' && (routeLine || arithmeticLine || /^tu\b/u.test(nextFold) || /\bket thuc\b/u.test(nextFold)
      || input.includes(';') || nextText.includes(';') || slots.anchor !== undefined && nextSlots.subject && !nextSlots.invalid && !nextSlots.sum);
    const lengthContinuation = slots.pending !== undefined && (slots.vertices !== undefined || slots.edges !== undefined) && (arithmeticLine || bridge || arrow);
    // An explicit endpoint introduction can bind the immediately following route
    // declaration; its endpoints are checked against the written route below.
    const endpointContinuation = !slots.vertices && !slots.sum && slots.endpoints.length > 0 && routeLine;
    if (!(syntax || subjectContinuation || exampleTitle || lengthContinuation || endpointContinuation || compoundContinuation || compactContinuation || labelContinuation)) break;
    if (!take()) break;
    slots = readSlots(input, vocab);
    if (slots.sum && !/[=+→-]\s*$/u.test(input)) break;
  }

  // Semicolons separate independent candidate propositions, except linked edge
  // segments (K-L; L-M), whose single route was resolved lexically above.
  const parts = input.includes(';') && !slots.vertices ? input.split(';').filter((part) => part.trim()) : [input];
  const entries: Entry[] = [];
  let partOffset = 0;
  const numbered: { number: string; vertices: string[] }[] = [];
  for (const part of parts) {
    const partSlots = parts.length === 1 ? slots : readSlots(part, vocab);
    if (parts.length > 1 && !partSlots.sum) return blocked();
    if (parts.length > 1 && partSlots.vertices && slots.endpoints.length && slots.endpoints.some(([from, to]) => partSlots.vertices![0] !== from || partSlots.vertices!.at(-1) !== to)) return blocked();
    const offset = input.indexOf(part, partOffset); partOffset = offset + part.length;
    let cursor = 0;
    const partSources = sources.filter((source) => {
      const start = cursor; cursor += orthography(source.text).length + 1;
      return start < partOffset && cursor - 1 > offset;
    });
    const boundLength = precedingWalk && !partSlots.invalid && !partSlots.vertices && partSlots.sum && !partSlots.allEdges && !partSlots.conclusion
      && /^(?:voi )?(?:tong )?(?:chieu dai|do dai|thoi gian)(?: (?:cua )?hanh trinh)?\s*(?:la|bang|:)/u.test(fold(part));
    const found = boundLength ? [{type:'length' as const,vertices:precedingWalk!,value:partSlots.sum!.value,...(partSlots.sum!.terms?{terms:partSlots.sum!.terms}:{})}]
      : bodiesOf(partSlots, part, vocab, routes);
    if (found === undefined) {
      if (sources.length > 1 || partSlots.routeAttempt || partSlots.edges || parts.length > 1) return blocked();
      return undefined;
    }
    // Route claims carry route text; arithmetic claims retain the earliest copied
    // numeric term, never a preceding title-only line.
    const numericStart = partSources.findIndex((line) => /(?:^|[:=+\s])\d/u.test(line.text.replace(/\b(?:Lộ trình|Quãng đường|Q\.đ)\s+\d+/giu, '')));
    const routeEnd = partSlots.vertices ? partSources.findIndex((line, index) => index > 0 && (arithmetic(line.text, vocab) !== undefined || lengthTopic.test(fold(line.text))) && !readSlots(line.text, vocab).vertices) : -1;
    const totalStart = routeEnd >= 0 && numericStart >= routeEnd ? routeEnd : numericStart;
    // Named terms are copied data too. Their source must precede the numbers
    // when the two halves of the equality are written on separate lines.
    const edgeStart = partSlots.edges ? partSources.findIndex((line) => readSlots(line.text, vocab).edges !== undefined) : -1;
    const sumStart = edgeStart >= 0 ? Math.min(edgeStart, totalStart < 0 ? edgeStart : totalStart) : totalStart;
    const totalSources = sumStart >= 0 ? partSources.slice(sumStart) : partSources;
    const routeSources = routeEnd >= 0 ? partSources.slice(0, routeEnd) : partSources;
    for (const body of found) entries.push({ body, sources: body.type === 'walk' || body.type === 'postman_duplicate' || body.type === 'odd_vertices' ? routeSources : totalSources });
    if (partSlots.number && partSlots.vertices) numbered.push({ number: partSlots.number, vertices: partSlots.vertices });
  }
  return { count: sources.length, entries, ...(numbered.length ? { routes: numbered } : {}) };
}
function bodiesOf(slots: Slots, input: string, vocab: WorkVocabulary, routes: NumberedRoutes): ClaimBody[] | undefined {
  if (slots.invalid) return undefined;
  const { sum, edges } = slots;
  let vertices = slots.vertices;
  if (!vertices && slots.number && slots.conclusion) vertices = routes.get(slots.number) ?? undefined;
  if (!vertices && slots.endpoints.length && slots.euler === 'euler_path' && !sum) {
    const [from, to] = slots.endpoints[0]!;
    return from !== to && slots.endpoints.every((pair) => pair[0] === from && pair[1] === to)
      ? [{ type: 'euler_exists', kind: 'path', value: true }, { type: 'odd_vertices', vertices: [from!, to!] }] : undefined;
  }
  if (edges && !vertices && sum?.terms && vocab.task === 'postman') {
    if (edges.length !== sum.terms.length) return undefined;
    const keys = edges.map(canonicalEdge);
    if (edges.some((ref) => ref.startsWith('[')) && edges.some((ref) => !ref.startsWith('['))) return undefined;
    return [{ type: new Set(keys).size < keys.length ? 'postman_route_length' : 'postman_base_length', edges, terms: sum.terms, value: sum.value }];
  }
  if (!vertices) {
    if (sum && !sum.terms && slots.endpoints.length === 1 && !slots.euler) {
      const [from, to] = slots.endpoints[0]!;
      return [{ type: 'shortest_length', from: from!, to: to!, value: sum.value }];
    }
    const explicitTotal = vocab.task === 'postman' && !slots.base && /\b(?:vay|chu trinh can tim|quang duong (?:.*?\s)?phai di)\b/u.test(fold(input))
      && !/\b(?:lap|quay (?:tro )?ve)\b/u.test(fold(input));
    const genericTotal = vocab.task==='postman' && sum?.terms?.length===2 && /^(?:vay\s+)?tong(?: (?:do dai|chieu dai))?\s*:/u.test(fold(input));
    if (vocab.task === 'postman' && sum?.terms && slots.subject && (slots.base || slots.total || explicitTotal || genericTotal)) {
      // A conclusion summing every traversed edge (more than base + duplicate)
      // states the requested shortest length itself.
      if (slots.total && !explicitTotal && sum.terms.length > 2 && /\bngan nhat\b/u.test(fold(input)) && !slots.endpoints.length) return [{ type: 'final_answer', value: sum.value }];
      if (slots.total && sum.terms.length !== 2 || slots.base && !slots.allEdges && !/\bban dau\b/u.test(fold(input)) && new Set(sum.terms).size < sum.terms.length) return undefined;
      if (explicitTotal && sum.terms.length !== 2) return undefined;
      return [{ type: slots.total || explicitTotal || genericTotal ? 'postman_total_length' : 'postman_base_length', terms: sum.terms, value: sum.value }];
    }
    if (slots.subject && slots.conclusion && sum && !sum.terms && !slots.number && !(vocab.task === 'postman' && /\bchu trinh\b/u.test(fold(input)))) return [{ type: 'final_answer', value: sum.value }];
    return undefined;
  }
  if (edges && !matchesEdges(edges, vertices)) return undefined;
  const bodies: ClaimBody[] = [];
  const examplePath = vocab.task==='postman' && /\bvi du di nhu vay\b/u.test(fold(input));
  const kind = slots.euler ?? (vocab.task === 'tsp' ? 'tsp_tour' : vocab.task === 'postman' && !examplePath ? 'postman_tour' : 'path');
  // An open route in a postman solution is a tour only when the sentence says
  // so. Without that word it is usually a sub-route (return or duplicated path)
  // whose introduction sits on an earlier line; checking it as the tour would
  // reject a correct solution, so it stays unchecked.
  if (kind === 'postman_tour' && !slots.shortestSubroute && !slots.duplicate && vertices[0] !== vertices.at(-1)
    && !/\b(?:hanh trinh|chu trinh|duong di cua nguoi|nguoi (?:dua thu|di))\b/u.test(fold(input))) return undefined;
  if (slots.shortestSubroute) {
    // Without a written length the shortest sub-route is the repeated path
    // itself (the path traversed a second time to close the tour).
    if (!sum) return vertices.length >= 2 && vertices[0] !== vertices.at(-1) ? [{ type: 'postman_duplicate', vertices }] : undefined;
    bodies.push({ type: 'shortest_length', from: vertices[0]!, to: vertices.at(-1)!, value: sum.value });
  } else if (slots.duplicate) bodies.push({ type: 'postman_duplicate', vertices });
  else if (vocab.task !== 'shortest_path' || slots.conclusion || !sum) bodies.push({ type: 'walk', kind, vertices });
  if (sum) {
    if (vocab.task === 'postman' && slots.euler && sum.terms) bodies.push({ type: 'postman_base_length', terms: sum.terms, value: sum.value, ...(edges ? { edges } : {}) });
    else if (vocab.task === 'postman' && !slots.duplicate && !slots.shortestSubroute && !slots.euler && sum.terms?.length === 2) bodies.push({ type: 'postman_total_length', terms: sum.terms, value: sum.value });
    else bodies.push({ type: 'length', vertices, value: sum.value, ...(sum.terms ? { terms: sum.terms } : {}) });
    if (slots.conclusion && !slots.duplicate) bodies.push({ type: 'final_answer', value: sum.value });
  } else if (!bodies.length || /\d|[?=+]/u.test(fold(input).replace(/\blo trinh\s+\d+/iu, '').replace(/\b(?:dung|it nhat)\s+(?:1|mot)\s+lan\b/gu, '').replace(/\b1\s+(?=tuyen|duong|chu trinh)/gu, 'mot '))) return undefined;
  return bodies;
}
/** N3: counts/lists in either order; annotations remain claims, never discarded. */
function oddSlots(input: string, vocab: WorkVocabulary): ClaimBody[] | undefined {
  const text = fold(input).replace(/^[→•-]\s*/u, '');
  if (/[?]|\b(?:khong|chua|hoac)\b/u.test(text)) return undefined;
  const countPattern = '(\\d+|hai|ba|bon|mot)';
  const forward = text.match(new RegExp(`^(.*?)${countPattern}\\s+(?:dinh(?: co)?\\s+)?bac le\\s*(?:la\\s*)?(.+)$`, 'u'));
  const reverse = text.match(new RegExp(`^(.+?)\\s+la\\s+${countPattern}\\s+dinh(?: co)? bac le(.*)$`, 'u'));
  if (!forward && !reverse) return undefined;
  const words: Record<string, number> = { mot: 1, hai: 2, ba: 3, bon: 4 };
  const count = forward?.[2] ?? reverse![2]!;
  const value = words[count] ?? Number(count);
  let list = forward?.[3] ?? reverse![1]!;
  const before = forward?.[1] ?? '';
  if (/\d|=|[?]/u.test(before.replace(/\bhinh\s+[\d.]+\b/u, ''))) return undefined;
  const cut = list.search(/\s*,?\s*(?:nen|do do)\b/u);
  const tail = cut >= 0 ? list.slice(cut).replace(/^[\s,]*(?:nen|do do)\s*/u, '') : reverse?.[3] ?? '';
  list = cut >= 0 ? list.slice(0, cut) : list;
  const annotations: ClaimBody[] = [];
  const originalList = list;
  const note = list.match(/\(\s*bac\s+(.+?)\s*\)/u);
  list = list.replace(/\([^()]*\)/gu, '').trim();
  let vertices: string[];
  try { vertices = labelList(list.replace(/\bva\b/gu, ','), vocab.vertexLabels); } catch { return undefined; }
  if (vertices.length !== value) return undefined;
  if (note) {
    const values = note[1]!.split(/\s*(?:,|va)\s*/u);
    if (values.length !== vertices.length || values.some((n) => !/^\d+$/u.test(n))) return undefined;
    annotations.push(...vertices.map((v, i) => ({ type: 'degree' as const, v, value: Number(values[i]) })));
  } else if (/\(/u.test(originalList)) return undefined;
  const bodies: ClaimBody[] = [{ type: 'odd_count', value }, { type: 'odd_vertices', vertices }, ...annotations];
  const tailLabels = tail.split(/[^\p{L}\p{N}_]+/u).some((word) => vocab.vertexLabels.some((label) => fold(label) === word));
  if (tail && (!qualitativeProse(tail, vocab) || tailLabels)) {
    // Preserve endpoint assertions following the parity list.
    const slots = readSlots(tail, vocab);
    const extra = bodiesOf(slots, tail, vocab, new Map());
    if (!extra && !hasWrittenLabel(tail, vocab) && !/\d|[?=+]|\b(?:khong|chua|hoac)\b/u.test(tail) && /\beuler\b/u.test(tail)) {
      const existence = proseClause(tail.replace(/\bco the\s+(?:(?:tim|xac dinh)\s+(?:duoc\s+)?)?/u, 'co ').replace(/\b(?:tim|xac dinh)\s+(?:duoc\s+)?/u, ''), vocab, {});
      if (!existence?.length) return undefined;
      bodies.push(...existence);
    } else if (!extra) return undefined;
    if (extra) bodies.push(...extra);
  }
  return bodies;
}
