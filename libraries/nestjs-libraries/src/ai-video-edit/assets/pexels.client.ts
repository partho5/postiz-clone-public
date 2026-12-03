// AI video editing (ai.video-editing), flow v2, B-roll (guide Step 13, V4): the one call to the Pexels video search. Nothing here knows
// the planner: it searches a query and answers the videos as Pexels sent them; the choice of one is `pexelsPick` (v2/broll). The key
// (PEXELS_API_KEY) stays on the server and is never put in a message or a log.
// sim: broll.py:pexels_search.
import { Injectable } from '@nestjs/common';

// One video of a search answer, as far as the pick reads it (sim: broll.py:best_file, pexels_pick).
export interface PexelsFile {
  file_type?: string;
  width?: number | null;
  height?: number | null;
  link?: string;
}
export interface PexelsVideo {
  id?: number;
  url?: string;
  width?: number | null;
  height?: number | null;
  duration?: number | null;
  video_files?: PexelsFile[];
}

// A search that failed (a refusal, a timeout, an answer that is not one). The message names the status or the error class, never the key,
// the query or a body (the sim's RuntimeError).
export class PexelsError extends Error {}

const API = 'https://api.pexels.com/videos/search';

// How long one call may take (sim: 30 s) and what it asks for (portrait, large, 15 per page).
const CALL_TIMEOUT_MS = 30_000;

@Injectable()
export class PexelsClient {
  // The network call: the global fetch (a test sets another).
  fetchImpl: typeof fetch = (...args) => fetch(...args);

  // Whether the key is set; without it no B-roll is looked for.
  isConfigured() {
    return !!process.env.PEXELS_API_KEY;
  }

  // The videos of a search, the order Pexels gave. Throws PexelsError.
  async search(query: string): Promise<PexelsVideo[]> {
    const params = new URLSearchParams({ query, orientation: 'portrait', size: 'large', per_page: '15' });
    let response: Response;
    try {
      response = await this.fetchImpl(`${API}?${params}`, {
        method: 'GET',
        headers: { Authorization: process.env.PEXELS_API_KEY! },
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
    } catch (err) {
      throw new PexelsError(`Pexels request failed (${(err as Error).name})`);
    }
    if (!response.ok) {
      throw new PexelsError(`Pexels HTTP ${response.status}`);
    }
    let json: { videos?: unknown };
    try {
      json = await response.json();
    } catch {
      throw new PexelsError('Pexels request failed (JSONDecodeError)');
    }
    return Array.isArray(json?.videos) ? (json.videos as PexelsVideo[]) : [];
  }
}
