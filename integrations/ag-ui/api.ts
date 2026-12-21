import type { Level } from '../ask-first/api.ts';

/** An app that may run agents here over AG-UI. */
export interface AguiApp {
  id: string;
  name: string;
  /** What it sends as `Authorization: Bearer`. */
  key: string;
  repoId: string;
  runner?: string;
  model?: string;
  /** It may only ask about the code, never change it. */
  readOnly: boolean;
  /** How often its agents stop to ask. */
  asks: Level;
  /** Whoever uses the app may answer those questions there; otherwise they wait for you here. */
  answers: boolean;
  createdAt: number;
  lastUsed?: number;
  runs: number;
}
