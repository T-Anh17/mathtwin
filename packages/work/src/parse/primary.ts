import type { ClaimBody } from '@mathtwin/core';
import type { ParsedWork, WorkIssueCode, WorkLine, WorkVocabulary } from '../types.js';
import { workMessages } from '../messages.vi.js';
import { labelList, LabelError } from './labels.js';
import { gradingContent, inlinePostmanSum, isHeading, postmanSumHeading, proseClause, splitClauses, unparsedContent, walkKind } from './prose.js';
import type { ProseContext } from './prose.js';
import { fold, language, sameQuestion, symbols } from './text.js';
import { parseTable, tableLike } from './table.js';
import { clauseEvidence, readingConfidence, stepConfidence } from './confidence.js';
import { strikeUncertain } from '../strikes.js';
import { transparentSkip } from './continuation.js';
import { parseNarrative } from './narrative.js';
import type { NumberedRoutes } from './narrative.js';
import { copyUnderstanding, initialUnderstanding, recordUnderstanding, understandingClaims, tspTable, tourConclusion, inlineConversion } from './understanding.js';

interface ItemPrefix { text: string; statementId?: string; ambiguous: boolean }
/** Join a wrapped proposition only at a syntactic continuation point. */
function joinsLogicalLine(previous: WorkLine, next: WorkLine, task: WorkVocabulary['task']): boolean {
  const before = symbols(previous.text).trim();
  const after = symbols(next.text).trim();
  if (!before || !after) return false;
  // A completed scalar equality is not a heading for another independent sum.
  if (/^=/u.test(after) && /=\s*-?\d+(?:[.,]\d+)?\s*$/u.test(before)) return false;
  const heading = language(before, []);
  if (isHeading(heading, task) || task === 'postman' && /^tong (?:trong so|do dai)\b[^=\d]*$/u.test(heading)) return false;
  if (/(?:→|-)\s*$/u.test(before)) return !/[=()]/u.test(after) && /^(?:[\p{L}\p{N}_\s→,\-]+)[.]?$/u.test(after);
  if (/(?:=|\+|×)\s*$/u.test(before)) return /^[\d∞(+\-]/u.test(after);
  if (/[:,]\s*$/u.test(before)) return !/^(?:chu\s+trinh|duong\s+di|hanh\s+trinh)\b/iu.test(language(before, []));
  const folded = language(before, []).trim();
  if (/\b(?:va|và|la|là|nen|nên|tu|từ|den|toi|voi|với|cua|của|do|do đó|vì)\s*$/iu.test(folded)) return true;
  if (/\bco\s*$/u.test(folded) && /^(?:bac\b|\d+\s+bac\b)/u.test(language(after, []))) return true;
  if (/\bdi qua moi (?:dinh|canh) dung (?:mot|1)\s*$/u.test(folded) && /^lan[.)\s]*$/u.test(language(after, []))) return true;
  return /^(?:→|=|\+|-)(?=\s|[\p{L}\p{N}(])/u.test(after) && /(?:=|\+|×|→|-)\s*[^.]+$/u.test(before);
}
/**
 * Item markers are not graph vertices.  Strip one only when the surrounding
 * exercise format or the following vocabulary proves it is a marker.  A lone
 * `a)` can also be a genuine vertex label, so keep that case for confirmation.
 */
function itemPrefix(input: string, vocab: WorkVocabulary): ItemPrefix | undefined {
  const match = input.match(/^\s*([a-dA-D])[).]\s*(.*)$/u);
  if (!match) return undefined;
  const label = match[1]!;
  const rest = match[2]!;
  const normalized = language(rest, vocab.vertexLabels);
  const statementId = vocab.statementIds.find((id) => fold(id) === fold(label));
  const cue = /^(?:dung|sai|d|s)(?:$|[\s.,;:])|^(?:chon|tu)\b/u.test(normalized);
  // A numbered part followed by a complete graph assertion cannot be a
  // vertex label. A bare "a) có bậc 3" remains ambiguous.
  const graphAssertion = /^do thi\s+(?:khong\s+)?co\s+(?:mot\s+)?(?:chu trinh|duong di)\s+(?:euler|hamilton)\b/u.test(normalized);
  const itemFormat = vocab.questionFormat === 'dung_sai' || vocab.questionFormat === 'trac_nghiem' || statementId !== undefined;
  if (cue || graphAssertion || itemFormat && rest.trim()) return { text: rest, ...(statementId ? { statementId } : {}), ambiguous: false };
  if (itemFormat) return undefined;
  const vertexCollision = vocab.vertexLabels.some((vertex) => fold(vertex) === fold(label));
  return { text: input, ambiguous: vertexCollision };
}

function itemJudgment(text: string, statementId: string | undefined): { body?: ClaimBody; remainder: string } {
  if (!statementId) return { remainder: text };
  const match = text.match(/^\s*(đúng|dung|sai|đ|d|s)(?:[.,:;]\s*|\s+|$)(.*)$/iu);
  if (!match) return { remainder: text };
  const value = fold(match[1]!);
  return { body: { type: 'statement', id: statementId, value: value === 'dung' || value === 'd' }, remainder: match[2]!.trim() };
}

interface PrimaryMemo {
  dependencies: string; window: number; count: number;
  delta: ParsedWork; context: ProseContext;
  understanding: ReturnType<typeof initialUnderstanding>; routes: NumberedRoutes;
}
interface Checkpoint {
  position: number; end: number; state?: string; sizes: number[]; context: ProseContext;
  understanding: ReturnType<typeof initialUnderstanding>; routes: NumberedRoutes;
}
interface PrimarySeed { keys: string[]; parsed: ParsedWork; checkpoints: Checkpoint[]; globals: string }
export interface PrimaryCache { seed?: PrimarySeed; fingerprints: WeakMap<WorkLine, string>; analysis: Map<string, { ignored?: ParsedWork['ignored'][number]['reason']; table: boolean; grading: boolean }>; vocabulary?: string; entries: Map<string, PrimaryMemo>; complete: Map<string, ParsedWork> }
export const primaryCache = (): PrimaryCache => ({ entries: new Map(), complete: new Map(), fingerprints: new WeakMap(), analysis: new Map() });

export function parsePrimary(lines: WorkLine[], vocab: WorkVocabulary, opts?: { confThreshold?: number }, memo?: PrimaryCache): ParsedWork {
  const lineKey = (line: WorkLine): string => {
    const cached = memo?.fingerprints.get(line);
    if (cached !== undefined) return cached;
    // Alternatives are orchestrated by parseWork; primary reads only this text.
    const { alternatives: _alternatives, ...literal } = line;
    const key = JSON.stringify(literal);
    memo?.fingerprints.set(line, key);
    return key;
  };
  const completeKey = JSON.stringify([vocab, opts]) + '\0' + lines.map(lineKey).join('\0');
  const complete = memo?.complete.get(completeKey);
  if (complete) return complete;
  const parsed: ParsedWork = { steps: [], ignored: [], unchecked: [], issues: [] };
  const context: ProseContext = {};
  const numberedRoutes: NumberedRoutes = new Map();
  const understanding = initialUnderstanding(vocab);
  const threshold = opts?.confThreshold ?? 0.85;
  const ordered = [...lines].sort((a, b) => a.page - b.page || a.index - b.index);
  const computeIgnoredReason = (line: WorkLine): ParsedWork['ignored'][number]['reason'] | undefined => {
    if (line.skipped) return 'prose';
    if (line.struck) return 'struck';
    if (line.region === 'question') return 'question';
    if (line.region === 'figure') return 'figure';
    if (!line.text.trim() && !strikeUncertain(line) && readingConfidence(line) >= threshold) return 'empty';
    if (vocab.questionText.some((q) => sameQuestion(line.text, q))) return 'question';
    // A copied true/false prompt is not an answer. Bare a) Đ / a) S is handled below.
    if (vocab.questionFormat === 'dung_sai' && /^[a-z][).:]\s+/u.test(language(line.text, vocab.vertexLabels))
      && !(vocab.task==='tsp' && line.region==='solution' && /^[a-d][).]\s*tu\b/u.test(fold(line.text)))
      && !/^[a-z][).:]\s*(?:dung|sai|d|s)(?:$|[\s.;,])/u.test(language(line.text, vocab.vertexLabels))) return 'question';
    return undefined;
  };
  if (memo) {
    const vocabulary = JSON.stringify([vocab, threshold]);
    if (memo.vocabulary !== vocabulary) { memo.entries.clear(); memo.complete.clear(); memo.analysis.clear(); delete memo.seed; memo.vocabulary = vocabulary; }
  }
  const analyses = new Map(ordered.map(line => {
    const key = lineKey(line);
    let value = memo?.analysis.get(key);
    if (!value) {
      const ignored = computeIgnoredReason(line);
      const grading = !ignored && (line.region === 'table' || gradingContent(line.text, vocab) || (() => {
        try { return labelList(line.text, vocab.vertexLabels).length >= 2; } catch { return false; }
      })());
      value = { ...(ignored ? { ignored } : {}), table: tableLike(line, vocab), grading };
      if (memo) { if (memo.analysis.size >= 4096) memo.analysis.clear(); memo.analysis.set(key, value); }
    }
    return [line, value] as const;
  }));
  const ignoredReason = (line: WorkLine) => analyses.get(line)?.ignored;
  const isTable = (line: WorkLine) => analyses.get(line)!.table;
  const lastRelevantReverse = [...ordered].reverse().findIndex(next => analyses.get(next)!.grading);
  const lastRelevant = lastRelevantReverse < 0 ? -1 : ordered.length - lastRelevantReverse - 1;
  const tableLines = new Set<number>();
  for (let start = 0; start < ordered.length;) {
    let end = start;
    while (end < ordered.length && !ignoredReason(ordered[end]!) && !strikeUncertain(ordered[end]!) && isTable(ordered[end]!)) end++;
    if (end - start >= 3) for (const row of ordered.slice(start, end)) tableLines.add(row.index);
    start = Math.max(start + 1, end);
  }
  const issue = (code: keyof typeof workMessages, sources: WorkLine[], severity: 'blocking' | 'warning' = 'blocking'): void => {
    parsed.issues.push({ code: code as WorkIssueCode, severity, lines: sources.map((l) => l.index), message: workMessages[code] });
  };
  const append = (body: ClaimBody, sources: WorkLine[], origin: 'text' | 'table' | 'inferred', evidence = sources, literal = false): void => {
    const first = sources[0]!;
    const boxes = sources.flatMap((s) => s.box && s.page === first.page ? [s.box] : []);
    const samePage = sources.filter((s) => s.page === first.page);
    const box: [number, number, number, number] | undefined = boxes.length === samePage.length
      ? [Math.min(...boxes.map((b) => b[0])), Math.min(...boxes.map((b) => b[1])), Math.max(...boxes.map((b) => b[2])), Math.max(...boxes.map((b) => b[3]))] : undefined;
    const conf = Math.min(...evidence.map((s) => literal ? readingConfidence(s) : stepConfidence(s, body, vocab, threshold)),
      ...sources.filter((s) => s.conf < 0.5).map((s) => s.conf), origin === 'inferred' ? threshold - 0.01 : 1);
    parsed.steps.push({ claim: { ...body, step: parsed.steps.length + 1, raw: sources.map((s) => s.text).join('\n'), conf, ...(box ? { box } : {}) },
      lines: sources.map((s) => s.index), page: first.page, ...(box ? { box } : {}), candidates: [body], origin });
    if (body.type === 'walk') context.walk = body.vertices;
    recordUnderstanding(body, sources.map(s => s.text).join(' '), understanding);
  };
  const pages = new Set(ordered.map((l) => l.page));
  for (let page = 0; page <= Math.max(-1, ...pages); page++) {
    const pageLines = ordered.filter((l) => l.page === page);
    if (!pageLines.length || pageLines.every((l) => ['empty', 'question'].includes(ignoredReason(l) ?? ''))) issue('page_order', pageLines, 'warning');
  }
  const restore = <T extends object>(target: T, value: T): void => {
    for (const key of Object.keys(target) as (keyof T)[]) delete target[key];
    Object.assign(target, value);
  };
  const globals = JSON.stringify([lastRelevant, [...tableLines], parsed.issues]);
  const checkpoints: Checkpoint[] = [];
  let resume = 0;
  const seed = memo?.seed;
  const keys = ordered.map(lineKey);
  const differences = seed && seed.keys.length === ordered.length ? ordered.flatMap((line, index) => keys[index] !== seed.keys[index] ? [index] : []) : [];
  const lastChanged = differences.at(-1) ?? ordered.length;
  if (seed && seed.globals === globals && seed.keys.length === ordered.length) {
    const changed = differences[0] ?? -1;
    const checkpoint = changed < 0 ? undefined : seed.checkpoints.find(point => point.end > changed);
    if (checkpoint) {
      resume = checkpoint.position;
      parsed.steps = seed.parsed.steps.slice(0, checkpoint.sizes[0]);
      parsed.ignored = seed.parsed.ignored.slice(0, checkpoint.sizes[1]);
      parsed.unchecked = seed.parsed.unchecked.slice(0, checkpoint.sizes[2]);
      parsed.issues = seed.parsed.issues.slice(0, checkpoint.sizes[3]);
      restore(context, checkpoint.context); restore(understanding, copyUnderstanding(checkpoint.understanding));
      for (const [key, value] of checkpoint.routes) numberedRoutes.set(key, value);
    }
  }
  for (let i = resume; i < ordered.length; i++) {
    const position = i;
    let observedEnd = i + 1;
    const point: Checkpoint = { position, end: position + 1, sizes: [parsed.steps.length, parsed.ignored.length, parsed.unchecked.length, parsed.issues.length], context, understanding, routes: numberedRoutes };
    if (memo && !memo.seed) checkpoints.push(point);
    if (memo && !memo.seed) {
      point.context = {...context}; point.understanding = copyUnderstanding(understanding); point.routes = new Map(numberedRoutes);
    }
    const state = JSON.stringify([context, [...numberedRoutes], { ...understanding, numbers: [...understanding.numbers], pairings: [...understanding.pairings] },
      parsed.steps.some(s => s.claim.type === 'dijkstra_select'), parsed.steps.find(s => s.claim.type === 'dijkstra_init')?.claim, globals,
      !!ordered[position-1]?.skipped && /[→-]\s*$/u.test(symbols(ordered[position-1]!.text))]);
    point.state = state;
    const tail = seed?.globals === globals && position > lastChanged ? seed.checkpoints.find(saved => saved.position === position && saved.state === state) : undefined;
    if (tail && seed) {
      const delta = seed.parsed.steps.slice(tail.sizes[0]);
      for (const step of delta) parsed.steps.push({...step,claim:{...step.claim,step:parsed.steps.length+1}});
      parsed.ignored.push(...seed.parsed.ignored.slice(tail.sizes[1]));
      parsed.unchecked.push(...seed.parsed.unchecked.slice(tail.sizes[2]));
      parsed.issues.push(...seed.parsed.issues.slice(tail.sizes[3]).filter(issue => issue.code !== 'no_solution_lines'));
      break;
    }
    const cacheKey = JSON.stringify([ordered[i]!.index, ordered[i]!.page, state]);
    const hit = memo?.entries.get(cacheKey);
    const dependencies = (window: number): string => keys.slice(position, position + window).join('\0');
    if (hit && dependencies(hit.window) === hit.dependencies) {
      const delta = hit.delta;
      for (const step of delta.steps) parsed.steps.push({...step,claim:{...step.claim,step:parsed.steps.length+1}});
      parsed.ignored.push(...delta.ignored); parsed.unchecked.push(...delta.unchecked); parsed.issues.push(...delta.issues);
      restore(context, hit.context); restore(understanding, copyUnderstanding(hit.understanding));
      numberedRoutes.clear(); for (const [key, value] of hit.routes) numberedRoutes.set(key, value);
      point.end = position + hit.window;
      i += hit.count - 1;
      continue;
    }
    const sizes = [parsed.steps.length, parsed.ignored.length, parsed.unchecked.length, parsed.issues.length];
    // Each branch completes one lexical transaction. A continue reaches the
    // memo write below; it must not skip recording the resulting context.
    do {
    const line = ordered[i]!;
    if(line.text.trim() && !/^(.+?\bvoi\b.+?:|cach ghep\b)/u.test(fold(line.text))) delete understanding.ordinalPairings;
    if(line.skipped && /^.+?\bvoi\b.+?:/u.test(fold(line.text))) (understanding.ordinalPairings??=[]).push(null);
    if (line.text.trim() && !/\b(?:th\s*\d+|truong hop|chon|di lai canh|tong trong so ban dau|chi phi (?:nhan doi|di lap|di lai) toi uu)\b/u.test(fold(line.text))) delete understanding.chosen;
    if (line.text.trim() && !/^(?:\s*(?:th\s*\d+|truong hop\s*\(?\d+\)?|cach\s*\(\d+\)|\(\d+\))\s*:?)|(?:chon\s+(?:truong hop|th|cach)\s*\(?\d+)/u.test(fold(line.text))) understanding.pairings.clear();
    const previousNumeric = understanding.previous;
    const previousLine=ordered[i-1];
    if(!ignoredReason(line) && previousLine?.skipped && /[→+=-]\s*$/u.test(symbols(previousLine.text))) {
      delete context.walk;delete context.kind;delete understanding.nnWalk;
      parsed.unchecked.push(line.index);issue('unparsed_line',[line]);continue;
    }
    delete understanding.previous;
    // A heading can bind only the next logical line, including wrapped sums.
    const { postmanSum, postmanHeading, walk, kind } = context;
    delete context.postmanSum; delete context.postmanHeading; delete context.walk; delete context.kind;
    const ignored = ignoredReason(line);
    if (ignored) {
      parsed.ignored.push({ line: line.index, reason: ignored });
      if (ignored === 'empty' || transparentSkip(line, vocab)) {
        if (postmanSum) context.postmanSum = postmanSum;
        if (postmanHeading) context.postmanHeading = postmanHeading;
        if (walk) context.walk = walk;
        if (kind) context.kind = kind;
      }
      // A confidently deleted correction is not an intervening proposition.
      // Keep the pre-existing walk binding, but never extend a sum heading.
      if (ignored === 'struck') {
        if (walk) context.walk = walk;
        if (kind) context.kind = kind;
      }
      if (ignored === 'figure' && /\d|=|[\p{L}]/u.test(line.text)) issue('figure_annotations', [line], 'warning');
      continue;
    }
    if (strikeUncertain(line)) {
      parsed.unchecked.push(line.index); issue('struck_uncertain', [line]); continue;
    }
    if (line.region === 'table' || tableLines.has(line.index)) {
      const sources: WorkLine[] = [];
      while (i < ordered.length && !ignoredReason(ordered[i]!) && !strikeUncertain(ordered[i]!) && (ordered[i]!.region === 'table' || tableLines.has(ordered[i]!.index))) sources.push(ordered[i++]!);
      i--;
      const found = vocab.task === 'shortest_path' ? parseTable(sources, vocab) : tspTable(sources, vocab)?.map(entry => ({ ...entry, inferred: false, evidence: entry.sources }));
      if (found) for (const entry of found) append(entry.body, entry.sources, entry.inferred ? 'inferred' : 'table', entry.evidence);
      else { parsed.unchecked.push(...sources.map((s) => s.index)); issue('table_unrecognized', sources, 'warning'); }
      continue;
    }
    if (previousNumeric) understanding.previous = previousNumeric;
    const narrativeLines: WorkLine[] = [];
    let narrativeBarrier = ordered.length;
    const narrativePositions: number[] = [];
    for (let position = i; position < ordered.length && narrativeLines.length < 6; position++) {
      const next = ordered[position]!;
      const reason = ignoredReason(next);
      if (reason === 'empty' || transparentSkip(next, vocab)) continue;
      if (reason || tableLines.has(next.index)) { narrativeBarrier = position; break; }
      narrativeLines.push(next);
      narrativePositions.push(position);
    }
    let toursConsumed = 0;
    for (let count = 1; count <= Math.min(3, narrativeLines.length); count++) {
      if (count > 1 && !/\b(?:chi|chi phi|thap nhat|nho nhat)\s*$/u.test(fold(narrativeLines[count - 2]!.text))) break;
      observedEnd = Math.max(observedEnd, (narrativePositions[count - 1] ?? narrativeBarrier) + 1);
      const sources = narrativeLines.slice(0, count);
      const found = tourConclusion(sources.map(source => source.text).join(' '), vocab);
      if (!found) continue;
      for (const body of found) append(body, sources, 'text', sources, true);
      toursConsumed = count; break;
    }
    if (toursConsumed) { i = narrativePositions[toursConsumed - 1]!; continue; }
    // An explicitly recorded scalar label cannot be a narrative route/sum.
    // Keep its established atomic algorithm parser, including confidence and
    // implicit source selection, without scanning route slots first.
    const literalLabel = vocab.task === 'shortest_path' && /^ghi lai:\s*(?:nhan|khoang cach|do dai)\s+(?:(?:cua|tai|o|cho|den|toi)\s+)?(?:(?:dinh|diem)\s+)?[\p{L}\p{N}_]+\s*(?::|la|bang|=)\s*\d/u.test(fold(line.text));
    if (previousNumeric) understanding.previous = previousNumeric;
    const observedLines = new Proxy(narrativeLines, { get(target, key, receiver) {
      if (typeof key === 'string' && /^\d+$/u.test(key)) observedEnd = Math.max(observedEnd, (narrativePositions[Number(key)] ?? narrativeBarrier) + 1);
      return Reflect.get(target, key, receiver) as unknown;
    } });
    let narrative = literalLabel ? undefined : parseNarrative(observedLines, vocab, numberedRoutes, threshold, understanding,walk);
    if (narrative) {
      const lastPosition=narrativePositions[narrative.count-1]!;
      const following=ordered[lastPosition+1];
      // Skipping a wrapped continuation cannot turn the remaining prefix into
      // a complete tour or equality. Its content is missing, not disproved.
      if (following?.skipped && (/^(?:→|=|\+)/u.test(symbols(following.text)) || /[→+=-]\s*$/u.test(symbols(narrativeLines[narrative.count-1]!.text)))
        && narrative.entries.some(({body})=>['walk','length','postman_base_length','postman_total_length'].includes(body.type))) {
        narrative={count:narrative.count,entries:[],unchecked:true};
      }
    }
    delete understanding.previous;
    if (narrative) {
      if (narrative.prose) for (const source of narrativeLines.slice(0, narrative.count)) parsed.ignored.push({ line: source.index, reason: 'prose' });
      if (narrative.unchecked) {
        const sources = narrativeLines.slice(0, narrative.count);
        parsed.unchecked.push(...sources.map((source) => source.index)); issue('unparsed_line', sources);
      }
      for (const entry of narrative.entries) append(entry.body, entry.sources, 'text', entry.sources, true);
      const conversionSources = narrativeLines.slice(0, narrative.count);
      const conversion = inlineConversion(conversionSources.map(s => s.text).join(' '), narrative.entries.map(entry => entry.body));
      if (conversion) append(conversion, conversionSources, 'text', conversionSources, true);
      if (narrative.entries.some(({ body }) => body.type === 'length' || body.type === 'postman_base_length' || body.type === 'postman_total_length')) delete context.walk;
      if (!narrative.entries.some(({ body }) => body.type === 'nn_step') && !/^.*thuat toan lang gieng/u.test(fold(line.text))) delete understanding.nnWalk;
      if (understanding.totalHeading) { context.postmanSum = 'total'; delete understanding.totalHeading; }
      for (const route of narrative.routes ?? []) {
        const previous = numberedRoutes.get(route.number);
        numberedRoutes.set(route.number, previous === undefined ? route.vertices : null);
      }
      const end = narrativePositions[narrative.count - 1]!;
      for (const source of ordered.slice(i, end + 1)) {
        const reason = ignoredReason(source);
        if (reason === 'empty' || transparentSkip(source, vocab)) parsed.ignored.push({ line: source.index, reason: reason ?? 'prose' });
      }
      i = end;
      continue;
    }
    const sources = [line];
    observedEnd = Math.max(observedEnd, i + 2);
    while (joinsLogicalLine(sources.at(-1)!, ordered[i + 1] ?? { ...line, text: '' }, vocab.task)) {
      const next = ordered[i + 1];
      if (!next || next.page > sources.at(-1)!.page + 1 || ignoredReason(next) || strikeUncertain(next) || next.region === 'table' || tableLines.has(next.index)) break;
      if (/(?:→|-)\s*$/u.test(symbols(sources.at(-1)!.text))) {
        // A wrapped route can consume only vertex notation, never the next claim.
        try { labelList(symbols(next.text).replace(/(?:→|-)\s*$/u, ''), vocab.vertexLabels); }
        catch (error) { if (error instanceof LabelError) break; throw error; }
      }
      sources.push(next); i++; observedEnd = Math.max(observedEnd, i + 2);
    }
    const text = sources.map((l) => l.text).join(' ');
    if (sources.length > 1) {
      const combined = understandingClaims(text, vocab, understanding);
      if (combined === null) { parsed.unchecked.push(...sources.map(s => s.index)); issue('ambiguous_line', sources); continue; }
      if (combined?.length) { for (const body of combined) append(body, sources, 'text', sources, true); continue; }
    }
    const prefix = itemPrefix(text, vocab);
    if (prefix?.ambiguous) {
      parsed.unchecked.push(...sources.map((source) => source.index)); issue('ambiguous_line', sources); issue('unparsed_line', sources);
      continue;
    }
    const item = itemJudgment(prefix?.text ?? text, prefix?.statementId);
    const parseText = item.remainder;
    const normalized = language(parseText, vocab.vertexLabels);
    if (isHeading(normalized, vocab.task)) {
      context.kind = walkKind(normalized, vocab);
      const sumHeading = postmanSumHeading(normalized);
      if (vocab.task === 'postman' && sumHeading && readingConfidence(line) >= threshold) {
        context.postmanSum = sumHeading; context.postmanHeading = parseText;
      }
      if (readingConfidence(line) < threshold) { parsed.unchecked.push(line.index); issue('unparsed_line', [line]); }
      else parsed.ignored.push({ line: line.index, reason: 'prose' });
      continue;
    }
    try {
      const bodies: { body: ClaimBody; clause: string }[] = item.body ? [{ body: item.body, clause: prefix?.text ?? text }] : [];
      let incomplete = false;
      // Keep algorithm explanations and equalities together; their numbers are literal.
      const algorithm = /\b(?:chon|danh dau|co dinh|khoanh|nhan(?! (?:thay|xet|duoc|ra|so|tong|do|bac|cac)\b)|gan nhan|lap lai|canh lap|them canh|gan nhat|nho nhat)\b/u.test(normalized) && !/duong di ngan nhat/u.test(normalized)
        || /\b(?:n|l)\s*\(/u.test(normalized);
      // Keep a single algorithm sentence atomic, but do not let an action in a
      // later sentence suppress an independently complete preceding claim.
      const clauses = algorithm ? parseText.split(/(?<=[.])\s+/u).filter(Boolean) : splitClauses(parseText, vocab);
      const local: ProseContext = { ...context };
      if (walk) local.walk = walk;
      if (kind) local.kind = kind;
      if (postmanSum && !item.body) { local.postmanSum = postmanSum; if (postmanHeading) local.postmanHeading = postmanHeading; }
      local.lastGradingLine = i >= lastRelevant;
      local.reason = /dirac/u.test(normalized) ? 'dirac' : /\bore\b/u.test(normalized) ? 'ore'
        : /bac 1\b/u.test(normalized) ? 'degree1' : /bat buoc|bac 2\b/u.test(normalized) ? 'forced_edges'
        : /tim thay/u.test(normalized) ? 'found' : undefined;
      const inline = item.body ? undefined : inlinePostmanSum(parseText, vocab);
      if (inline) bodies.push(...inline.map((body) => ({ body, clause: parseText })));
      else for (const clause of clauses) {
        const found = proseClause(clause, vocab, local);
        // Prose, another claim, or an unchecked clause also consumes the heading.
        delete local.postmanSum; delete local.postmanHeading;
        if (found) {
          bodies.push(...found.map((body) => ({ body, clause })));
          for (const body of found) if (body.type === 'walk') local.walk = body.vertices;
        } else if (!item.body && gradingContent(clause, vocab)) incomplete = true;
      }
      if (incomplete) {
        parsed.unchecked.push(...sources.map((s) => s.index)); issue('unparsed_line', sources);
      } else if (bodies.length) {
        if (vocab.task==='postman' && !/\b(?:hanh trinh|chu trinh|nguoi (?:dua thu|di))\b/u.test(fold(parseText))
          && bodies.some(({body})=>body.type==='walk' && body.kind==='postman_tour' && body.vertices[0]!==body.vertices.at(-1))) {
          parsed.unchecked.push(...sources.map(source=>source.index));issue('unparsed_line',sources);continue;
        }
        // A line is atomic for grading. Keeping a recognized fragment when a
        // sibling fragment is unknown can make core grade it without context.
        const priorSelection = parsed.steps.some((step) => step.claim.type === 'dijkstra_select');
        const initialized = [...parsed.steps.map((step) => step.claim), ...bodies.map(({ body }) => body)]
          .find((body): body is Extract<typeof body, { type: 'dijkstra_init' }> => body.type === 'dijkstra_init');
        const firstLabel = bodies.findIndex(({ body }) => body.type === 'dijkstra_label');
        const implicit = vocab.task === 'shortest_path' && !priorSelection && initialized !== undefined && firstLabel >= 0
          ? { body: { type: 'dijkstra_select' as const, v: initialized.source, implicit: true }, clause: text } : undefined;
        for (let index = 0; index < bodies.length; index++) {
          if (index === firstLabel && implicit) append(implicit.body, sources, 'text', clauseEvidence(sources, implicit.clause, implicit.body));
          const { body, clause } = bodies[index]!;
          append(body, sources, 'text', clauseEvidence(sources, clause, body));
        }
        const conversion = inlineConversion(text, bodies.map(({ body }) => body));
        if (conversion) append(conversion, sources, 'text', sources, true);
      } else if (!bodies.length && unparsedContent(parseText, vocab)) {
        parsed.unchecked.push(...sources.map((source) => source.index)); issue('unparsed_line', sources);
      } else if (!bodies.length) {
        for (const source of sources) {
          if (readingConfidence(source) < threshold) { parsed.unchecked.push(source.index); issue('unparsed_line', [source]); }
          else parsed.ignored.push({ line: source.index, reason: 'prose' });
        }
      }
    } catch (error) {
      if (!(error instanceof LabelError)) throw error;
      parsed.unchecked.push(...sources.map((s) => s.index)); issue(error.code, sources); issue('unparsed_line', sources);
    }
    } while (false);
    if (!parsed.steps.slice(sizes[0]).some(s=>s.claim.type==='nn_step')
      && !(parsed.ignored.length>sizes[1]! && parsed.ignored.slice(sizes[1]).every(item=>['empty','struck'].includes(item.reason)))) delete understanding.nnWalk;
    if (memo) {
      // A proxy records actual narrative lookahead, including failed branches;
      // unrelated distant text cannot invalidate this lexical transaction.
      const end = Math.max(observedEnd, i + 1);
      const window = end - position;
      point.end = end;
      if (memo.entries.size >= 4096) memo.entries.clear();
      // Claims/issues are immutable inside parsePrimary. Only the returned
      // parseWork result is mutable and receives a deep copy at its boundary.
      memo.entries.set(cacheKey, { dependencies: dependencies(window), window, count: i - position + 1,
        delta: { steps: parsed.steps.slice(sizes[0]), ignored: parsed.ignored.slice(sizes[1]), unchecked: parsed.unchecked.slice(sizes[2]), issues: parsed.issues.slice(sizes[3]) },
        context:{...context}, understanding:copyUnderstanding(understanding), routes:new Map(numberedRoutes) });
    }
  }

  if (!parsed.steps.length && !parsed.unchecked.length) issue('no_solution_lines', []);
  if (memo) {
    if (memo.complete.size >= 256) memo.complete.clear();
    memo.complete.set(completeKey, parsed);
    if (!memo.seed) memo.seed = { keys, parsed, checkpoints, globals };
  }
  return parsed;
}
