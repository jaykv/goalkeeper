import type { FailureKind } from './api.ts';

const PATTERNS: [FailureKind, RegExp][] = [
  ['rate-limit', /\b429\b|\b529\b|rate.?limit|too many requests|overloaded|quota|capacity|throttl/i],
  ['context', /context.?(length|window)|maximum context|too many tokens|prompt is too long|input is too long|token limit/i],
  ['timeout', /timed? ?out|timeout|ETIMEDOUT|deadline exceeded/i],
  ['auth', /\b40[13]\b|unauthori[sz]ed|forbidden|invalid.{0,10}(api.?)?key|authenticat|credit balance|billing|payment required|not logged in|sign in/i],
  ['content', /content.?(policy|filter|management)|safety (system|filter)|flagged/i],
  ['server', /\b50[0-9]\b|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EPIPE|socket hang up|fetch failed|network|bad gateway|service unavailable|internal server error|could not reach|no longer configured|unavailable|exited with/i],
];

export const classify = (error: string): FailureKind => PATTERNS.find(([, pattern]) => pattern.test(error))?.[0] ?? 'other';

/** How long the provider asked to be left alone, in milliseconds, where the message says. */
export function retryAfter(error: string): number | undefined {
  const match = /retry[- ]after\D{0,4}(\d+(?:\.\d+)?)\s*(ms|s|seconds?)?/i.exec(error) ?? /try again in (\d+(?:\.\d+)?)\s*(ms|s|seconds?|m|minutes?)/i.exec(error);
  if (!match) return undefined;
  const n = Number(match[1]);
  const unit = match[2]?.toLowerCase() ?? 's';
  return Math.round(unit === 'ms' ? n : unit.startsWith('m') ? n * 60_000 : n * 1000);
}

/** 2s, 4s, 8s… up to 30s: the first retry is quick, later ones leave room. */
export const backoff = (retry: number) => Math.min(30_000, 2000 * 2 ** retry);
