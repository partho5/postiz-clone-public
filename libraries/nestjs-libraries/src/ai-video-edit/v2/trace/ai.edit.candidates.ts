// Diagnosis trace (TSD-03): the candidates log of a choice point. At each place the edit chooses (a sound file for a moment, the music shortlist,
// ...) it writes down every option it looked at, picked or not, the short reason code each one lost and the numbers that decided it, so an edit
// can be read back afterwards. It only WRITES DOWN what happened: nothing reads it back into a pick. It goes to the trace only, never into a stage
// row. Collecting never throws into the job: a row that cannot be built or copied is left out.

// One option looked at. `reason` is a short snake_case code (why it lost, or `lower_score` / `random_tie` for one that fit but was not drawn);
// `detail` holds the numbers that decided it (overlap seconds, mood, level, ...).
export interface Candidate {
  id: string;
  ok: boolean;
  reason?: string;
  score?: number;
  detail?: Record<string, unknown>;
}

// One decision: where (`point`), about what (`subject`), the winner (or null) and every option looked at.
export interface CandidatesRow {
  point: string;
  subject: Record<string, unknown>;
  picked: string | null;
  candidates: Candidate[];
  note?: string;
}

export class CandidatesLog {
  readonly rows: CandidatesRow[] = [];

  // Adds a row, or the row a function builds (so building it cannot throw into the caller either; a function may give null: nothing to write). The
  // row is copied as plain JSON at once, so later changes to the objects it names never change what was written. Never throws.
  add(row: CandidatesRow | (() => CandidatesRow | null)): void {
    try {
      const built = typeof row === 'function' ? row() : row;
      if (!built || typeof built !== 'object') {
        return;
      }
      this.rows.push(JSON.parse(JSON.stringify(built)) as CandidatesRow);
    } catch {
      // a diagnosis row is never worth a failed edit
    }
  }
}
