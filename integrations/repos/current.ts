import { useSyncExternalStore } from 'react';

const KEY = 'goalkeeper.repo';
const listeners = new Set<() => void>();

/** The repository you are working in, remembered by this browser. */
export const useCurrentRepo = () =>
  useSyncExternalStore(
    listener => (listeners.add(listener), () => void listeners.delete(listener)),
    () => localStorage.getItem(KEY) ?? '',
  );

export function setCurrentRepo(id: string): void {
  localStorage.setItem(KEY, id);
  listeners.forEach(listener => listener());
}
