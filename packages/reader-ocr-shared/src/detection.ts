import type { Box, HandwrittenLineOptions, LineMergeOptions, OrtTensor, RotatedTextLine } from './types.js';
import { OcrError } from './errors.js';

/** Axis-aligned DB approximation: component foreground score, rectangular unclip. */
export function detectBoxes(tensor: OrtTensor, imageWidth: number, imageHeight: number, options: LineMergeOptions = {}): Box[] {
  const [batch, channel, height, width] = tensor.dims;
  if (tensor.type !== 'float32' || !(tensor.data instanceof Float32Array) || tensor.dims.length !== 4 || batch !== 1 || channel !== 1
    || !width || !height || tensor.data.length !== width * height) throw new OcrError('invalid_output');
  const probabilities = tensor.data;
  const mask = new Uint8Array(width * height);
  // RapidOCR's optional 2x2 dilation, default enabled in 3.9.2.
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const score = probabilities[y * width + x]!;
    if (!Number.isFinite(score) || score < 0 || score > 1) throw new OcrError('invalid_output');
    if (score > 0.3) for (let dy = 0; dy < 2 && y + dy < height; dy++) for (let dx = 0; dx < 2 && x + dx < width; dx++) mask[(y + dy) * width + x + dx] = 1;
  }
  const queue = new Int32Array(width * height);
  const boxes: Box[] = [];
  const referenceBoxes: Box[] = [];
  let candidates = 0;
  for (let index = 0; index < mask.length; index++) {
    if (!mask[index]) continue;
    let head = 0, tail = 1, left = width, right = 0, top = height, bottom = 0, score = 0, foregroundCount = 0;
    queue[0] = index; mask[index] = 0;
    while (head < tail) {
      const current = queue[head++]!, x = current % width, y = Math.floor(current / width);
      // Dilation connects fragments, but its added background must not lower the text score.
      if (probabilities[current]! > 0.3) { score += probabilities[current]!; foregroundCount++; }
      left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, next = ny * width + nx;
        if (nx >= 0 && nx < width && ny >= 0 && ny < height && mask[next]) { mask[next] = 0; queue[tail++] = next; }
      }
    }
    if (++candidates > 1000) throw new OcrError('invalid_output'); // Never silently omit a dense page.
    const w = right - left, h = bottom - top;
    if (Math.min(w, h) < 3) continue;
    if (!foregroundCount || score / foregroundCount < 0.5) continue;
    const distance = w * h * 2 / (2 * (w + h)); // area * unclip(2.0) / perimeter
    const box: Box = [Math.max(0, (left - distance) / width * imageWidth), Math.max(0, (top - distance) / height * imageHeight),
      Math.min(imageWidth, (right + distance) / width * imageWidth), Math.min(imageHeight, (bottom + distance) / height * imageHeight)];
    if (Math.min(box[2] - box[0], box[3] - box[1]) >= 5) {
      boxes.push(box);
      referenceBoxes.push([left / width * imageWidth, top / height * imageHeight, right / width * imageWidth, bottom / height * imageHeight]);
    }
  }
  return mergeReadingLines(boxes, { ...options, referenceBoxes });
}

/** Compare original components, never an expanded/merged union, when deciding row membership. */
export function mergeReadingLines(boxes: readonly Box[], options: LineMergeOptions & { referenceBoxes?: readonly Box[] } = {}): Box[] {
  const references = options.referenceBoxes ?? boxes;
  const maxGap = options.maxHorizontalGapRatio ?? 2.5;
  if (references.length !== boxes.length || !Number.isFinite(maxGap) || maxGap < 0) throw new OcrError('invalid_output');
  const sorted = boxes.map((box, i) => ({ box, core: references[i]! })).sort((a, b) => a.core[1] - b.core[1] || a.core[0] - b.core[0]);
  const sameRow = (a: Box, b: Box): boolean => Math.min(a[3], b[3]) - Math.max(a[1], b[1]) >= 0.5 * Math.min(a[3] - a[1], b[3] - b[1]);
  const rows: (typeof sorted)[] = [];
  for (const entry of sorted) {
    // Pairwise agreement prevents a tall/shifted component from bridging two text rows.
    const row = rows.find((members) => members.every((member) => sameRow(member.core, entry.core)));
    if (row) row.push(entry); else rows.push([entry]);
  }
  const merged: Box[] = [];
  for (const row of rows) {
    row.sort((a, b) => a.core[0] - b.core[0] || a.core[1] - b.core[1]);
    let current: Box | undefined;
    let previous: Box | undefined;
    for (const { box, core } of row) {
      const gap = previous ? Math.max(0, core[0] - previous[2]) : Infinity;
      const lineHeight = previous ? Math.min(core[3] - core[1], previous[3] - previous[1]) : 0;
      if (current && gap <= maxGap * lineHeight) {
        current[0] = Math.min(current[0], box[0]); current[1] = Math.min(current[1], box[1]);
        current[2] = Math.max(current[2], box[2]); current[3] = Math.max(current[3], box[3]);
      } else { current = [...box]; merged.push(current); }
      previous = core;
    }
  }
  return merged;
}

/**
 * Connected detector components converted to line-oriented, rotated rectangles.
 * This deliberately does not share the legacy C detector post-processing: C's
 * axis-aligned boxes remain an independently pinned ABI.
 */
export function detectTextLines(tensor: OrtTensor, imageWidth: number, imageHeight: number, options: HandwrittenLineOptions = {}): RotatedTextLine[] {
  const [batch, channel, height, width] = tensor.dims;
  const threshold = options.threshold ?? .3, gapRatio = options.gap ?? 2.5, ratio = options.ratio ?? 1.8;
  if (tensor.type !== 'float32' || !(tensor.data instanceof Float32Array) || tensor.dims.length !== 4 || batch !== 1 || channel !== 1
    || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width === undefined || height === undefined || width < 1 || height < 1 || tensor.data.length !== width * height
    || !Number.isFinite(threshold) || threshold < 0 || threshold > 1 || !Number.isFinite(gapRatio) || gapRatio < 0 || !Number.isFinite(ratio) || ratio < 0) throw new OcrError('invalid_output');
  const mapWidth = width!, mapHeight = height!;
  const values = tensor.data, seen = new Uint8Array(values.length), sx = imageWidth / mapWidth, sy = imageHeight / mapHeight;
  type Point = readonly [number, number]; type Component = { points: Point[]; mx: number; my: number; angle: number; elongation: number };
  const components: Component[] = [];
  for (let first = 0; first < values.length; first++) {
    const firstValue = values[first]!;
    if (!Number.isFinite(firstValue) || firstValue < 0 || firstValue > 1) throw new OcrError('invalid_output');
    if (seen[first] || firstValue <= threshold) continue;
    const queue = [first]; seen[first] = 1; const points: Point[] = []; let score = 0;
    for (let cursor = 0; cursor < queue.length; cursor++) {
      const current = queue[cursor]!, x = current % mapWidth, y = Math.floor(current / mapWidth), value = values[current]!;
      points.push([(x + .5) * sx, (y + .5) * sy]); score += value;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || nx >= mapWidth || ny < 0 || ny >= mapHeight) continue;
        const next = ny * mapWidth + nx, nextValue = values[next]!;
        if (!Number.isFinite(nextValue) || nextValue < 0 || nextValue > 1) throw new OcrError('invalid_output');
        if (!seen[next] && nextValue > threshold) { seen[next] = 1; queue.push(next); }
      }
    }
    if (points.length < 12 || score / points.length < .5) continue;
    let mx = 0, my = 0; for (const [x, y] of points) { mx += x; my += y; } mx /= points.length; my /= points.length;
    let a = 0, b = 0, c = 0; for (const [x, y] of points) { a += (x - mx) ** 2; b += (x - mx) * (y - my); c += (y - my) ** 2; }
    const high = (a + c) / 2 + Math.hypot((a - c) / 2, b), low = Math.max(1e-6, (a + c) / 2 - Math.hypot((a - c) / 2, b));
    components.push({ points, mx, my, angle: .5 * Math.atan2(2 * b, a - c), elongation: Math.sqrt(high / low) });
  }
  const longAngles = components.filter((item) => item.elongation > 5 && Math.abs(item.angle) < .5).map((item) => item.angle).sort((a, b) => a - b);
  const median = longAngles.length ? longAngles[Math.floor(longAngles.length / 2)]! : 0;
  const angleFor = (component: Component): number => {
    if (component.elongation > 5 && Math.abs(component.angle) < .5) return component.angle;
    let result = median, distance = Infinity;
    for (const other of components) if (other !== component && other.elongation > 5 && Math.abs(other.angle) < .5) {
      const candidate = Math.abs(other.my - component.my) + .2 * Math.abs(other.mx - component.mx);
      if (candidate < distance) { distance = candidate; result = other.angle; }
    }
    return result;
  };
  type Rectangle = { angle: number; left: number; right: number; top: number; bottom: number; points: Point[] };
  const frame = (points: Point[], angle: number): Rectangle => {
    const ux = Math.cos(angle), uy = Math.sin(angle); let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (const [x, y] of points) { const horizontal = x * ux + y * uy, vertical = -x * uy + y * ux; left = Math.min(left, horizontal); right = Math.max(right, horizontal); top = Math.min(top, vertical); bottom = Math.max(bottom, vertical); }
    return { angle, left, right, top, bottom, points };
  };
  const rows = components.map((component) => frame(component.points, angleFor(component)));
  for (let changed = true; changed;) {
    changed = false;
    outer: for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
      const first = rows[i]!, second = rows[j]!, primary = first.right - first.left >= second.right - second.left ? first : second, other = primary === first ? second : first, projected = frame(other.points, primary.angle);
      const overlap = Math.min(primary.bottom, projected.bottom) - Math.max(primary.top, projected.top), heightMin = Math.min(primary.bottom - primary.top, projected.bottom - projected.top);
      const horizontalGap = Math.max(primary.left, projected.left) - Math.min(primary.right, projected.right);
      if (overlap >= .6 * heightMin && Math.max(primary.bottom - primary.top, projected.bottom - projected.top) < 2 * heightMin && horizontalGap <= gapRatio * heightMin) {
        rows[i] = frame([...primary.points, ...other.points], primary.angle); rows.splice(j, 1); changed = true; break outer;
      }
    }
  }
  return rows.map((row) => {
    const lineWidth = row.right - row.left, lineHeight = row.bottom - row.top, padding = lineWidth * lineHeight * ratio / (2 * (lineWidth + lineHeight));
    return { left: row.left - padding, right: row.right + padding, top: row.top - padding, bottom: row.bottom + padding, angle: row.angle };
  }).filter((row) => row.bottom - row.top > 6).sort((a, b) => (a.top + a.bottom) / 2 - (b.top + b.bottom) / 2 || a.left - b.left);
}
