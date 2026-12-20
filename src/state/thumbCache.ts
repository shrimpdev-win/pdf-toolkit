/**
 * Page thumbnails live here and nowhere else: never in `pages`, never in undo snapshots.
 * Native pages are served by the zero-copy thumb:// protocol; when that fails the cache falls back to
 * `renderPagePreview`. Entries are evicted least-recently-used, but never while something on screen shows them.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import * as backend from '../lib/backend';
import type { PdfDoc } from '../types/pdf';

export const BOARD_THUMB_W = 360;
export const LIGHTBOX_THUMB_W = 900;
const MAX_ENTRIES = 240;
const MAX_IN_FLIGHT = 4;

type Source = Pick<PdfDoc, 'id' | 'path' | 'unlockSession' | 'sizeBytes'>;
type PasswordOf = (docId: string) => string | undefined;
/** `gen` names one opening of a file. A closed, re-opened or re-unlocked document gets a new one, an edited one keeps it. */
interface Job { key: string; gen: number; docId: string; page: number; width: number }
const noPassword: PasswordOf = () => undefined;

export class ThumbCache {
  private entries = new Map<string, string>();
  private failed = new Set<string>();
  private listeners = new Map<string, Set<() => void>>();
  private docs = new Map<string, { source: Source; gen: number }>();
  private passwordOf = noPassword;
  private lastGen = 0;
  private tokens = new Map<string, Promise<string>>();
  private pending = new Map<string, Job>();
  /** Keyed by generation too, so an answer still on its way for a closed file never blocks the new one. */
  private running = new Set<string>();

  constructor(private readonly maxEntries = MAX_ENTRIES) {}

  get size() { return this.entries.size; }
  key(docId: string, page: number, width: number) { return docId + '|' + page + '|' + width; }

  /** Call whenever the open documents change. Closed or re-opened documents lose their token and images. */
  setDocs(docs: readonly Source[], passwordOf = noPassword) {
    this.passwordOf = passwordOf;
    const next = new Map(docs.map(source => {
      const old = this.docs.get(source.id), was = old?.source;
      const same = was && was.path === source.path && was.unlockSession === source.unlockSession && was.sizeBytes === source.sizeBytes;
      return [source.id, { source, gen: same ? old!.gen : ++this.lastGen }];
    }));
    const stale: Promise<string>[] = [];
    const removed: string[] = [];
    for (const [id, old] of this.docs) {
      if (next.get(id)?.gen === old.gen) continue;
      const token = this.tokens.get(id);
      if (token) stale.push(token);
      this.tokens.delete(id);
      for (const key of [...this.entries.keys(), ...this.failed, ...this.pending.keys()]) {
        if (!key.startsWith(id + '|')) continue;
        this.entries.delete(key); this.failed.delete(key); this.pending.delete(key);
        removed.push(key);
      }
    }
    const before = this.docs;
    this.docs = next;
    removed.forEach(key => this.emit(key));
    // An <img> that is already on screen sees no change when its answer was dropped, so ask again on its behalf.
    for (const key of [...this.listeners.keys()]) {
      const [id, page, width] = key.split('|');
      const now = next.get(id);
      if (now && now.gen !== before.get(id)?.gen) this.request(id, Number(page), Number(width));
    }
    if (stale.length) {
      void Promise.allSettled(stale).then(results => {
        const tokens = results.flatMap(r => r.status === 'fulfilled' && r.value ? [r.value] : []);
        if (tokens.length) void backend.releaseThumbSources(tokens).catch(() => {});
      });
    }
  }

  peek(key: string) { return this.entries.get(key); }
  subscribe(key: string, fn: () => void) {
    const set = this.listeners.get(key) ?? new Set();
    this.listeners.set(key, set.add(fn));
    return () => {
      set.delete(fn);
      if (!set.size && this.listeners.get(key) === set) this.listeners.delete(key);
    };
  }

  request(docId: string, page: number, width: number) {
    const key = this.key(docId, page, width);
    const doc = this.docs.get(docId);
    const hit = this.entries.get(key);
    if (hit !== undefined) { this.entries.delete(key); this.entries.set(key, hit); return; }
    if (!doc || this.failed.has(key) || this.running.has(doc.gen + '|' + key) || !backend.isTauriRuntime()) return;
    this.pending.delete(key);
    this.pending.set(key, { key, gen: doc.gen, docId, page, width });
    this.pump();
  }

  /** The <img> could not load its thumb:// URL: ask for the same page over IPC instead. */
  reportError(docId: string, page: number, width: number) {
    const key = this.key(docId, page, width);
    const src = this.entries.get(key);
    if (src === undefined) return;
    this.entries.delete(key);
    const doc = this.docs.get(docId);
    if (src.startsWith('data:') || !doc) { this.failed.add(key); this.emit(key); return; }
    void this.renderOverIpc(doc.source, { key, gen: doc.gen, docId, page, width });
  }

  /** Closes every document, which also releases tokens that are registered or still being registered. */
  clear() { this.setDocs([]); }

  private isCurrent(job: Job) { return this.docs.get(job.docId)?.gen === job.gen; }
  private emit(key: string) { this.listeners.get(key)?.forEach(fn => fn()); }
  private store(key: string, src: string) {
    this.entries.delete(key);
    this.entries.set(key, src);
    for (const old of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries) break;
      if (old !== key && !this.listeners.has(old)) this.entries.delete(old);
    }
    this.emit(key);
  }
  private pump() {
    while (this.running.size < MAX_IN_FLIGHT && this.pending.size) {
      // Newest first: after a fast scroll the rows on screen win over the rows that already left.
      const job = [...this.pending.values()].pop()!;
      this.pending.delete(job.key);
      if (!this.listeners.has(job.key)) continue;
      const id = job.gen + '|' + job.key;
      this.running.add(id);
      void this.load(job).finally(() => { this.running.delete(id); this.pump(); });
    }
  }
  private token(doc: Source) {
    let token = this.tokens.get(doc.id);
    if (!token) {
      token = backend.registerThumbSource(doc.path, this.passwordOf(doc.id)).then(r => r.sourceToken);
      token.catch(() => {});
      this.tokens.set(doc.id, token);
    }
    return token;
  }
  private async load(job: Job) {
    const doc = this.docs.get(job.docId)?.source;
    if (!doc || !this.isCurrent(job)) return;
    try {
      const token = await this.token(doc);
      const url = token && backend.getThumbUrl(token, job.page, job.width);
      if (!url) throw new Error('no thumb url');
      if (this.isCurrent(job)) this.store(job.key, url);
    } catch { await this.renderOverIpc(doc, job); }
  }
  private async renderOverIpc(doc: Source, job: Job) {
    if (!this.isCurrent(job)) return;
    try {
      const { dataUrl } = await backend.renderPagePreview({
        path: doc.path, pageNumber: job.page, maxWidthPx: job.width, password: this.passwordOf(doc.id) });
      if (this.isCurrent(job)) this.store(job.key, dataUrl);
    } catch {
      if (!this.isCurrent(job)) return;
      this.failed.add(job.key);
      this.emit(job.key);
    }
  }
}

export const thumbCache = new ThumbCache();

export function useThumb(docId: string, page: number, width: number): string | undefined {
  const key = thumbCache.key(docId, page, width);
  const subscribe = useCallback((fn: () => void) => thumbCache.subscribe(key, fn), [key]);
  const src = useSyncExternalStore(subscribe, () => thumbCache.peek(key));
  useEffect(() => { thumbCache.request(docId, page, width); }, [docId, page, width, src]);
  return src;
}
