/** How a view's page is sealed: what the browser is told it may load, by what its server declared. */
import type { Csp } from './api.ts';

/** Only addresses, so that nothing a server declares can add a rule of its own. */
const only = (listed: unknown) => (Array.isArray(listed) ? listed : []).filter((d): d is string => typeof d === 'string' && /^(https|wss):\/\/(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d+)?$/i.test(d));

export function policy(csp: Csp = {}): string {
  const from = only(csp.resourceDomains).join(' ');
  return [
    "default-src 'none'",
    `script-src 'unsafe-inline' blob: ${from}`,
    `style-src 'unsafe-inline' ${from}`,
    `img-src data: blob: ${from}`,
    `font-src data: ${from}`,
    `media-src data: blob: ${from}`,
    `connect-src ${only(csp.connectDomains).join(' ') || "'none'"}`,
    `frame-src ${only(csp.frameDomains).join(' ') || "'none'"}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ]
    .map(rule => rule.trim())
    .join('; ');
}

/** The rules come before anything of the page's own, so they hold for all of it. It is as dark or light as the chat around it. */
export const sealed = (html: string, csp?: Csp) => `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy(csp)}"><meta name="color-scheme" content="light dark">${html}`;

/** Where it says it may reach, for the person to see. */
export const reaches = (csp: Csp = {}) => [...new Set([...only(csp.connectDomains), ...only(csp.resourceDomains), ...only(csp.frameDomains)].map(d => d.replace(/^\w+:\/\//, '')))];
