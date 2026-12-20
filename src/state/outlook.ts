import { planSplitForTarget } from '../lib/pdfMath';
import { MB } from '../lib/samples';
import type { AppState, ComputedStats, EstimateCompressionResult } from '../types/pdf';
import { effectiveTextPolicy, usableCandidate } from './model';

export interface CompressOutlook {
  beforeBytes: number;
  bytes: number;
  /** True only while saving would write exactly the compared file. */
  measured: boolean;
  /** The measured file has pictures instead of text. An estimate never includes that. */
  rasterized: boolean;
  targetBytes: number | null;
  /** The target can't be met with the current settings. */
  missed: boolean;
  /** Number of files a split by page count would produce to get under the target. */
  splitParts: number;
}

/**
 * Best available answer to "how big will it get?". A measured candidate wins over the estimate, but only when the
 * job is that one untouched document; several files are saved as one PDF, so their sizes add up.
 */
export function compressOutlook(
  state: AppState, stats: ComputedStats, estimate: EstimateCompressionResult | undefined,
): CompressOutlook | null {
  if (!stats.willCompress) return null;
  const targetBytes = stats.targetLimit === null ? null : stats.targetLimit * MB;
  const measured = usableCandidate(state, stats);
  const bytes = measured?.actualAfterBytes ?? estimate?.estimatedAfterBytes;
  const beforeBytes = measured ? stats.docMap.get(measured.docId)!.sizeBytes : estimate?.beforeBytes;
  if (bytes === undefined || beforeBytes === undefined) return null;
  const over = targetBytes !== null && bytes > targetBytes;
  // The estimate never includes turning pages into pictures, so it can't say that "fit the size" will miss.
  const missed = measured ? over || !!measured.targetMissed : over && effectiveTextPolicy(state) === 'preserve';
  return {
    beforeBytes, bytes, measured: !!measured, rasterized: !!measured?.rasterized, targetBytes, missed,
    splitParts: missed ? planSplitForTarget(stats.effectivePages, bytes / MB, stats.targetLimit).fileCount : 0,
  };
}
