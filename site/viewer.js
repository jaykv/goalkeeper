/**
 * The public page for one shared Bot or workflow. It runs anywhere static files are served (GitHub
 * Pages by default) and talks to no server: the thing shared is in the link after the #, which
 * browsers never send anywhere. It reads the code, shows it whole, and hands it to the visitor's own
 * goalkeeper, whose /share page checks it again and asks before anything runs.
 *
 * Everything shown is written as text, never as markup: whoever made the code chose every word in it.
 */

export const CODE = /gk1\.([a-z][a-z0-9-]*)\.([A-Za-z0-9_-]+)/;
export const SHARE_FORMAT = 'goalkeeper.share/1';
const MAX_BYTES = 200_000;
export const DEFAULT_ADDRESS = 'http://localhost:4300';
const ADDRESS_KEY = 'goalkeeper.address';

const NAMES = { bots: 'Bot', workflows: 'workflow' };

export class ShareError extends Error {}

function fromBase64url(text) {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}

async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new ShareError('This code is too large to be a Bot or workflow');
    }
    parts.push(value);
  }
  return new TextDecoder().decode(await new Blob(parts).arrayBuffer());
}

/** Finds a code in whatever was pasted (a link, a sentence) and reads it. */
export async function decodeShared(text) {
  const found = CODE.exec(String(text ?? ''));
  if (!found) throw new ShareError('There is no share code here. A code starts with gk1.');
  let shared;
  try {
    shared = JSON.parse(await gunzip(fromBase64url(found[2])));
  } catch (error) {
    if (error instanceof ShareError) throw error;
    throw new ShareError('The code is incomplete or damaged: ask for the whole link again.');
  }
  if (shared?.format !== SHARE_FORMAT || shared.kind !== found[1] || !shared.item || typeof shared.item !== 'object' || Array.isArray(shared.item)) {
    throw new ShareError('This was made by a newer goalkeeper than this page can read.');
  }
  return { code: found[0], kind: shared.kind, item: shared.item };
}

export function every(minutes) {
  const units = [[10_080, 'week'], [1440, 'day'], [60, 'hour']];
  for (const [size, unit] of units) {
    if (minutes >= size && minutes % size === 0) return minutes === size ? `every ${unit}` : `every ${minutes / size} ${unit}s`;
  }
  return minutes >= 120 ? `every ${Math.round(minutes / 60)} hours` : `every ${minutes} min`;
}

const STEP = {
  agent: 'an agent works',
  check: 'a check runs',
  run: 'a command runs',
  http: 'a web request',
  approval: 'you approve',
  report: 'a report',
  branch: 'chooses a path',
  repeat: 'repeats',
  parallel: 'side by side',
  set: 'remembers a value',
  action: 'an action',
};

export function triggerText(t) {
  if (t?.kind === 'schedule') return `Runs ${every(t.everyMinutes)}`;
  if (t?.kind === 'event') return `Runs when: ${t.event}${t.match ? ` (${t.match})` : ''}`;
  return 'Runs when you start it';
}

/** One step as plain facts, nested the way it runs. */
function step(s) {
  const children =
    s.kind === 'branch'
      ? [...(s.then ?? []), ...(s.else ?? [])]
      : s.kind === 'repeat'
        ? (s.steps ?? [])
        : s.kind === 'parallel'
          ? (s.branches ?? []).flat()
          : [];
  return {
    title: String(s.title ?? s.id ?? s.kind ?? 'Step'),
    kind: STEP[s.kind] ?? String(s.kind ?? ''),
    command: s.command ?? s.measure?.command ?? undefined,
    url: s.kind === 'http' ? `${s.method ?? 'GET'} ${s.url ?? ''}` : undefined,
    prompt: s.prompt ?? s.text ?? undefined,
    steps: children.map(step),
  };
}

/** Every command it would run on the machine it is added to: shown up front, never hidden. */
function commandsIn(steps, out = []) {
  for (const s of steps ?? []) {
    if (s.command) out.push(s.command);
    if (s.measure?.command) out.push(s.measure.command);
    commandsIn(s.then, out);
    commandsIn(s.else, out);
    commandsIn(s.steps, out);
    for (const b of s.branches ?? []) commandsIn(b, out);
  }
  return out;
}

/** What the page shows, as data: kept apart from the DOM so it can be checked without a browser. */
export function describe({ kind, item }) {
  const label = NAMES[kind] ?? kind;
  const view = { label, name: String(item.name || `Untitled ${label}`), lines: [], facts: [], steps: [], runs: [], notes: [] };
  const line = (title, value) => value && view.lines.push({ title, text: String(value) });
  if (kind === 'bots') {
    line('Goal', item.goal);
    line('How it knows it is working', item.measure);
    line('It may', item.may);
    line('It asks first before', item.askFirst);
    view.facts.push(item.intervalMinutes ? `Wakes ${every(item.intervalMinutes)}` : 'Wakes when asked');
    if (item.investigators) view.facts.push(`${item.investigators} investigators`);
    if (item.runner) view.facts.push(`Made for ${item.runner}${item.model ? ` (${item.model})` : ''}`);
    if (item.metric?.command) view.runs.push(item.metric.command);
  } else if (kind === 'workflows') {
    line('What it does', item.description);
    view.facts.push(triggerText(item.trigger));
    view.facts.push(`${(item.steps ?? []).length} steps`);
    view.steps = (item.steps ?? []).map(step);
    view.runs = commandsIn(item.steps);
  } else {
    view.lines.push({ title: 'As shared', text: JSON.stringify(item, null, 2), raw: true });
  }
  view.runs = [...new Set(view.runs)];
  view.notes.push('Secrets were blanked and its memory and history stayed with whoever shared it.');
  if (view.runs.length) view.notes.push('What it runs arrives switched off in your goalkeeper unless you tick it.');
  return view;
}

/** A goalkeeper address someone typed, made safe to link to; undefined if it is not one. */
export function normalizeAddress(text) {
  let value = String(text ?? '').trim();
  if (!value) return undefined;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `${/^(localhost|127\.|\[?::1)/.test(value) ? 'http' : 'https'}://${value}`;
  let url;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
  return `${url.origin}${url.pathname.replace(/\/(share\/?)?$/, '')}`;
}

/** Their own goalkeeper's paste page, carrying the code where its server never sees it. */
export function openLink(address, code) {
  const base = normalizeAddress(address);
  return base && `${base}/share#${code}`;
}

// ---------------------------------------------------------------------------------------------------
// The page itself.

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== undefined && c !== null && c !== false) node.append(typeof c === 'string' ? document.createTextNode(c) : c);
  return node;
}

/** Text with `backticked` parts as code, still as text nodes only. */
export function inline(text) {
  const parts = String(text).split(/`([^`\n]+)`/);
  return parts.map((part, i) => (i % 2 ? el('code', { class: 'tick' }, part) : part)).filter(p => p !== '');
}

function stepList(steps, nested = false) {
  return el(
    'ol',
    { class: nested ? 'steps nested' : 'steps' },
    steps.map(s =>
      el(
        'li',
        {},
        el('span', { class: 'step-title' }, s.title),
        s.kind && el('span', { class: 'muted' }, ` · ${s.kind}`),
        s.command && el('code', { class: 'cmd' }, s.command),
        s.url && el('code', { class: 'cmd' }, s.url),
        s.prompt && el('details', {}, el('summary', {}, 'What it is told'), el('p', { class: 'prompt' }, inline(s.prompt))),
        s.steps.length > 0 && stepList(s.steps, true),
      ),
    ),
  );
}

async function copy(button, text) {
  const was = button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch {
    button.textContent = 'Select and copy it below';
  }
  setTimeout(() => (button.textContent = was), 1500);
}

function savedAddress() {
  try {
    return localStorage.getItem(ADDRESS_KEY) || '';
  } catch {
    return '';
  }
}

function remember(address) {
  try {
    localStorage.setItem(ADDRESS_KEY, address);
  } catch {}
}

function openPanel(code, label) {
  const input = el('input', { id: 'address', type: 'url', inputmode: 'url', autocomplete: 'url', placeholder: DEFAULT_ADDRESS, value: savedAddress() });
  const problem = el('p', { class: 'problem', role: 'alert' });
  const go = () => {
    const link = openLink(input.value || DEFAULT_ADDRESS, code);
    if (!link) {
      problem.textContent = 'That is not a web address. It looks like http://localhost:4300 or https://goalkeeper.example.com';
      return;
    }
    remember(normalizeAddress(input.value || DEFAULT_ADDRESS));
    location.href = link;
  };
  input.addEventListener('keydown', e => e.key === 'Enter' && go());
  return el(
    'section',
    { class: 'card open' },
    el('h2', {}, `Add this ${label} to your goalkeeper`),
    el('label', { for: 'address' }, 'Your goalkeeper’s address'),
    el('div', { class: 'row' }, input, el('button', { class: 'primary', onclick: go }, 'Open in my goalkeeper')),
    problem,
    el('p', { class: 'muted small' }, 'Remembered on this device only. Your goalkeeper shows it in full again and asks before anything is added.'),
  );
}

function render(root, shared) {
  const view = describe(shared);
  document.title = `${view.name} · shared ${view.label}`;
  const codeBox = el('textarea', { readonly: true, 'aria-label': 'Share code', class: 'code', onfocus: e => e.currentTarget.select() });
  codeBox.value = shared.code;
  const copyCode = el('button', { onclick: () => copy(copyCode, shared.code) }, 'Copy code');
  const copyLink = el('button', { onclick: () => copy(copyLink, location.href) }, 'Copy link');
  root.replaceChildren(
    el(
      'article',
      { class: 'card', 'data-testid': 'shared' },
      el('p', { class: 'kicker' }, `Shared ${view.label}`),
      el('h1', {}, view.name),
      view.facts.length > 0 && el('p', { class: 'facts' }, view.facts.map(f => el('span', { class: 'chip' }, f))),
      view.lines.map(l => el('div', { class: 'line' }, el('h3', {}, l.title), l.raw ? el('pre', {}, l.text) : el('p', {}, inline(l.text)))),
      view.steps.length > 0 && el('div', { class: 'line' }, el('h3', {}, 'Steps'), stepList(view.steps)),
      view.runs.length > 0 &&
        el('div', { class: 'runs' }, el('h3', {}, 'Runs on your machine'), view.runs.map(r => el('code', { class: 'cmd' }, r))),
      el('ul', { class: 'notes' }, view.notes.map(n => el('li', {}, n))),
    ),
    openPanel(shared.code, view.label),
    el(
      'section',
      { class: 'card' },
      el('h2', {}, 'Or paste it yourself'),
      el('p', { class: 'muted small' }, 'In goalkeeper, press Ctrl/Cmd+K and choose “Add a shared Bot or workflow”, then paste the code.'),
      codeBox,
      el('div', { class: 'row' }, copyCode, copyLink),
    ),
  );
}

function renderPaste(root, problem) {
  const box = el('textarea', { class: 'code', 'aria-label': 'Share link or code', placeholder: 'https://…#gk1.bots.…  or  gk1.bots.…' });
  const show = () => {
    const found = CODE.exec(box.value);
    if (found) location.hash = found[0];
  };
  box.addEventListener('input', show);
  root.replaceChildren(
    el(
      'section',
      { class: 'card' },
      el('h1', {}, 'See a shared Bot or workflow'),
      el('p', { class: 'muted' }, 'Someone sent you a goalkeeper link or code? Paste it here to see exactly what it is. Nothing is uploaded: this page reads it right here.'),
      problem && el('p', { class: 'problem', role: 'alert' }, problem),
      box,
    ),
  );
}

export async function boot(root = document.getElementById('app')) {
  const show = async () => {
    const text = decodeURIComponent(location.hash.slice(1)) || new URLSearchParams(location.search).get('code') || '';
    if (!text) return renderPaste(root);
    try {
      render(root, await decodeShared(text));
    } catch (error) {
      renderPaste(root, error instanceof ShareError ? error.message : 'This code could not be read.');
    }
  };
  addEventListener('hashchange', show);
  await show();
}

if (typeof document !== 'undefined' && document.getElementById('app')) void boot();
