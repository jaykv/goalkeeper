import { defineService } from '@goalkeeper/sdk/server';

export type Json = Record<string, unknown>;

/** The AG-UI activity a view travels as. */
export const ACTIVITY = 'mcp-apps';

/** Which other addresses a view may use, as its server declares them. */
export interface Csp {
  connectDomains?: string[];
  resourceDomains?: string[];
  frameDomains?: string[];
}

/** A tool's own app, opened in a session by one call of that tool. */
export interface View {
  id: string;
  sessionId: string;
  server: string;
  /** What another app names the server by; says nothing about where it is. */
  serverHash: string;
  tool: string;
  uri: string;
  input: Json;
  result: Json;
  /** The kept copy of its page, by content. */
  page: string;
  csp?: Csp;
  at: number;
  /** What it told the agent it is showing, for the next turn. */
  context?: string;
  /** Its server is reached through an agent elsewhere, by this name. */
  via?: string;
}

/** Sends one MCP request to a view's server. */
export type Reach = (view: Pick<View, 'sessionId' | 'server' | 'serverHash'>, method: string, params: Json) => Promise<Json>;

interface McpApps {
  /** Shows a view an agent elsewhere opened, whose server only that agent reaches. */
  show(sessionId: string, id: string, content: Json, via: string): Promise<void>;
  /** How views opened `via` that name reach their server. */
  through(via: string, reach: Reach): void;
  /** What a view asked, passed on by an app that shows the session elsewhere. */
  request(sessionId: string, asked: { server?: string; serverHash?: string; method: string; params: Json }): Promise<Json>;
}
export const McpAppsService = defineService<McpApps>('mcp-apps');
