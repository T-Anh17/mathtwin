import type { ProblemSpec, Solution } from '@mathtwin/core';
import type { ReadOutcome } from '@mathtwin/reader';
import type { WorkAnswer, WorkGrade, WorkLine } from '@mathtwin/work';
import type { ProblemPageRead } from './reading.js';
import type { WorkPageRead } from './work-reading.js';
import type { Assumption, AutoSolveDecision, AutoSolveFailure } from './auto-solve.js';

export type Stage = 'problem_capture' | 'problem_reading' | 'problem_confirm' | 'solution'
  | 'work_capture' | 'work_reading' | 'work_review' | 'result';
export interface PhotoRef { id: string; width: number; height: number; page: number }
export type CaptureMethod = 'image-capture' | 'video-frame' | 'system' | 'preview' | 'upload';
export type ProblemDestination = 'work' | 'same_photo';
/** Fractional editor/draft coordinates, separate from the mathematical spec. */
export interface GraphLayout { vertices: { id: string; x: number; y: number }[]; aspect: number }
export interface Session {
  id: string; createdAt: string; stage: Stage;
  problemPhotos: PhotoRef[]; problemRead?: ReadOutcome;
  quickPhoto?: true;
  capture?: { width: number; height: number; method: CaptureMethod };
  spec?: ProblemSpec; specConfirmed: boolean; specSource: 'photo' | 'manual';
  solution?: Solution;
  assumed?: Assumption[];
  assumptionAnswers?: Record<string, unknown>;
  autoSolve?: AutoSolveDecision;
  workPhotos: PhotoRef[]; workLines: WorkLine[]; workAnswers: WorkAnswer[]; workSource?: 'photo' | 'manual';
  workGrade?: WorkGrade; reviewAcknowledged: boolean;
  timings: Partial<Record<'problemRead' | 'figureDraft' | 'solve' | 'workRead' | 'grade', number>>;
  readerId?: string;
  problemPages?: ProblemPageRead[];
  graphLayout?: GraphLayout;
  workPages?: WorkPageRead[];
}
export type SessionEvent =
  | { type: 'problem_entry_photos'; photos: PhotoRef[] }
  | { type: 'work_capture_photos'; photos: PhotoRef[] }
  | { type: 'work_page'; reading: WorkPageRead }
  | { type: 'work_restore'; line: number }
  | { type: 'work_manual_page'; page: number; lines: string[] }
  | { type: 'problem_page'; reading: ProblemPageRead }
  | { type: 'problem_capture'; photos: PhotoRef[] }
  | { type: 'problem_photos'; photos: PhotoRef[] }
  | { type: 'problem_read_request' } | { type: 'problem_read_cancel' }
  | { type: 'problem_read'; outcome: ReadOutcome; ms: number }
  | { type: 'auto_solved'; outcome: ReadOutcome; ms: number }
  | { type: 'auto_task'; task: ProblemSpec['task'] }
  | { type: 'auto_failed'; reason: AutoSolveFailure }
  | { type: 'assumption_choose'; item: string; value: unknown }
  | { type: 'assumption_confirm'; item: string }
  | { type: 'assumption_confirm_all' }
  | { type: 'spec_confirmed' | 'manual_spec'; spec: ProblemSpec; graphLayout?: GraphLayout; next?: ProblemDestination }
  | { type: 'work_capture'; source: 'photo' | 'manual' }
  | { type: 'work_same_photo' }
  | { type: 'work_photos'; photos: PhotoRef[] }
  /** complete=false checkpoints a page while more pages are being read; omitted means final reading. */
  | { type: 'work_read'; lines: WorkLine[]; ms: number; complete?: boolean }
  | { type: 'work_answer'; answer: WorkAnswer }
  /** Several answers from one quick-review screen, applied together and graded once. */
  | { type: 'work_answers'; answers: WorkAnswer[] } | { type: 'manual_work'; lines: string[] }
  | { type: 'review_ack' } | { type: 'retake'; target: 'problem' | 'work' } | { type: 'reset' };
