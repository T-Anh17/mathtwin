import type { ClaimBody } from '@mathtwin/core';
import type { WorkVocabulary } from '../types.js';
import { fold, escapeRegex } from './text.js';
import { labelList, LabelError } from './labels.js';
import { proseClause, qualitativeProse } from './prose.js';
import { assertionClauses, subordinateNotes } from './syntax.js';
import { traversalSlots } from './traversal-slots.js';

const labelsOf = (input: string, vocab: WorkVocabulary): string[] | undefined => {
  try {
    const vertices = labelList(input.replace(/\b(?:va|voi)\b/gu, ','), vocab.vertexLabels);
    return vertices.length ? vertices : undefined;
  } catch { return undefined; }
};
const clean = (input: string): string => fold(input).replace(/[.,;]+$/u, '').trim();

/** Subject → label list → predicate/value. Parentheses are subordinate slots,
 * never part of the subject list and never permission to drop unknown text. */
export function educationalSlots(input: string, vocab: WorkVocabulary): ClaimBody[] | null | undefined {
  try { return readEducationalSlots(input, vocab); }
  catch (error) { if (error instanceof LabelError) return null; throw error; }
}
function readEducationalSlots(input: string, vocab: WorkVocabulary): ClaimBody[] | null | undefined {
  const text = clean(input);
  if (/[?]|\b(?:hoac|co le)\b/u.test(text)) return undefined;
  if (!/\b(?:bac|lien thong|di duoc|di toi|di den|den duoc|toi duoc|khong co canh|theo dinh)\b/u.test(text)) return undefined;
  const label = vocab.vertexLabels.map(v => escapeRegex(fold(v))).sort((a,b) => b.length-a.length).join('|');
  const exact = (value: string): string => vocab.vertexLabels.find(v => fold(v) === value)!;

  // A note belongs to the immediately preceding subject, not every degree
  // assertion later in the sentence (which may have the opposite parity).
  const clauses = assertionClauses(text);
  if (clauses.length > 1 && text.includes('(')) {
    const groups = clauses.map(clause => educationalSlots(clause, vocab));
    if (groups.every(group => group?.length)) return groups.flatMap(group => group!);
    if (groups.some(group => group === null)) return null;
  }
  const detached = subordinateNotes(text);
  if (detached?.notes.length) {
    const primary = educationalSlots(detached.main, vocab);
    if (primary === null) return null;
    if (primary?.length && primary.every(body => body.type === 'degree' || body.type === 'vertex_parity')) {
      const vertices = [...new Set(primary.flatMap(body => body.type === 'degree' ? [body.v] : body.type === 'vertex_parity' ? body.vertices : []))];
      const bodies: ClaimBody[] = [...primary];
      for (const note of detached.notes) {
        if (qualitativeProse(note, vocab)) continue;
        const parity = note.match(/^bac (le|chan)$/u);
        const degree = note.match(/^bac (\d+)$/u);
        const extra: ClaimBody[] | null | undefined = parity && vertices.length
          ? [{ type: 'vertex_parity', vertices, parity: parity[1] === 'le' ? 'odd' : 'even' }]
          : degree && vertices.length ? vertices.map(v => ({ type: 'degree', v, value: Number(degree[1]) }))
          : educationalSlots(note, vocab) ?? proseClause(note, vocab, {});
        if (!extra?.length) return null;
        bodies.push(...extra);
      }
      for (const body of bodies) {
        if (body.type !== 'degree') continue;
        if (bodies.some(other => other.type === 'degree' && other.v === body.v && other.value !== body.value
          || other.type === 'vertex_parity' && other.vertices.includes(body.v) && (body.value % 2 === 1) !== (other.parity === 'odd'))) return null;
      }
      return bodies;
    }
  }

  const grouped = (source: string): ClaimBody[] | undefined => {
    if (/[()]/u.test(source)) return undefined;
    const clauses = source.split(/(?<=\d)\s*,\s*|(?<=\d)\s+va\s+|(?<=\bbac)\s*(?:,|\bva\b)\s*/u);
    const bodies: ClaimBody[] = [];
    for (const clause of clauses) {
      const m = clause.match(/^(?:cac dinh\s+|dinh\s+)?(.+?)\s+(?:deu\s+)?(?:co\s+)?(?:bac\s+(\d+)|(\d+)\s+bac)$/u);
      const vertices = m && labelsOf(m[1]!, vocab);
      if (!m || !vertices) return undefined;
      bodies.push(...vertices.map(v => ({ type: 'degree' as const, v, value: Number(m[2] ?? m[3]) })));
    }
    return bodies.length ? bodies : undefined;
  };
  // Resolve the causal boundary before its parentheses: a negative Euler
  // conclusion in a note is an additional assertion, not padding.
  const causal = text.match(/^(?:vi\s+)?(.+?)\s+(?:nen|do do)\s+(.+)$/u);
  if (causal && /\bbac\b/u.test(causal[1]!)) {
    const premise = educationalSlots(causal[1]!, vocab);
    if (premise === null) return null;
    if (premise?.length) {
      const tail = causal[2]!.replace(/^(?:theo dinh (?:li|ly)\s+[\p{L}\d]+,?\s*)?(?:g|do thi)\s+/u, 'đồ thị ');
      const primary = tail.replace(/\([^()]*\)/gu, '').trim();
      const conclusion = educationalSlots(primary, vocab) ?? traversalSlots(primary, vocab) ?? proseClause(primary, vocab, { ...(/\bbac 1\b/u.test(causal[1]!) ? { reason: 'degree1' as const } : {}) });
      if (!conclusion?.length) return null;
      const bodies = [...premise, ...conclusion.map(body => body.type==='hamilton_exists' && /\bbac 1\b/u.test(causal[1]!) ? {...body,reason:'degree1' as const} : body)];
      for (const note of tail.matchAll(/\(([^()]*)\)/gu)) {
        const extra = proseClause(note[1]!.replace(/^va\s+/u, '').replace(/khong co ca\s+/u, 'khong co '), vocab, {});
        if (!extra?.length) return null;
        bodies.push(...extra);
      }
      return bodies;
    }
  }

  if (/\bbac (?:le|chan)\b/u.test(text)) {
    const notes = [...text.matchAll(/\(([^()]*)\)/gu)].map(m => m[1]!);
    const main = text.replace(/\([^()]*\)/gu, '').trim();
    if (/[()]/u.test(main)) return undefined;
    const split = main.split(/\s*,\s*(?=(?:cac )?dinh\s+)/u);
    const parityText = split.shift()!;
    const prefix = parityText.match(/^(?:chi co\s+|chi\s+)?(?:dinh\s+)?bac (le|chan)\s*:\s*(.+)$/u);
    const reverse = parityText.match(/^(.+?)\s+la\s+(mot|hai|ba|bon|\d+)\s+dinh\s+bac (le|chan)$/u);
    const normal = parityText.match(/^(?:chi co\s+|chi\s+)?(?:(?:cac|nhung)\s+)?(?:dinh\s+)?(.+?)\s+(?:deu\s+)?(?:co\s+|la\s+)?bac (le|chan)$/u);
    const all = /^(?:moi|tat ca(?: cac)?|cac) dinh\s+(?:deu\s+)?(?:co\s+|la\s+)?bac (?:le|chan)$/u.test(parityText);
    const vertices = all ? vocab.vertexLabels : labelsOf(prefix?.[2] ?? reverse?.[1] ?? normal?.[1] ?? '', vocab);
    const kind = prefix?.[1] ?? reverse?.[3] ?? normal?.[2] ?? (all ? parityText.match(/bac (le|chan)$/u)?.[1] : undefined);
    if (vertices && kind) {
      const parity = kind === 'le' ? 'odd' : 'even';
      const bodies: ClaimBody[] = [{ type: 'vertex_parity', vertices, parity, ...(/^chi\b/u.test(parityText) ? { exclusive: true } : {}) }];
      if (reverse) {
        const counts: Record<string, number> = { mot: 1, hai: 2, ba: 3, bon: 4 };
        if ((counts[reverse[2]!] ?? Number(reverse[2])) !== vertices.length) return null;
      }
      for (const note of notes) {
        if (qualitativeProse(note, vocab)) continue;
        const common = note.match(/^bac (\d+(?:\s*(?:va|,)\s*\d+)*)$/u);
        const values = common?.[1]!.split(/\s*(?:va|,)\s*/u).map(Number);
        const extra = values && (values.length === 1 || values.length === vertices.length) ? vertices.map((v,i) => ({ type: 'degree' as const, v, value: values[values.length === 1 ? 0 : i]! })) : grouped(note);
        if (!extra) return null;
        // Lexical consistency of the two assertions; graph truth stays in core.
        if (extra.some(body => body.type === 'degree' && vertices.includes(body.v) && (body.value % 2 === 1) !== (parity === 'odd'))) return null;
        bodies.push(...extra);
      }
      for (const clause of split) { const extra = grouped(clause); if (!extra) return null; bodies.push(...extra); }
      return bodies;
    }
  }
  const degrees = grouped(text);
  if (degrees) return degrees;

  const noEdge = text.match(/^giua (?:nhom|tap(?: dinh)?)\s+(.+?)\s+va (?:nhom|tap(?: dinh)?)\s+(.+?)\s+khong co canh(?: nao)?$/u);
  if (noEdge) { const a = labelsOf(noEdge[1]!, vocab), b = labelsOf(noEdge[2]!, vocab); return a && b ? [{ type: 'no_edge_between', a, b }] : null; }
  const components = text.match(/^(?:vay\s+)?(?:do thi\s+)?khong lien thong,?\s*(?:va\s+)?co (\d+) thanh phan lien thong$/u);
  if (components) return [{ type: 'connected', value: false }, { type: 'component_count', value: Number(components[1]) }];
  const reach = new RegExp(`^tu (${label})\\s+(chi\\s+)?di (?:duoc )?(?:toi|den)(?: duoc)?\\s+(.+?)(?:\\s*\\((.+)\\))?$`, 'u').exec(text);
  if (reach && ['connectivity','path'].includes(vocab.task)) {
    const vertices = labelsOf(reach[3]!, vocab);
    if (!vertices) return null;
    const bodies: ClaimBody[] = [{ type: 'reachable', from: exact(reach[1]!), vertices, value: true, ...(reach[2] ? { exclusive: true } : {}) }];
    if (reach[4]) {
      // In a requested path task, a standalone edge walk would inherit the
      // task's endpoints. It cannot safely represent an explanatory segment.
      if (vocab.task === 'path') return null;
      const note = reach[4].match(/^qua (?:cac )?canh\s+(.+)$/u);
      if (!note) return null;
      for (const part of note[1]!.split(/\s*(?:,|va)\s*/u)) {
        const edge = labelsOf(part, vocab);
        if (edge?.length !== 2 || edge.some(v => v !== exact(reach[1]!) && !vertices.includes(v))) return null;
        bodies.push({ type: 'walk', kind: 'path', vertices: edge });
      }
    }
    return bodies;
  }
  if (/^tong bac (?:cua )?hai dinh khong ke nhau\b/u.test(text)) {
    const m = text.match(/^tong bac (?:cua )?hai dinh khong ke nhau(?: bat ki)?(?: deu)? (?:khong nho hon|it nhat|>=|≥) (\d+)$/u);
    return m ? [{ type: 'theorem', name: 'ore', holds: true, threshold: Number(m[1]) }] : null;
  }
  const theorem = text.match(/^theo dinh (?:li|ly) (ore|dirac),?\s+(.+)$/u);
  if (theorem) {
    const conclusion = proseClause(theorem[2]!, vocab, { reason: theorem[1] as 'ore' | 'dirac' });
    return conclusion?.length ? [{ type: 'theorem', name: theorem[1] as 'ore' | 'dirac', holds: true }, ...conclusion] : null;
  }
  return undefined;
}
