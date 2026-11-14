import { useSyncExternalStore } from 'react';

/**
 * Tiny history router.
 *   /teacher[/...]          teacher dashboard
 *   /s/:slug[/...]          student space
 *   ?student=:slug          alias → /s/:slug
 */
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', emit);
  // normalise ?student=slug alias
  const sp = new URLSearchParams(window.location.search);
  const alias = sp.get('student');
  if (alias) {
    window.history.replaceState(null, '', `/s/${encodeURIComponent(alias)}`);
  }
}

function snapshot() {
  return window.location.pathname + window.location.search;
}

export function useLocation(): string {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    snapshot,
    snapshot,
  );
}

export function navigate(to: string, opts: { replace?: boolean } = {}) {
  if (to === snapshot()) return;
  if (opts.replace) window.history.replaceState(null, '', to);
  else window.history.pushState(null, '', to);
  window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  emit();
}

export function segments(path: string): string[] {
  return path.split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
}

export function query(path: string): URLSearchParams {
  const i = path.indexOf('?');
  return new URLSearchParams(i >= 0 ? path.slice(i + 1) : '');
}

export function studentLink(slug: string) {
  return `${window.location.origin}/s/${encodeURIComponent(slug)}`;
}
