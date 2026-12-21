/**
 * Files that come with a message, or that a step brought back. They live in the session's own copy, where its
 * agent can open them, in a folder that never ends up in a commit.
 */
import { randomUUID } from 'node:crypto';
import { appendFileSync, copyFileSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MessageFile } from '@goalkeeper/sdk';
import { HttpError } from '@goalkeeper/sdk/server';
import type { SentFile } from './api.ts';

const FOLDER = '.goalkeeper/attached';
const MAX_FILES = 10;
const MAX_BYTES = 10_000_000;
/** Pictures a page may show: ones that cannot carry a script. */
const PICTURES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

/** The folder, made if need be. An agent could have put a link where it should be. */
function folder(workdir: string): string {
  let at = realpathSync(workdir);
  for (const part of FOLDER.split('/')) {
    at = join(at, part);
    try {
      mkdirSync(at);
    } catch {}
    if (!lstatSync(at).isDirectory()) throw new HttpError(409, 'The session’s folder for files is not a folder');
  }
  const info = join(workdir, '.git', 'info');
  const list = join(info, 'exclude');
  if (lstatSync(info).isDirectory() && lstatSync(list).isFile() && !readFileSync(list, 'utf8').includes(`/${FOLDER}/`)) appendFileSync(list, `\n/${FOLDER}/\n`);
  return at;
}

export function saveFiles(workdir: string, sent: SentFile[]): MessageFile[] {
  if (!sent.length) return [];
  if (sent.length > MAX_FILES) throw new HttpError(413, `At most ${MAX_FILES} files with one message`);
  const all = sent.map(({ name, type, data }) => {
    const bytes = Buffer.from(String(data ?? ''), 'base64');
    if (!bytes.length) throw new HttpError(400, `${name || 'A file'} is empty`);
    if (bytes.length > MAX_BYTES) throw new HttpError(413, `${name || 'A file'} is over ${MAX_BYTES / 1_000_000} MB`);
    const kind = /^[\w.+-]+\/[\w.+-]+$/.test(String(type)) ? String(type) : 'application/octet-stream';
    const plain = String(name || `file.${PICTURES[kind] ?? 'bin'}`).split(/[\\/]/).pop()!.replace(/[^\p{L}\p{N}._ -]/gu, '_').replace(/^\.+/, '').slice(-80) || 'file';
    return { bytes, file: { name: plain, type: kind, size: bytes.length, path: `${FOLDER}/${randomUUID().slice(0, 8)}-${plain.replace(/\s+/g, '-')}` } };
  });
  const at = folder(workdir);
  for (const { bytes, file } of all) writeFileSync(join(at, file.path.slice(FOLDER.length + 1)), bytes, { flag: 'wx' });
  return all.map(a => a.file);
}

/** Where a kept file is on disk, and what a page may take it for. */
export function keptFile(workdir: string, file: MessageFile): { path: string; type: string } {
  const at = join(realpathSync(workdir), file.path);
  try {
    if (file.path.startsWith(`${FOLDER}/`) && realpathSync(at) === at && lstatSync(at).isFile()) return { path: at, type: PICTURES[file.type] ? file.type : 'application/octet-stream' };
  } catch {}
  throw new HttpError(404, 'That file is gone');
}

/** Brings files along to another copy, under the same names. */
export function copyFiles(from: string, to: string, files: MessageFile[]): void {
  if (files.length) folder(to);
  for (const file of files) {
    try {
      copyFileSync(keptFile(from, file).path, join(to, file.path));
    } catch {
      // Gone from there too.
    }
  }
}

/** What the agent is told about them, after the message. */
export const withFiles = (text: string, files: MessageFile[] = []) =>
  files.length ? `${text}\n\nThe person attached (in your working folder; open them):\n${files.map(f => `- ${f.path} (${f.name}, ${f.type})`).join('\n')}`.trim() : text;
