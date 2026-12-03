// AI edit flow v2 (TS2-07, guide Step 10): the trimmed event log as the short ACTIVITY list the effect and overlay prompts use
// (sim: abridge-events.py:abridge, common.py:activity, activity_text).
// - Brush chunks next to each other become one "drawing": the first chunk's start to the last chunk's end. They stay apart when any
//   other event comes between them, or the pause between them is over MAX_GAP_MS.
// - board_show and the next board_hide become one range "board shown" (drawings on the board stay their own entries). A board never
//   hidden runs to the end of the video.
// - slide_change stays a single moment; any other event type is kept as it is, its name with spaces.
// - ms -> seconds, 2 decimals, half up (Python `Decimal`, ROUND_HALF_UP).
import { formatG, pyRound } from '@gitroom/nestjs-libraries/ai-video-edit/v2/py/format';

// sim: abridge-events.py:MAX_GAP_MS. The longest pause between brush chunks that still counts as the same drawing.
export const MAX_GAP_MS = 5000;

export interface AbridgeEvent {
  type: string;
  start_ms: number;
  end_ms: number;
}

// One line of the list: start s, end s, what.
export type ActivityRow = [number, number, string];

// sim: abridge-events.py:sec. `float((Decimal(ms) / 1000).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))`: whole milliseconds are
// divided exactly, so the hundredths are an integer sum (a tie rounds away from zero) and the division by 100 is correctly rounded.
// An event time is whole milliseconds (the sim never sees a fraction); a fraction is rounded half to even first.
export const secHalfUp = (ms: number): number => {
  const whole = Number.isInteger(ms) ? ms : pyRound(ms);
  const hundredths = Math.floor((Math.abs(whole) + 5) / 10);
  return (whole < 0 ? -hundredths : hundredths) / 100;
};

// sim: abridge-events.py:abridge.
export const abridge = (log: { activity_map: AbridgeEvent[]; video?: { duration_ms?: number | null } }): ActivityRow[] => {
  const events = [...log.activity_map].sort((x, y) => x.start_ms - y.start_ms || x.end_ms - y.end_ms);
  const videoEnd = log.video?.duration_ms ?? null;
  const out: [number, number, string][] = [];
  let drawing: [number, number, string] | null = null; // the drawing still open for joining
  let board: number | null = null; // start_ms of a board that is showing

  for (const e of events) {
    const t = e.type;
    const a = e.start_ms;
    const b = e.end_ms;
    if (t === 'brush') {
      if (drawing !== null && a - drawing[1] <= MAX_GAP_MS) {
        drawing[1] = Math.max(drawing[1], b);
      } else {
        drawing = [a, b, 'drawing'];
        out.push(drawing);
      }
      continue;
    }
    drawing = null; // any other event breaks the drawing
    if (t === 'board_show') {
      if (board === null) {
        board = a;
      }
    } else if (t === 'board_hide') {
      if (board !== null) {
        out.push([board, b, 'board shown']);
        board = null;
      }
    } else {
      out.push([a, b, t.split('_').join(' ')]);
    }
  }

  if (board !== null) {
    out.push([board, videoEnd !== null ? videoEnd : board, 'board shown']);
  }
  out.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  return out.map(([a, b, label]) => [secHalfUp(a), secHalfUp(b), label]);
};

// sim: common.py:activity. The rows as the sim reads them back from its ACTIVITY file: written with `{a:g}` and read again, so a time
// keeps six significant digits (a video under 10000 s is not changed by it).
export const activityRows = (log: { activity_map: AbridgeEvent[]; video?: { duration_ms?: number | null } }): ActivityRow[] =>
  abridge(log).map(([a, b, what]): ActivityRow => [Number(formatG(a)), Number(formatG(b)), what]);

// sim: common.py:activity_text. One line per row: "- 4.79 s: slide change" or "- 9.89-14.35 s: drawing".
export const activityText = (rows: ActivityRow[]): string =>
  rows.map(([a, b, what]) => (a === b ? `- ${formatG(a)} s: ${what}` : `- ${formatG(a)}-${formatG(b)} s: ${what}`)).join('\n');
