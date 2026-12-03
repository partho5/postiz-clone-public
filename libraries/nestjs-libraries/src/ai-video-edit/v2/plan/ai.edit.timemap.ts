// AI edit flow v2 (TS2-07, guide Step 8, Q6): the source <-> output time map of a plan with cuts (sim: timemap.py:TimeMap). It is the phone's
// OutputTimeline for plans with cuts and no speed segments, in whole milliseconds:
// - the source [0, source duration) is cut into the pieces that survive (cuts may overlap or run past the ends);
// - a source time inside a piece maps to its place in the output; a source time inside a cut maps to the cut point (where the next
//   surviving piece starts); past the end it maps to the output length;
// - an output time maps back to the source time shown then.
// The app card TA2-06 proves its `OutputTimeline` against `__fixtures__/timemap-vectors.json` (SRC ms in, OUT ms out; both proof runs and
// the edge cases), printed by the sim with `to-build/golden/print_plan_inputs.py timemap`.
import { pyInt, pyRound } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/format';

// One cut as cuts.json keeps it (the map reads the two times; `jump_cut` is the cut's own flag, read by the layout's idle stretches; `reason` and
// `xfade_ms` are the phone's own record of the cut, read by the plan's `structure.cuts`).
export interface TimeMapCut {
  src_start_ms: number;
  src_end_ms: number;
  jump_cut?: boolean;
  reason?: string;
  xfade_ms?: number;
}

export class TimeMap {
  readonly sourceMs: number;
  readonly cuts: [number, number][];
  readonly pieces: [number, number][];
  readonly outputMs: number;
  private readonly outStarts: number[] = [];

  // sim: TimeMap.__init__. `cuts`: [{src_start_ms, src_end_ms}] (the shape of cuts.json) or [[start, end]] pairs.
  constructor(sourceMs: number, cuts: (TimeMapCut | [number, number])[] = []) {
    this.sourceMs = pyInt(sourceMs);
    this.cuts = cuts
      .map((cut): [number, number] =>
        Array.isArray(cut) ? [pyInt(cut[0]), pyInt(cut[1])] : [pyInt(cut.src_start_ms), pyInt(cut.src_end_ms)]
      )
      .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    const edges = new Set<number>([0, this.sourceMs]);
    for (const [a, b] of this.cuts) {
      edges.add(this.clamp(a));
      edges.add(this.clamp(b));
    }
    const pieces: [number, number][] = [];
    let prev: number | null = null;
    for (const e of [...edges].sort((x, y) => x - y)) {
      if (prev !== null && e > prev && !this.insideCut(prev)) {
        const last = pieces[pieces.length - 1];
        if (last && last[1] === prev) {
          // touching pieces at one rate are one piece
          last[1] = e;
        } else {
          pieces.push([prev, e]);
        }
      }
      prev = e;
    }
    this.pieces = pieces;
    let out = 0;
    for (const [a, b] of this.pieces) {
      this.outStarts.push(out);
      out += b - a;
    }
    this.outputMs = out;
  }

  private clamp(v: number): number {
    return Math.max(0, Math.min(this.sourceMs, pyInt(v)));
  }

  private insideCut(t: number): boolean {
    return this.cuts.some(([a, b]) => a <= t && t < b);
  }

  // sim: TimeMap.__bool__. A map without cuts is no map: every time maps to itself.
  get hasCuts(): boolean {
    return this.cuts.length > 0;
  }

  // The index of the last piece that starts at or before `t`, -1 before the first.
  private pieceAtSource(t: number): number {
    let found = -1;
    for (let i = 0; i < this.pieces.length; i += 1) {
      if (this.pieces[i][0] <= t) {
        found = i;
      } else {
        break;
      }
    }
    return found;
  }

  // sim: TimeMap.s2o (OutputTimeline.sourceToOutput). Python's `round` is half to even.
  s2o(srcMs: number): number {
    if (!this.pieces.length) {
      return 0;
    }
    const t = this.clamp(pyRound(srcMs));
    const i = this.pieceAtSource(t);
    if (i < 0) {
      return this.outStarts[0];
    }
    if (t < this.pieces[i][1]) {
      return this.outStarts[i] + t - this.pieces[i][0];
    }
    if (i + 1 < this.pieces.length) {
      return this.outStarts[i + 1];
    }
    return this.outputMs;
  }

  // sim: TimeMap.o2s (OutputTimeline.outputToSource).
  o2s(outMs: number): number {
    if (!this.pieces.length) {
      return 0;
    }
    const t = pyRound(outMs);
    if (t <= 0) {
      return this.pieces[0][0];
    }
    if (t >= this.outputMs) {
      return this.pieces[this.pieces.length - 1][1];
    }
    let i = 0;
    this.outStarts.forEach((start, k) => {
      if (start <= t) i = k;
    });
    return Math.min(this.pieces[i][0] + t - this.outStarts[i], this.pieces[i][1]);
  }

  // sim: TimeMap.s2o_s / o2s_s. Seconds in, seconds out.
  s2oS(srcS: number): number {
    return this.s2o(srcS * 1000) / 1000;
  }

  o2sS(outS: number): number {
    return this.o2s(outS * 1000) / 1000;
  }

  // sim: TimeMap.is_kept.
  isKept(srcMs: number): boolean {
    const i = this.pieceAtSource(srcMs);
    return i >= 0 && srcMs < this.pieces[i][1];
  }

  // sim: TimeMap.crosses_cut. Whether the source span [a, b) loses anything to a cut.
  crossesCut(aMs: number, bMs: number): boolean {
    return this.cuts.some(([c0, c1]) => c0 < bMs && aMs < c1);
  }

  // sim: TimeMap.cut_points. [src start, src end, output ms where the jump is], in time order.
  cutPoints(): [number, number, number][] {
    return this.cuts.map(([a, b]) => [a, b, this.s2o(a)]);
  }
}
