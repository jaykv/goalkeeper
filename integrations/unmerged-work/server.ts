import type { ServerSetup } from '@goalkeeper/sdk/server';
import { GatesService, summary } from '../gates/api.ts';
import { InboxService } from '../needs-you/api.ts';
import { MergeHook, ReposService } from '../repos/api.ts';
import { lastReply, SessionsService } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { WorkflowsService } from '../workflows/api.ts';
import { unreviewed } from './find.ts';

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const repos = ctx.use(ReposService);
  const inbox = ctx.use(InboxService);
  // The head each clone had when it was merged, so merged work is not raised again after a restart.
  const merged = ctx.use(StoreService).collection<{ id: string; head: string }>('unmerged-work.merged');
  const minutes = Number(process.env.GOALKEEPER_UNMERGED_AFTER_MINUTES ?? 30);
  const afterMs = (Number.isFinite(minutes) && minutes >= 0 ? minutes : 30) * 60_000;

  ctx.after(MergeHook, ({ workdir }) => {
    try {
      merged.put({ id: workdir, head: repos.head(workdir) });
    } catch {}
  });

  const workflows = ctx.optional(WorkflowsService);
  const rules = (now: number) => {
    const owned = new Set(workflows?.runs().flatMap(r => [r.sessionId, ...r.sessionIds].filter((id): id is string => !!id)) ?? []);
    return {
      now,
      afterMs,
      ownedElsewhere: (id: string) => owned.has(id),
      mergedHead: (workdir: string) => merged.get(workdir)?.head,
      head: (workdir: string) => {
        try {
          return repos.head(workdir);
        } catch {
          return '';
        }
      },
    };
  };

  // For the session page: whether this session's changes will come to Needs you, and when.
  ctx.route('GET', '/unmerged-work/:id', ({ params }) => {
    const s = sessions.get(params.id!);
    const decisions = inbox.list();
    const waiting = decisions.find(d => d.sessionId === s.id && d.kind === 'approve' && d.status === 'open');
    if (waiting) return { waiting: waiting.id };
    const at = s.updatedAt + afterMs;
    return unreviewed([s], decisions, rules(at)).length ? { at } : {};
  });

  // Your own session's change runs through the repository's gates too, so the card says what a
  // command found before you merge. It is not held back: you started it, so the call is yours.
  const gates = ctx.optional(GatesService);
  const checking = new Set<string>();
  const raise = async (s: (typeof due)[number]) => {
    const changed = repos.changed(s.workdir, s.baseSha);
    const own = gates?.list(s.repoId) ?? [];
    let found: string | undefined;
    if (own.length) {
      try {
        found = summary(await gates!.run(s.repoId, s.workdir), 0);
      } catch (error) {
        found = `could not run: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    inbox.add({
      kind: 'approve',
      title: `Review: ${s.title}`,
      detail: lastReply(sessions.events(s.id)).slice(0, 1200),
      sessionId: s.id,
      evidence: [
        { label: 'Change', value: `${changed.length} ${changed.length === 1 ? 'file' : 'files'} on ${s.branch}` },
        ...(gates ? [{ label: 'Gates', value: found ?? 'none set for this repository' }] : []),
        { label: 'Why now', value: `You started it; it has waited ${Math.round((Date.now() - s.updatedAt) / 60_000)} minutes unmerged` },
      ],
      action: { type: repos.get(s.repoId).url ? 'push' : 'merge', payload: { repoId: s.repoId, workdir: s.workdir, branch: s.branch } },
    });
  };
  let due: ReturnType<typeof unreviewed> = [];
  const check = () => {
    due = unreviewed(sessions.list(), inbox.list(), rules(Date.now()));
    for (const s of due) {
      if (checking.has(s.id)) continue;
      checking.add(s.id);
      void raise(s).finally(() => checking.delete(s.id));
    }
  };
  const timer = setInterval(check, 60_000);
  ctx.onDispose(() => clearInterval(timer));
};

export default setup;
