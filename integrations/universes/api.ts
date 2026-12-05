import { defineHook } from '@goalkeeper/sdk/hooks';

/** Before: a record is about to leave as a share code. A mod may scrub it; throwing stops it leaving. */
export const ShareHook = defineHook<{ collection: string; item: Record<string, any> }>('share.make');
