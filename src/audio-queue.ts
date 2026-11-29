export type KeyCandidate = { root: string; mode: string; score: number };
export type KeyAnalysis = { status: string; confidence: string; reason: string; candidate: KeyCandidate | null; alternatives: KeyCandidate[]; autoRenameAllowed: boolean; audioPath: string };
export type AudioJob = { path: string; title: string; state: string; progress: number | null; analysis: KeyAnalysis | null; error: string | null };
export type AudioStatus = { running: boolean; jobs: AudioJob[] };
export type AudioRenameResult = { path: string; newPath: string | null; error: string | null };

export function reviewedKey(analysis: KeyAnalysis): string | null {
  const candidate = analysis.candidate;
  if (!candidate || analysis.status === 'inconclusive' || !['major', 'minor'].includes(candidate.mode)) return null;
  if (!/^[A-G](#|b)?$/.test(candidate.root)) return null;
  return candidate.root + (candidate.mode === 'minor' ? 'm' : 'maj');
}
