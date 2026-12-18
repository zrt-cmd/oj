// Only the active exercise supplies evidence. Source text stays in the editor unless selected.
export type PracticeEvent = { kind: 'edit' | 'run' | 'submit'; time: string; version: string };
export type EditorEvidence = { language?: string; assignment?: number; code_revision?: string; events?: PracticeEvent[]; run?: string };
type RunContext = 'none' | 'current' | 'last';
type Reader = (runContext: RunContext) => Promise<EditorEvidence>;
let current: { problem: number; read: Reader } | null = null;

export function exposeEditor(problem: number, read: Reader) {
  const entry = { problem, read };
  current = entry;
  return () => { if (current === entry) current = null; };
}

export async function editorEvidence(problem?: number, runContext: RunContext = 'none'): Promise<EditorEvidence> {
  const entry = current;
  if (!entry || entry.problem !== problem) return {};
  const value = await entry.read(runContext);
  return current === entry ? value : {};
}

export async function sourceRevision(source: string) {
  if (!window.crypto?.subtle) return undefined;
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}
