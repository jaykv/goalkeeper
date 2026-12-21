import { defineService } from '@goalkeeper/sdk/server';

interface Panels {
  /**
   * Draws in a session's chat what an agent elsewhere described, as an AG-UI activity: an A2UI surface or
   * another goalkeeper's panel. False when it is neither. Throws when it is one and does not fit.
   */
  draw(sessionId: string, id: string, type: string, content: Record<string, unknown>): boolean;
}
export const PanelsService = defineService<Panels>('panels');

/** The screen catalog other integrations draw with and describe to agents. */
export { checked, guide, patched, SCREEN_ID } from './catalog.ts';
