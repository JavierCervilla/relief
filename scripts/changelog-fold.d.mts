export const UNRELEASED: string;
export function isFragment(name: string): boolean;
export function fold(changelog: string, fragments: readonly string[]): string;
export function foldRepo(root: string): number;
