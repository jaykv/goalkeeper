/** One Bot's alert address. The id is the Bot's. */
export interface AlertHook {
  id: string;
  secret: string;
  /** Only alerts whose text contains this wake it, such as "checkout". Empty: every alert. */
  match?: string;
  /** The newest alert that came while it was busy; it wakes with it once free. */
  waiting?: string;
  /** Alerts that came while one was already waiting, folded into it. */
  folded: number;
  last?: { at: number; text: string; woke: boolean };
  received: number;
}
