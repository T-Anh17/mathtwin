import type { DijkstraAnswer, EulerAnswer, GraphWalk, HamiltonAnswer, PostmanAnswer, ProblemSpec, Solution, TourAnswer, TspAnswer } from '@mathtwin/core';
import { answerText, solutionVi } from '../solution.vi.js';
import { sessionVi } from './messages.vi.js';
import { graphLabels } from '../graph-labels.vi.js';

export interface AnswerCard { question: string; main: string; subLabel: string; subValue: string; detail?: string }

/** Format only solver-owned results; no solving or grading in the presentation layer. */
export function answerCard(spec: ProblemSpec, solution: Solution): AnswerCard {
  const m = solutionVi.card, task = spec.task, { vertex } = graphLabels(spec.graph);
  const route = (walk: GraphWalk) => walk.vertices.map(vertex).join(' → ');
  const base: AnswerCard = { question: sessionVi.tasks[task.type], main: '', subLabel: '', subValue: '' };
  const answer = solution.answer;
  switch (task.type) {
    case 'elements': {
      const a = answer as { vertexCount: number; edgeCount: number };
      return { ...base, main: m.elements(a.vertexCount, a.edgeCount), detail: answerText(spec, solution) };
    }
    case 'degree': {
      const a = answer as { degrees: Record<string, number>; degreeSum: number };
      return { ...base, question: m.degreeQuestion((task.vertices ?? []).map(vertex)), main: Object.entries(a.degrees).map(([id, n]) => m.degree(vertex(id), n)).join(' · '),
        subLabel: m.degreeSum, subValue: String(a.degreeSum), detail: answerText(spec, solution) };
    }
    case 'degree_sequence': return { ...base, main: (answer as { exists: boolean }).exists ? m.yes : m.no,
      subLabel: m.sequence, subValue: task.sequence.join(', ') };
    case 'connectivity': {
      const a = answer as { connected: boolean; components: string[][] };
      return { ...base, main: a.connected ? m.connected : m.disconnected, subLabel: m.components, subValue: String(a.components.length) };
    }
    case 'path': case 'shortest_path': {
      const a = answer as DijkstraAnswer | { exists: boolean; walk?: GraphWalk };
      return { ...base, question: m.path(task.type === 'shortest_path', vertex(task.from), vertex(task.to)),
        main: a.exists && a.walk ? route(a.walk) : m.no, detail: answerText(spec, solution),
        ...(a.exists && 'length' in a ? { subLabel: m.length, subValue: String(a.length) } : {}) };
    }
    case 'euler': case 'hamilton': {
      const a = answer as EulerAnswer | HamiltonAnswer;
      return { ...base, question: (task.type === 'euler' ? m.euler(task.want) : m.hamilton(task.want)) + (task.start ? m.start(vertex(task.start)) : '')
        + (task.type === 'hamilton' && task.end ? m.end(vertex(task.end)) : ''),
        main: a.exists ? route(a.walk) : m.no,
        ...(a.exists ? { subLabel: m.edges, subValue: String(a.walk.edgeIds.length) } : {}), detail: answerText(spec, solution) };
    }
    case 'tsp': {
      const a = answer as TspAnswer;
      const tour = (t: TourAnswer) => t.exists ? route(t.walk) : m.no;
      const question = m.tsp[task.method] + (task.start ? m.start(vertex(task.start)) : '');
      if (a.optimal) return { ...base, question, main: tour(a.optimal),
        ...(a.optimal.exists ? { subLabel: m.length, subValue: String(a.optimal.length) } : {}), detail: answerText(spec, solution) };
      const entries = a.nearestNeighbor ?? [];
      return { ...base, question, main: entries.map((e) => entries.length === 1 ? tour(e.answer) : m.routeFrom(vertex(e.start), tour(e.answer))).join('\n') || m.no,
        subLabel: m.length, subValue: entries.map((e) => `${entries.length > 1 ? `${vertex(e.start)}: ` : ''}${e.answer.exists ? e.answer.length : m.none}`).join(' · '),
        detail: answerText(spec, solution) };
    }
    case 'postman': {
      const a = answer as PostmanAnswer;
      return { ...base, question: base.question + m.start(vertex(task.start)), main: a.exists ? route(a.walk) : m.no,
        ...(a.exists ? { subLabel: m.total, subValue: String(a.length) } : {}), detail: answerText(spec, solution) };
    }
    case 'statements': return { ...base, main: answerText(spec, solution) };
  }
}
