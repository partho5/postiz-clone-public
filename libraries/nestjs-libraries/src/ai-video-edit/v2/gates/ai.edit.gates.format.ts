// AI edit flow v2 (TS2-15, guide Step 25): what the gates print is the sim's text, so a line is padded and rounded as Python does. Pure code.
import { reprFloat } from '../py/format';

// What a gate answers: the lines the sim prints (for the trace and the developer), and the reasons it fails (empty: it passes).
export interface GateReport {
  lines: string[];
  fails: string[];
  ok: boolean;
}

// Python `len` and slicing count code points, not UTF-16 units: a title in any script is cut and padded as the sim does.
const points = (text: string) => Array.from(text);
export const cut = (text: string, size: number): string => points(text).slice(0, size).join('');
export const padLeft = (text: string, width: number): string => ' '.repeat(Math.max(0, width - points(text).length)) + text;
export const padRight = (text: string, width: number): string => text + ' '.repeat(Math.max(0, width - points(text).length));

// Python `str(x)` of a value of a plan or placement file: a number is a float there (`repr`), `None` for nothing.
export const str = (value: unknown): string => {
  if (value === null || value === undefined) {
    return 'None';
  }
  return typeof value === 'number' ? reprFloat(value) : String(value);
};
