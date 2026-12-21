/** An agent somewhere else that a session can run on. */
export interface RemoteAgent {
  id: string;
  name: string;
  /** Where its runs are posted. */
  url: string;
  /** Sent as `Authorization: Bearer`; kept here, never sent to the page. */
  token?: string;
  /** It gets tools that read and change the session's copy of the repository and run commands in its sandbox. */
  files: boolean;
}
