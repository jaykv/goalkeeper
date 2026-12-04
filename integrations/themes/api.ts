import { defineService } from "@goalkeeper/sdk/server";
import type { Theme } from "./theme.ts";

export interface Themes {
  /** The theme in use. */
  active(): Theme & { builtin: boolean };
  /**
   * Checks and keeps a theme, and puts it in use. With the id of one of your own it is changed in
   * place; a built-in one is never overwritten, so changing it makes your own.
   */
  save(theme: unknown, id?: string): Theme;
}

export const ThemesService = defineService<Themes>("themes");
