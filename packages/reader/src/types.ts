import type { Graph, ProblemSpec } from '@mathtwin/core';
import type { ReadDraft } from './schema.js';
import type { GraphMetrics } from './graph-metrics.js';

export interface PreparedImage { pixels: Uint8ClampedArray; width: number; height: number; source?: string }
export type ReadIssueCode =
  | 'directed_graph' | 'too_many_vertices' | 'missing_weight' | 'nonpositive_weight'
  | 'count_mismatch' | 'unmapped_option' | 'unsupported_task' | 'unreadable_region'
  | 'missing_question' | 'needs_postprocessing' | 'invalid_spec' | 'read_failed';
export interface ReadIssue { code: ReadIssueCode; severity: 'blocking' | 'warning'; item?: string; message: string }
export interface ServerTimings { promptMs: number; predictedMs: number; promptTokens: number; predictedTokens: number }
export interface SentImageSize { originalWidth: number; originalHeight: number; width: number; height: number; maxImageSide?: number }
export interface ReadUsage {
  routingReason?: 'offline' | 'disabled' | 'no_key' | 'consent' | 'storage';
  gemini?: { model: string; calls: number; confidence: { line: number | null; source: 'token_logprobs' | 'avg_logprobs' | 'offline_h2' | 'unavailable' }[] };
  fallbackReason?: 'offline' | 'auth' | 'quota' | 'server' | 'timeout' | 'bad_response' | 'blocked' | 'logprobs_unsupported';
  passes: number; latencyMs: number; engine: string; peakMemoryMb?: number;
  serverTimings?: ServerTimings;
  sentImages?: SentImageSize[];
  finish_reason?: string[];
  lineCount?: number;
  detectionMs?: number;
  recognitionMs?: number;
  lineMs?: number[];
  /** Audit of deterministic horizontal bands used for a dense handwritten page. */
  lineStrips?: { bands: number; overlap: number; maxLongEdge: number; retriedBands: number; predictedTokens: number[] };
}
export type ReadUncertainty = NonNullable<ProblemSpec['uncertain']>[number];
export interface ReadOutcome {
  spec: ProblemSpec | null;
  graph: Graph | null;
  graphUncertain: ReadUncertainty[];
  issues: ReadIssue[];
  drafts: ReadDraft[];
  usage: ReadUsage;
}
export interface VisionReader {
  readonly engine: string;
  read(images: PreparedImage[], pass: 'edges' | 'neighbors', signal?: AbortSignal): Promise<{ draft: ReadDraft; usage: ReadUsage }>;
}
export interface TextLine {
  text: string;
  /** One probability per code point of NFC text; absent when unavailable. */
  charConf?: number[];
  struck?: boolean;
  box?: [number, number, number, number];
  conf: number;
  alternatives: string[];
  region?: 'question' | 'figure' | 'solution' | 'table';
  /** Measured token confidence in the region classification, independent of text. */
  regionConf?: number;
}
export interface TextReadOptions { continuation?: boolean }
export interface TextReader {
  readonly engine: string;
  /** Finds its own lines on the full page, so callers must not cut the page into bands for it. */
  readonly wholePage?: boolean;
  readLines(images: PreparedImage[], signal?: AbortSignal, options?: TextReadOptions): Promise<{ lines: TextLine[]; usage: ReadUsage }>;
}
export type NormalizedRead = Pick<ReadOutcome, 'spec' | 'graph' | 'graphUncertain' | 'issues'>;

export type ReadErrorType = 'weight' | 'missing_edge' | 'extra_edge' | 'loop' | 'parallel_edge'
  | 'vertex_label' | 'edge_name' | 'task' | 'question_format' | 'graph';
export interface ReadDifference {
  item: string;
  type: ReadErrorType;
  predicted: unknown;
  expected: unknown;
  tags?: ReadErrorType[];
}
export interface ReadComparison {
  graphMetrics: GraphMetrics;
  completeCorrect: boolean;
  graphCorrect: boolean;
  fullyFlagged: boolean;
  silentError: boolean;
  graphSilentError: boolean;
  coverage: { precise: number; coarse: number; none: number };
  extraFlags: number;
  differences: ReadDifference[];
  errorCounts: Partial<Record<ReadErrorType, number>>;
}
