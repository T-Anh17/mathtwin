import { validateSpec } from '@mathtwin/core';
import type { ProblemSpec } from '@mathtwin/core';
import { applyConfirmation, suggestTask } from '@mathtwin/reader';
import type { ReadOutcome } from '@mathtwin/reader';
import { initialProblem, questionText } from './confirmation.js';
import { entryGraph } from './entry.js';

export interface Assumption { item: string; used: unknown; alternatives: unknown[] }
export type AutoSolveFailure = 'offline' | 'no_key' | 'disabled' | 'consent' | 'storage'
  | 'auth' | 'quota' | 'server' | 'timeout' | 'bad_response' | 'blocked' | 'invalid_spec' | 'no_graph';
export type AutoSolveDecision =
  | { kind: 'solve'; spec: ProblemSpec; assumed: Assumption[] }
  | { kind: 'ask_task'; spec: ProblemSpec; seen?: string }
  | { kind: 'manual'; reason: AutoSolveFailure; draft?: ProblemSpec };

/** Accept only known codes at the UI boundary; never retain an adapter's error text. */
export function autoSolveFailure(error: unknown): AutoSolveFailure {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : error;
  return typeof code === 'string' && Object.hasOwn(failureCodes, code) ? code as AutoSolveFailure : 'bad_response';
}
const failureCodes: Record<AutoSolveFailure, true> = { offline: true, no_key: true, disabled: true, consent: true, storage: true,
  auth: true, quota: true, server: true, timeout: true, bad_response: true, blocked: true, invalid_spec: true, no_graph: true };

/** A solution may use the first graph candidate; grading must still wait for confirmation. */
export function autoSolveDecision(outcome: ReadOutcome): AutoSolveDecision {
  const draft = initialProblem(outcome);
  const manual = (reason: AutoSolveFailure): AutoSolveDecision => ({ kind: 'manual', reason, ...(outcome.graph ? { draft } : {}) });
  if (outcome.usage.fallbackReason || outcome.usage.routingReason) return manual(autoSolveFailure(outcome.usage.fallbackReason ?? outcome.usage.routingReason));
  if (outcome.issues.some((i) => i.code === 'read_failed')) return manual('bad_response');
  if (!outcome.graph || !outcome.graph.vertices.length) return manual('no_graph');
  if (!validateSpec({ ...draft, graph: outcome.graph, task: { type: 'elements' }, uncertain: [] }).ok) return manual('invalid_spec');
  // These issues describe data we cannot fix by selecting a task or a graph candidate.
  if (outcome.issues.some((i) => ['directed_graph', 'too_many_vertices', 'nonpositive_weight', 'unmapped_option', 'needs_postprocessing'].includes(i.code))) return manual('invalid_spec');
  if (outcome.issues.some((i) => i.code === 'missing_weight' && i.severity === 'blocking')) return manual('invalid_spec');
  const flags = [...new Map([...outcome.graphUncertain, ...(draft.uncertain ?? [])].map((u) => [u.item, u])).values()];
  // Edit edge fields before renaming vertices/removing edges, so references still use the read ids.
  const priority = (item: string) => item === 'graph' ? 0
    : outcome.graph!.edges.some((e) => item.startsWith(`${e.id}.`)) ? 1
      : outcome.graph!.vertices.some((v) => item === v.id || item === `${v.id}.label`) ? 2 : 3;
  const graphFlags = flags.filter((u) => !u.item.startsWith('task.') && u.item !== 'questionFormat')
    .sort((a, b) => priority(a.item) - priority(b.item));
  const assumed: Assumption[] = [];
  const validDraft = validateSpec(draft).ok;
  let graphSpec: ProblemSpec = { ...draft, graph: structuredClone(outcome.graph), task: validDraft ? draft.task : { type: 'elements' }, uncertain: [] };
  try {
    for (const flag of graphFlags) {
      if (!flag.candidates.length) return manual('invalid_spec');
      const item = flag.item.endsWith('.label') ? flag.item.slice(0, -6) : flag.item;
      graphSpec = applyConfirmation(graphSpec, { [item]: flag.candidates[0] });
      assumed.push({ item, used: structuredClone(flag.candidates[0]), alternatives: structuredClone(flag.candidates.slice(1)) });
    }
  } catch { return manual('invalid_spec'); }
  const spec = { ...entryGraph(draft, graphSpec.graph), ...(validDraft ? { task: graphSpec.task } : {}), uncertain: [] };
  const hasTaskFlags = flags.some((u) => u.item.startsWith('task.') || u.item === 'questionFormat');
  const taskInvalid = !validateSpec(spec).ok;
  if (!outcome.spec || hasTaskFlags || taskInvalid) {
    // Invalid graph/weights are not a question about the task.
    if (outcome.spec && taskInvalid && validateSpec(spec).errors.some((e) => !e.startsWith('task.'))) return manual('invalid_spec');
    const seen = questionText(outcome);
    const suggestion = seen ? suggestTask(seen, draft.graph.vertices.map((v) => v.label)) : null;
    const suggestedTask = suggestion?.task;
    const askSpec = suggestedTask && (!outcome.spec || suggestedTask.type !== draft.task.type && flags.some((u) => u.item === 'task.type'))
      ? entryGraph({ ...draft, task: suggestedTask }, draft.graph) : draft;
    // Preserve graph evidence while the person chooses the task. It will be assumed only on solve.
    return { kind: 'ask_task', spec: askSpec, ...(seen ? { seen } : {}) };
  }
  return { kind: 'solve', spec, assumed };
}
