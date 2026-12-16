type Mutation = { id: string; what: string; file: string; from: string; to: string };
export const GLOBAL: string[];
export const MUTATION_LIST: string;
export function importClosure(start: string, read: (file: string) => string | undefined): string[];
export function changedSelection(input: {
  mutations: Mutation[];
  baseMutations: Mutation[];
  changed: string[];
  texts: Map<string, string>;
  read: (file: string) => string | undefined;
  baseRead?: (file: string) => string | undefined;
}): { all: boolean; ids: string[]; removed: string[] };
