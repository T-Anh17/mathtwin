import { applyWorkAnswers, gradeWork, createWorkParser, vocabularyOf } from '@mathtwin/work';
import type { ProblemSpec } from '@mathtwin/core';
import type { WorkAnswer, WorkLine, WorkQuestion } from '@mathtwin/work';

/** Shared by the sample UI and benchmark; no reader, storage or asynchronous work. */
const workParsers = new WeakMap<ProblemSpec, ReturnType<typeof createWorkParser>>();
export function reviewWork(spec: ProblemSpec, lines: WorkLine[], answers: WorkAnswer[] = []) {
  const updated = applyWorkAnswers(lines, answers);
  let parser = workParsers.get(spec);
  if (!parser) { parser = createWorkParser(); workParsers.set(spec, parser); }
  const parsed = parser(updated, vocabularyOf(spec, updated.filter(line => line.region === 'question').map(line => line.text)));
  return { lines: updated, parsed, grade: gradeWork(spec, parsed) };
}
export type WorkReview = ReturnType<typeof reviewWork>;

/** One field per source line, including questions spanning tables or pages. */
export function textAnswers(question: WorkQuestion, texts: Record<number, string>): WorkAnswer[] {
  return question.lines.map((line) => ({ line, text: texts[line] ?? '' }));
}

export interface WorkPage { image: string; width: number; height: number }
export function cropBox(box?: [number, number, number, number]): [number, number, number, number] {
  const [x, y, right, bottom] = box ?? [0, 0, 1000, 1000];
  const left = Math.max(0, x - 15), top = Math.max(0, y - 12);
  return [left, top, Math.min(1000, right + 15) - left, Math.min(1000, bottom + 12) - top];
}

/** Initial editable text per source line: the shown reading when it splits per line, else the line text. */
export function initialTexts(question: WorkQuestion, lines: WorkLine[]): Record<number, string> {
  const sources = question.lines.flatMap((index) => lines.filter((line) => line.index === index));
  const shown = question.shownText.split('\n');
  return Object.fromEntries(sources.map((line, i) => [line.index, question.reason === 'missing' ? '' : shown.length === sources.length ? shown[i] ?? line.text : line.text]));
}

/** Questions a reader can settle by looking at the crop and the text: uncertain readings and not-understood lines. */
export function quickReviewQuestions(questions: WorkQuestion[]): WorkQuestion[] {
  return questions.filter((q) => (q.kind === 'reading' || q.kind === 'unparsed') && q.reason !== 'missing');
}

export interface QuickItem { question: WorkQuestion; texts: Record<number, string>; initial: Record<number, string>; skip: boolean }

/**
 * One batch of answers for the quick-review screen. An uncertain reading left as shown is confirmed as read;
 * a not-understood line is answered only when the user corrected its text or marked it as not part of the solution.
 */
export function quickAnswers(items: QuickItem[]): WorkAnswer[] {
  return items.flatMap(({ question, texts, initial, skip }): WorkAnswer[] => {
    if (skip) return question.lines.map((line) => ({ line, skip: true }));
    if (question.lines.some((line) => !texts[line]?.trim())) return [];
    const changed = question.lines.some((line) => (texts[line] ?? '').trim() !== (initial[line] ?? '').trim());
    return question.kind === 'reading' || changed ? textAnswers(question, texts) : [];
  });
}
