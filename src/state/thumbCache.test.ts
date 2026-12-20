import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as backend from '../lib/backend';
import { ThumbCache } from './thumbCache';

const doc = (id: string, change = {}) => ({ id, path: 'C:\\docs\\' + id + '.pdf', sizeBytes: 100, ...change });
const flush = () => new Promise(resolve => setTimeout(resolve));
function spies() {
  vi.spyOn(backend, 'isTauriRuntime').mockReturnValue(true);
  vi.spyOn(backend, 'getThumbUrl').mockImplementation((token, page, w) => `http://thumb.localhost/p/${token}/${page}?w=${w}`);
  return {
    register: vi.spyOn(backend, 'registerThumbSource').mockResolvedValue({ sourceToken: 'token' }),
    release: vi.spyOn(backend, 'releaseThumbSources').mockResolvedValue(),
    render: vi.spyOn(backend, 'renderPagePreview').mockImplementation(async r => ({ dataUrl: 'data:image/jpeg,' + r.pageNumber, widthPx: 1, heightPx: 1 })),
  };
}
/** Stands in for a mounted <img>: subscribes, then asks for its page. */
function show(cache: ThumbCache, id: string, page: number, width = 360) {
  const key = cache.key(id, page, width);
  const changed = vi.fn();
  const stop = cache.subscribe(key, changed);
  cache.request(id, page, width);
  return { key, changed, stop };
}

describe('thumbnail cache', () => {
  let api: ReturnType<typeof spies>;
  beforeEach(() => { api = spies(); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('registers a document once and serves every size from the thumb protocol', async () => {
    const cache = new ThumbCache();
    cache.setDocs([doc('a', { unlockSession: 1 })], id => id === 'a' ? 'pw' : undefined);
    const small = show(cache, 'a', 1), large = show(cache, 'a', 1, 900);
    await flush();
    expect(api.register.mock.calls).toEqual([['C:\\docs\\a.pdf', 'pw']]);
    expect(cache.peek(small.key)).toMatch(/\/1\?w=360$/);
    expect(cache.peek(large.key)).toMatch(/\/1\?w=900$/);
    expect(api.render).not.toHaveBeenCalled();
  });
  it('falls back to IPC rendering, then gives up without a retry loop', async () => {
    const cache = new ThumbCache();
    cache.setDocs([doc('a')]);
    const { key } = show(cache, 'a', 2);
    await flush();
    cache.reportError('a', 2, 360);
    await flush();
    expect(cache.peek(key)).toBe('data:image/jpeg,2');
    cache.reportError('a', 2, 360);
    cache.request('a', 2, 360);
    await flush();
    expect(cache.peek(key)).toBeUndefined();
    expect(api.render).toHaveBeenCalledTimes(1);
  });
  it('keeps images across edits and releases the token when the document or its password session changes', async () => {
    const cache = new ThumbCache();
    cache.setDocs([doc('a'), doc('b')]);
    const { key, changed } = show(cache, 'a', 1);
    const other = show(cache, 'b', 1);
    await flush();
    const url = cache.peek(key);
    // Rotating, excluding or undoing replaces the document objects, not the files.
    cache.setDocs([doc('a'), doc('b')]);
    expect(url).toBeDefined();
    expect(cache.peek(key)).toBe(url);
    expect(api.release).not.toHaveBeenCalled();
    changed.mockClear();
    cache.setDocs([doc('a', { unlockSession: 2 }), doc('b')]);
    expect(cache.peek(key)).toBeUndefined();
    expect(cache.peek(other.key)).toBeDefined();
    expect(changed).toHaveBeenCalled();
    await flush();
    expect(api.release.mock.calls).toEqual([[['token']]]);
  });
  it('evicts the least recently used image but never one that is on screen', async () => {
    const cache = new ThumbCache(2);
    cache.setDocs([doc('a')]);
    const first = show(cache, 'a', 1), second = show(cache, 'a', 2);
    await flush();
    second.stop();
    const third = show(cache, 'a', 3);
    await flush();
    expect(cache.size).toBe(2);
    expect(cache.peek(first.key)).toBeDefined();
    expect(cache.peek(second.key)).toBeUndefined();
    expect(cache.peek(third.key)).toBeDefined();
  });
  it('loads at most four at a time and skips pages that were scrolled away', async () => {
    const waiting: (() => void)[] = [];
    vi.mocked(backend.getThumbUrl).mockReturnValue(null);
    api.render.mockImplementation(r => new Promise(resolve => {
      waiting.push(() => resolve({ dataUrl: 'data:image/jpeg,' + r.pageNumber, widthPx: 1, heightPx: 1 }));
    }));
    const cache = new ThumbCache();
    cache.setDocs([doc('a')]);
    const shown = Array.from({ length: 10 }, (_, i) => show(cache, 'a', i + 1));
    await flush();
    expect(api.render).toHaveBeenCalledTimes(4);
    shown.slice(4, 9).forEach(s => s.stop());
    waiting.splice(0).forEach(done => done());
    await flush();
    expect(api.render.mock.calls.map(([r]) => r.pageNumber)).toEqual([1, 2, 3, 4, 10]);
  });
  it('keeps an answer that arrives after an edit replaced the document objects', async () => {
    let answer!: (r: { sourceToken: string }) => void;
    api.register.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
    const cache = new ThumbCache();
    cache.setDocs([doc('a')]);
    const { key } = show(cache, 'a', 1);
    cache.setDocs([doc('a', { range: '1-2' })]);
    answer({ sourceToken: 'kept' });
    await flush();
    expect(cache.peek(key)).toBe('http://thumb.localhost/p/kept/1?w=360');
    expect(api.register).toHaveBeenCalledTimes(1);
  });
  it('never mixes answers of a closed file into the same file opened again', async () => {
    const answers: ((r: { sourceToken: string }) => void)[] = [];
    api.register.mockImplementation(() => new Promise(resolve => { answers.push(resolve); }));
    const cache = new ThumbCache();
    cache.setDocs([doc('a')]);
    const { key } = show(cache, 'a', 1);
    cache.setDocs([]);
    cache.setDocs([doc('a')]); // Undo brings the same id back while the first registration is still running.
    expect(answers).toHaveLength(2);
    answers[0]({ sourceToken: 'old' });
    await flush();
    expect(cache.peek(key)).toBeUndefined();
    expect(api.release.mock.calls).toEqual([[['old']]]);
    answers[1]({ sourceToken: 'new' });
    await flush();
    expect(cache.peek(key)).toContain('/p/new/1');
    expect(api.render).not.toHaveBeenCalled();
  });
  it('ignores late IPC images and failures of a closed file', async () => {
    const late: { resolve: (url: string) => void; reject: () => void }[] = [];
    vi.mocked(backend.getThumbUrl).mockReturnValue(null);
    api.render.mockImplementation(() => new Promise((resolve, reject) => {
      late.push({ resolve: dataUrl => resolve({ dataUrl, widthPx: 1, heightPx: 1 }), reject: () => reject(new Error('gone')) });
    }));
    const cache = new ThumbCache();
    cache.setDocs([doc('a')]);
    const one = show(cache, 'a', 1), two = show(cache, 'a', 2);
    await flush();
    cache.setDocs([]);
    cache.setDocs([doc('a')]);
    await flush();
    expect(late).toHaveLength(4);
    late[0].reject(); late[1].resolve('data:old');
    await flush();
    expect([cache.peek(one.key), cache.peek(two.key)]).toEqual([undefined, undefined]);
    late[2].resolve('data:new'); late[3].resolve('data:new');
    await flush();
    expect([cache.peek(one.key), cache.peek(two.key)]).toEqual(['data:new', 'data:new']);
  });
  it('releases registered and still pending tokens when cleared', async () => {
    const answers: ((r: { sourceToken: string }) => void)[] = [];
    api.register.mockImplementation(() => new Promise(resolve => { answers.push(resolve); }));
    const cache = new ThumbCache();
    cache.setDocs([doc('a'), doc('b')]);
    const a = show(cache, 'a', 1), b = show(cache, 'b', 1);
    answers[0]({ sourceToken: 'done' });
    await flush();
    expect(cache.size).toBe(1);
    cache.clear();
    expect(cache.size).toBe(0);
    answers[1]({ sourceToken: 'late' });
    await flush();
    expect(api.release.mock.calls).toEqual([[['done', 'late']]]);
    expect([cache.peek(a.key), cache.peek(b.key)]).toEqual([undefined, undefined]);
  });
  it('does nothing in the browser preview', async () => {
    vi.mocked(backend.isTauriRuntime).mockReturnValue(false);
    const cache = new ThumbCache();
    cache.setDocs([doc('a')]);
    show(cache, 'a', 1);
    await flush();
    expect(api.register).not.toHaveBeenCalled();
  });
});
