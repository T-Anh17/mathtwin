import type { Session } from './types.js';
import { autoSolveDecision } from './auto-solve.js';

export const sameCandidate = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Replay in the original reader namespace, so removed edges can return and renamed ids stay consistent. */
export function reviseAssumption(s: Session, item: string, value: unknown) {
  const pending = s.assumed?.find((a) => a.item === item);
  if (!s.problemRead || !pending || ![pending.used, ...pending.alternatives].some((v) => sameCandidate(v, value))) return null;
  const answers = { ...s.assumptionAnswers, ...Object.fromEntries((s.assumed ?? []).map((a) => [a.item, a.used])), [item]: structuredClone(value) };
  const outcome = structuredClone(s.problemRead);
  const reorder = (flags: { item: string; candidates: unknown[] }[]) => flags.map((flag) => {
    const key = flag.item.endsWith('.label') ? flag.item.slice(0, -6) : flag.item;
    return Object.hasOwn(answers, key) ? { ...flag, candidates: [answers[key], ...flag.candidates.filter((v) => !sameCandidate(v, answers[key]))] } : flag;
  });
  outcome.graphUncertain = reorder(outcome.graphUncertain);
  if (outcome.spec) outcome.spec.uncertain = reorder(outcome.spec.uncertain ?? []);
  const decision = autoSolveDecision(outcome);
  if (decision.kind !== 'solve') return null;
  const assumed = decision.assumed.filter((a) => s.assumed?.some((old) => old.item === a.item));
  return { spec: decision.spec, assumed, answers };
}
