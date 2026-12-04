import type { ClaimBody } from '@mathtwin/core';
import type { WorkVocabulary } from '../types.js';
import { proseClause } from './prose.js';
import { fold } from './text.js';

/** Explicit set notation and numbered degree subjects have their own slots.
 * Item markers are removed only in front of an unambiguous mathematical noun
 * or function, never in front of a possible vertex predicate or judgment. */
export function structuralSlots(input: string, vocab: WorkVocabulary): ClaimBody[] | undefined {
  const text = fold(input).replace(/[.;]+$/u, '').trim();
  if (vocab.task === 'elements' && /^tap hop cac (?:dinh|canh)(?: cua do thi)? la\s*:?$/u.test(text)) return [];
  if (/^[ve]\s*\(\s*g\s*\)\s*=\s*\{[^{}]*\}$/u.test(text)) return proseClause(input, vocab, {});
  if (vocab.statementIds.length || vocab.questionFormat !== 'tu_luan') return undefined;
  const item = input.match(/^\s*[a-d][).]\s*(.+)$/iu);
  if (!item) return undefined;
  const subject = fold(item[1]!);
  if (!/^(?:(?:d|deg)\s*\(|cac dinh bac le\b)/u.test(subject)) return undefined;
  return proseClause(item[1]!, vocab, {});
}
