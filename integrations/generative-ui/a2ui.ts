/**
 * A2UI (https://a2ui.org), the format agents of any make describe a screen in: a flat list of components
 * that point at each other by id, bound to data the person's typing changes. Versions 0.9 and 1.0 are both
 * read. Nothing in it runs; what is not known here is refused with what is wrong, so the agent can fix it.
 */
import { components as ownComponents } from './catalog.ts';

export type Json = Record<string, unknown>;
interface A2uiComponent extends Json {
  id: string;
  component: string;
}
export interface Surface {
  id: string;
  components: Record<string, A2uiComponent>;
  data: unknown;
}

const MAX_COMPONENTS = 400;
const MAX_SIZE = 300_000;

/** The basic catalog of both versions, with what each cannot do without. A list is "any one of these". */
const BASIC: Record<string, (string | string[])[]> = {
  Text: ['text'],
  Image: ['url'],
  Icon: ['name'],
  Video: ['url'],
  AudioPlayer: ['url'],
  Row: ['children'],
  Column: ['children'],
  List: ['children'],
  Card: ['child'],
  Tabs: [['tabs', 'tabItems']],
  Modal: [['trigger', 'entryPointChild'], ['content', 'contentChild']],
  Divider: [],
  Button: ['child', 'action'],
  TextField: ['label'],
  CheckBox: ['label'],
  ChoicePicker: ['options'],
  Slider: ['value'],
  DateTimeInput: ['value'],
};
/** goalkeeper's own components that need no children and act on nothing: a surface may use them too. */
export const OWN = ['Heading', 'Stat', 'Badge', 'Table', 'Bars', 'Progress', 'Checklist'] as const;
const isOwn = (name: string): name is (typeof OWN)[number] => (OWN as readonly string[]).includes(name);

export const isJson = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);

/** Tells agents what they may use, in the words of `render_a2ui`. */
export const a2uiGuide = () => {
  const own = OWN.map(name => `${name}{${Object.keys(ownComponents[name].props.shape).join(', ')}}`).join(', ');
  return [
    'Components are a flat list; each has a unique "id" and "component", its props beside them, and the top one has id "root". Point at others by id: "children": ["a","b"] or "child": "a".',
    'Text{text, variant?: h1-h5|caption|body}, Row/Column{children, justify?, align?}, List{children, direction?}, Card{child}, Tabs{tabs:[{title,child}]}, Modal{trigger, content}, Divider, Icon{name}, Image{url, description?},',
    'Button{child, action:{event:{name, context?}}, variant?: primary|borderless, checks?}, TextField{label, value, variant?: shortText|longText|number|obscured, placeholder?, checks?}, CheckBox{label, value}, ChoicePicker{label?, options:[{label,value}], value, variant?: mutuallyExclusive|multipleSelection}, Slider{label, value, min, max}, DateTimeInput{value, enableDate, enableTime},',
    `and for figures: ${own}.`,
    'Bind to data with {"path": "/form/name"}: what the person types is written there, and a button\'s context sends it back. Repeat with "children": {"componentId": "row", "path": "/items"}; inside, paths are relative to the item.',
    'checks: [{"condition": {"call": "required", "args": {"value": {"path": "/form/name"}}}, "message": "..."}] keeps a button off until they pass (required, email, regex, length, numeric).',
    'A press comes back to you as a message that starts "A2UI user action:".',
  ].join('\n');
};

/** The ids a component points at. */
function pointsAt(c: Json): string[] {
  const one = [c.child, c.trigger, c.content, c.entryPointChild, c.contentChild].filter((v): v is string => typeof v === 'string');
  const tabs = [c.tabs, c.tabItems].flatMap(t => (Array.isArray(t) ? t.flatMap(tab => (typeof tab?.child === 'string' ? [tab.child] : [])) : []));
  const many = Array.isArray(c.children) ? c.children.filter((v): v is string => typeof v === 'string') : isJson(c.children) && typeof c.children.componentId === 'string' ? [c.children.componentId] : [];
  return [...one, ...tabs, ...many];
}

/** Everything wrong with a surface, in words the agent can act on. */
function problemsWith(surface: Surface): string[] {
  const { components } = surface;
  const all = Object.values(components);
  const problems: string[] = [];
  if (!components.root) problems.push('no component has the id "root"');
  if (all.length > MAX_COMPONENTS) problems.push(`at most ${MAX_COMPONENTS} components`);
  if (JSON.stringify(surface).length > MAX_SIZE) problems.push(`keep it under ${MAX_SIZE} characters`);
  for (const c of all) {
    const needs = BASIC[c.component];
    if (needs) {
      for (const need of needs) if (![need].flat().some(name => c[name] !== undefined)) problems.push(`${c.id}: ${c.component} needs "${[need].flat()[0]}"`);
    } else if (!isOwn(c.component)) problems.push(`${c.id}: there is no component "${c.component}"`);
    for (const id of pointsAt(c)) if (!components[id]) problems.push(`${c.id}: there is no component with the id "${id}"`);
  }
  const walk = (id: string, above: string[]): boolean => above.includes(id) || (!!components[id] && pointsAt(components[id]).some(next => walk(next, [...above, id])));
  // Only once the rest is right: a loop is looked for along the pointers.
  if (!problems.length && walk('root', [])) problems.push('a component contains itself');
  return problems;
}

const parts = (path: string) => path.split('/').filter(Boolean).map(p => p.replace(/~1/g, '/').replace(/~0/g, '~'));
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);

export function at(data: unknown, path: string): unknown {
  let value = data;
  for (const key of parts(path)) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, key)) return undefined;
    value = (value as Json)[key];
  }
  return value;
}

/** A copy of `data` with `value` at `path`; what is on the way there is made. */
export function written(data: unknown, path: string, value: unknown): unknown {
  const [key, ...rest] = parts(path);
  if (key === undefined) return value;
  if (UNSAFE.has(key)) return data;
  const inner = written((data as Json | undefined)?.[key], rest.map(r => `/${r.replace(/~/g, '~0').replace(/\//g, '~1')}`).join(''), value);
  if (Array.isArray(data)) return data.map((v, i) => (String(i) === key ? inner : v));
  return { ...(isJson(data) ? data : {}), [key]: inner };
}

/** The operations in whatever an agent sent: a list, one, or an envelope around them. */
export function operationsIn(sent: unknown): Json[] {
  if (Array.isArray(sent)) return sent.filter(isJson);
  if (!isJson(sent)) return [];
  return Array.isArray(sent.a2ui_operations) ? sent.a2ui_operations.filter(isJson) : ['createSurface', 'updateComponents', 'updateDataModel', 'deleteSurface'].some(k => k in sent) ? [sent] : [];
}

/**
 * The surfaces after these operations. Throws with every problem at once, and changes nothing then; `partly`
 * takes one that is still being written, and says whether it is.
 */
export function applied(before: Surface[], operations: Json[], partly = false): { surfaces: Surface[]; gone: string[]; unfinished?: boolean } {
  const surfaces = new Map(before.map(s => [s.id, s]));
  const touched = new Set<string>();
  const gone: string[] = [];
  for (const op of operations) {
    const [kind, body] = Object.entries(op).find(([k]) => k !== 'version') ?? [];
    if (!kind || !isJson(body)) continue;
    const id = String(body.surfaceId ?? 'main').slice(0, 80);
    if (kind === 'deleteSurface') {
      surfaces.delete(id);
      touched.delete(id);
      gone.push(id);
      continue;
    }
    const now = surfaces.get(id) ?? { id, components: {}, data: {} };
    touched.add(id);
    // 1.0 may bring a surface whole in one operation.
    const list = body.components;
    const components = Array.isArray(list) ? { ...(kind === 'createSurface' ? {} : now.components), ...Object.fromEntries(list.filter((c): c is A2uiComponent => isJson(c) && typeof c.id === 'string' && typeof c.component === 'string').map(c => [c.id, c])) } : now.components;
    const data = kind === 'updateDataModel' ? written(now.data, String(body.path ?? '/'), body.value) : kind === 'createSurface' && body.dataModel !== undefined ? body.dataModel : now.data;
    surfaces.set(id, { id, components, data });
  }
  const problems = [...touched].flatMap(id => problemsWith(surfaces.get(id)!));
  if (problems.length && partly) return { surfaces: [...surfaces.values()], gone, unfinished: true };
  if (problems.length) throw new Error(problems.slice(0, 12).join('; '));
  return { surfaces: [...surfaces.values()], gone };
}

/** The whole objects of a list in a call whose JSON is still arriving, for a surface that builds up as it is written. */
export function wholeIn(args: string, name: string): Json[] {
  const start = new RegExp(`"${name}"\\s*:\\s*\\[`).exec(args);
  if (!start) return [];
  const found: Json[] = [];
  let depth = 0;
  let from = 0;
  let quoted = false;
  for (let i = start.index + start[0].length; i < args.length; i++) {
    const c = args[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{' && depth++ === 0) from = i;
    else if (c === '}' && --depth === 0) {
      try {
        found.push(JSON.parse(args.slice(from, i + 1)));
      } catch {
        return found;
      }
    } else if (c === ']' && depth === 0) break;
  }
  return found;
}

// ---- Values ----

/** Where a component stands: relative paths inside a repeated row start at its item. */
export interface Scope {
  data: unknown;
  base: string;
}
export const absolute = (path: string, scope: Scope) => (path.startsWith('/') ? path : `${scope.base}/${path}`);
/** The place in the data a value is bound to, if it is. */
export const boundTo = (value: unknown, scope: Scope): string | undefined => {
  const path = isJson(value) ? (value['@path'] ?? value.path) : undefined;
  return typeof path === 'string' ? absolute(path, scope) : undefined;
};

const empty = (v: unknown) => v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && !v.length);
const number = (v: unknown, options: Intl.NumberFormatOptions, args: Json) =>
  new Intl.NumberFormat(undefined, { ...options, ...(typeof args.decimals === 'number' && { minimumFractionDigits: args.decimals, maximumFractionDigits: args.decimals }), ...(args.grouping === false && { useGrouping: false }) }).format(Number(v));

function dated(value: unknown, format: string): string {
  const date = new Date(typeof value === 'number' || typeof value === 'string' ? value : NaN);
  if (Number.isNaN(date.getTime())) return '';
  const two = (n: number) => String(n).padStart(2, '0');
  const name = (o: Intl.DateTimeFormatOptions) => date.toLocaleDateString(undefined, o);
  const as: Record<string, () => string> = {
    yyyy: () => String(date.getFullYear()),
    yy: () => two(date.getFullYear() % 100),
    MMMM: () => name({ month: 'long' }),
    MMM: () => name({ month: 'short' }),
    MM: () => two(date.getMonth() + 1),
    M: () => String(date.getMonth() + 1),
    dd: () => two(date.getDate()),
    d: () => String(date.getDate()),
    EEEE: () => name({ weekday: 'long' }),
    E: () => name({ weekday: 'short' }),
    HH: () => two(date.getHours()),
    H: () => String(date.getHours()),
    hh: () => two(date.getHours() % 12 || 12),
    h: () => String(date.getHours() % 12 || 12),
    mm: () => two(date.getMinutes()),
    ss: () => two(date.getSeconds()),
    a: () => (date.getHours() < 12 ? 'AM' : 'PM'),
  };
  return format.replace(/yyyy|yy|MMMM|MMM|MM|M|dd|d|EEEE|E|HH|H|hh|h|mm|ss|a/g, t => as[t]!());
}

const text = (v: unknown) => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** `${/user/name}` in a string, and `\${` for the characters themselves. */
const filled = (template: string, scope: Scope) => template.replace(/\\\$\{|\$\{([^}]*)\}/g, (all, path?: string) => (path === undefined ? '${' : text(at(scope.data, absolute(path.trim(), scope)))));

const FUNCTIONS: Record<string, (args: Json, scope: Scope) => unknown> = {
  required: a => !empty(a.value),
  // Short input only: an agent's pattern must not be able to hang the page.
  regex: a => {
    try {
      return new RegExp(text(a.pattern).slice(0, 200)).test(text(a.value).slice(0, 200));
    } catch {
      return true;
    }
  },
  length: a => text(a.value).length >= Number(a.min ?? 0) && text(a.value).length <= Number(a.max ?? Infinity),
  numeric: a => !empty(a.value) && Number(a.value) >= Number(a.min ?? -Infinity) && Number(a.value) <= Number(a.max ?? Infinity),
  email: a => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(a.value).slice(0, 320)),
  formatString: (a, scope) => filled(text(a.value), scope),
  formatNumber: a => number(a.value, {}, a),
  formatCurrency: a => {
    try {
      return number(a.value, { style: 'currency', currency: text(a.currency) || 'USD' }, a);
    } catch {
      return text(a.value);
    }
  },
  formatDate: a => dated(a.value, text(a.format) || 'MMM d, yyyy'),
  pluralize: a => {
    const count = Number(a.value);
    return a[count === 0 && a.zero !== undefined ? 'zero' : new Intl.PluralRules().select(count)] ?? a.other ?? '';
  },
  and: a => Array.isArray(a.values) && a.values.every(Boolean),
  or: a => Array.isArray(a.values) && a.values.some(Boolean),
  not: a => !a.value,
};

/** A value as it stands: written out, bound to data, or worked out by one of the catalog's functions. */
export function valueOf(value: unknown, scope: Scope): unknown {
  if (Array.isArray(value)) return value.map(v => valueOf(v, scope));
  if (!isJson(value)) return value;
  for (const literal of ['literalString', 'literalNumber', 'literalBoolean', 'literal']) if (literal in value) return value[literal];
  const path = boundTo(value, scope);
  if (path !== undefined && value.componentId === undefined) return at(scope.data, path);
  const call = value['@call'] ?? value.call;
  if (typeof call === 'string') {
    if (!Object.hasOwn(FUNCTIONS, call)) return undefined;
    return FUNCTIONS[call]!(valueOf(isJson(value.args) ? value.args : {}, scope) as Json, scope);
  }
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, valueOf(v, scope)]));
}

/** What a field's or button's checks say is not right yet. */
export const failing = (c: Json, scope: Scope): string[] =>
  Array.isArray(c.checks) ? c.checks.filter(isJson).flatMap(check => (valueOf(check.condition ?? check, scope) ? [] : [text(check.message) || 'This is not right yet'])) : [];

/** What pressing a button does: tell the agent, or open a page. */
export function pressed(c: Json, scope: Scope): { event: string; context: Json } | { open: string } | undefined {
  const action = isJson(c.action) ? c.action : {};
  const call = isJson(action.functionCall) ? action.functionCall : 'call' in action || '@call' in action ? action : undefined;
  if (call) {
    const url = (call.call ?? call['@call']) === 'openUrl' && text(valueOf((call.args as Json | undefined)?.url, scope));
    return url && /^https?:\/\//.test(url) ? { open: url } : undefined;
  }
  const event = isJson(action.event) ? action.event : action;
  if (typeof event.name !== 'string') return undefined;
  const context = valueOf(isJson(event.context) ? event.context : {}, scope);
  return { event: event.name.slice(0, 120), context: isJson(context) ? context : {} };
}

/** How a press reaches the agent, in the words the protocol's own tools use. */
export const ACTION = 'A2UI user action:\n';
