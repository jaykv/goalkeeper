/** Where a line of a session's record came from. It decides how far a note quoting it is trusted. */
export type Source = 'person' | 'observed' | 'claimed';

export interface Line {
  source: Source;
  label: string;
  text: string;
}

export interface Memory {
  id: string;
  /** A repository, or '*' for everywhere. */
  scope: string;
  topic: string;
  text: string;
  source: Source;
  status: 'active' | 'retired';
  evidence: { sessionId: string; quote: string }[];
  pinned?: boolean;
  /** A person wrote or changed it: dreams may question it, not change it. */
  locked?: boolean;
  history: { at: number; was: string; why: string }[];
  updatedAt: number;
}

export interface Skill {
  id: string;
  repoId: string;
  name: string;
  description: string;
  body: string;
  status: 'proposed' | 'adopted' | 'declined';
}

export interface Dream {
  id: string;
  repoId: string;
  trigger: 'compaction' | 'sessions' | 'asked';
  /** The session doing the dreaming. */
  sessionId: string;
  status: 'dreaming' | 'done' | 'failed';
  /** How many events of each session it reads. */
  covers: Record<string, number>;
  journal: string;
  changes: string[];
  /** What it proposed that the record did not bear out. */
  rejected: string[];
  insights: { title: string; detail: string }[];
  at: number;
}

export interface Settings {
  id: 'settings';
  onCompaction: boolean;
  /** Dream after this many sessions with something new; 0 never. */
  everySessions: number;
}
