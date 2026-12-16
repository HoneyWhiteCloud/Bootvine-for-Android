import { signal } from "@preact/signals";
import { parseCommaList } from "./bridge";

export function normalizeExtraDaemonToken(raw: string): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  return trimmed.replace(/\.service$/, "").trim() || trimmed;
}

export function normalizeIgnoredFailureToken(raw: string): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  return trimmed.replace(/^(?:s2-)?fail-/, "").replace(/\.service$/, "").trim() || trimmed;
}

export function tokenizeAndNormalizeChips(
  raw: string,
  normalizer?: (tok: string) => string
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tok of parseCommaList(raw)) {
    const norm = normalizer ? normalizer(tok) : tok.trim();
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

export function mergeUniqueChips(
  existing: readonly string[],
  added: readonly string[]
): string[] {
  const seen = new Set<string>(existing);
  const next = [...existing];
  let changed = false;
  for (const tok of added) {
    if (tok && !seen.has(tok)) {
      seen.add(tok);
      next.push(tok);
      changed = true;
    }
  }
  return changed ? next : [...existing];
}

export const chipDraftResetSeqSignal = signal<number>(0);

const chipFlushers = new Set<() => void>();
let suppressBlurFlag = false;
let suppressBlurTimer: ReturnType<typeof setTimeout> | null = null;

export function registerChipFlusher(fn: () => void): () => void {
  chipFlushers.add(fn);
  return () => {
    chipFlushers.delete(fn);
  };
}

export function flushPendingChips(): void {
  for (const fn of chipFlushers) {
    try {
      fn();
    } catch {
      // Ignore individual flusher failures
    }
  }
}

export function suppressNextChipBlur(): void {
  suppressBlurFlag = true;
  if (suppressBlurTimer !== null) {
    clearTimeout(suppressBlurTimer);
  }
  suppressBlurTimer = setTimeout(() => {
    suppressBlurFlag = false;
    suppressBlurTimer = null;
  }, 160);
}

export function consumeSuppressChipBlur(): boolean {
  const active = suppressBlurFlag;
  suppressBlurFlag = false;
  if (suppressBlurTimer !== null) {
    clearTimeout(suppressBlurTimer);
    suppressBlurTimer = null;
  }
  return active;
}

export function clearPendingChipDrafts(): void {
  chipDraftResetSeqSignal.value = chipDraftResetSeqSignal.peek() + 1;
}
