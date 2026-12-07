import type { ServerSetup } from '@goalkeeper/sdk/server';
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

  const check = () => {
    const due = unreviewed(sessions.list(), inbox.list(), rules(Date.now()));
    for (const s of due) {
      const changed = repos.changed(s.workdir, s.baseSha);
      inbox.add({
        kind: 'approve',
        title: `Review: ${s.title}`,
        detail: lastReply(sessions.events(s.id)).slice(0, 1200),
        sessionId: s.id,
        evidence: [
          { label: 'Change', value: `${changed.length} ${changed.length === 1 ? 'file' : 'files'} on ${s.branch}` },
          { label: 'Why now', value: `You started it; it has waited ${Math.round((Date.now() - s.updatedAt) / 60_000)} minutes unmerged` },
        ],
        action: { type: repos.get(s.repoId).url ? 'push' : 'merge', payload: { repoId: s.repoId, workdir: s.workdir, branch: s.branch } },
      });
    }
  };
  const timer = setInterval(check, 60_000);
  ctx.onDispose(() => clearInterval(timer));
};

export default setup;
