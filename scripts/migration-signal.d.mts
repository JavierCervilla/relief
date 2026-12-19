export type Commit = { sha: string; pr: number | null; fallbacks: string[] };
export type Streak = { streak: number; last_fallback: string | null };
export type Signal = {
  goal: number;
  functions: Record<"seguimiento" | "guardian" | "merge" | "hooks", Streak>;
  other: { sha: string; value: string }[];
  unplaced: number[];
};
export const FUNCTIONS: string[];
export const GOAL: number;
export function parseLog(text: string): Commit[];
export function signal(commits: Commit[], units: Set<number>): Signal;
export function formatSignal(result: Signal): string;
export function readMergedPrs(input: {
  url: string;
  token: string;
  repo: string;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  sleep: (ms: number) => Promise<void>;
}): Promise<Set<number>>;
export function argsOf(argv: string[]): { repo: string; ref: string; json: boolean };
