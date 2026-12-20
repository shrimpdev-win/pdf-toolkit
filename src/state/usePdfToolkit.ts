import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useLocale } from '../i18n';
import * as backend from '../lib/backend';
import { computeStats, getVisibleBoardPages, getVisibleTableDocs, resolvedOutName } from '../lib/pdfMath';
import type { Scenario } from '../lib/samples';
import { darkThemeQuery, readManualTheme } from '../lib/theme';
import type { AppState, CompressCompareResult, CompressPreset, ComputedStats, EstimateCompressionResult } from '../types/pdf';
import type { PdfToolkitController } from './controller';
import { candidateSignature, effectiveTextPolicy, targetBytesOf } from './model';
import { compressOutlook } from './outlook';
import { commandsFor, handleShortcut } from './shortcuts';
import { createStore, type ToolkitStore } from './store';
import { thumbCache } from './thumbCache';

export type { PdfToolkitController } from './controller';

declare global {
  interface Window {
    __PDF_TOOLKIT_LOAD_SCENARIO__?: (scenario: Scenario) => void;
  }
}

/**
 * Renders one page before/after. The whole-file candidate it came from goes to the store together with its measured
 * size. Any edit, setting change or save that outdates the candidate changes the signature: the old result disappears
 * in the same render, a late answer is dropped, and the page is compared again.
 */
function useCompare(store: ToolkitStore, state: AppState, stats: ComputedStats) {
  const [preview, setPreview] = useState<{ key: string; result?: CompressCompareResult }>();
  const enabled = state.screen === 'work' && state.tool === 'compress' && state.viewMode === 'compare';
  const page = enabled ? stats.activePages.find(p => p.uid === state.focusPageUid) ?? stats.activePages[0] : undefined;
  const doc = page && stats.docMap.get(page.docId);
  const docId = doc?.sourceType === 'pdf' ? doc.id : undefined, path = doc?.path;
  const number = page?.pageInDoc, maxWidthPx = state.compareZoom === 2 ? 2400 : 1200;
  const signature = docId && candidateSignature(state, docId);
  const key = signature && JSON.stringify([signature, number, maxWidthPx]);
  useEffect(() => {
    if (!docId || !path || !number || !key) return;
    let active = true;
    const current = () => active && candidateSignature(store.getState(), docId) === signature;
    // Building a candidate processes the whole file, so wait for the settings to settle.
    const timer = setTimeout(() => {
      if (!current()) return;
      const s = store.getState();
      backend.renderCompressCompare({ path, pageNumber: number, password: store.passwordOf(docId), preset: s.compressPreset,
        textPolicy: effectiveTextPolicy(s), targetBytes: targetBytesOf(s), maxWidthPx }).then(result => {
        if (!current()) return;
        setPreview({ key, result });
        store.patch({ compareCandidate: result.candidateId && result.actualAfterBytes !== undefined
          ? { id: result.candidateId, docId, signature: signature!, actualAfterBytes: result.actualAfterBytes,
            rasterized: !!result.rasterized, targetMissed: !!result.targetMissed } : null });
      }, () => { if (current()) setPreview({ key }); });
    }, 120);
    return () => { active = false; clearTimeout(timer); };
  }, [store, docId, path, number, maxWidthPx, signature, key]);
  const answered = key !== undefined && preview?.key === key;
  return useMemo((): PdfToolkitController['comparePreview'] => ({
    loading: key !== undefined && !answered, ...(page && { page }),
    ...(answered && (preview.result ? { result: preview.result } : { failed: true })),
  }), [key, answered, preview, page]);
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function useCompressEstimate(store: ToolkitStore, state: AppState, stats: ComputedStats): PdfToolkitController['compressEstimate'] {
  const enabled = state.screen === 'work' && stats.willCompress && stats.checkedOk.length > 0;
  // Only document ids and the password session: paths and passwords are looked up when the request is sent.
  const requestKey = useMemo(() => enabled ? JSON.stringify({ session: state.authSession, preset: state.compressPreset,
    docs: state.docs.filter(d => d.checked && d.status === 'ok').map(d => d.id).sort(compareText) }) : undefined,
  [enabled, state.docs, state.compressPreset, state.authSession]);
  const [completed, setCompleted] = useState<{ key: string; result?: EstimateCompressionResult }>();
  useEffect(() => {
    setCompleted(undefined);
    if (!requestKey) return;
    let active = true;
    const timer = setTimeout(() => {
      const s = store.getState();
      const key: { session: number; preset: CompressPreset; docs: string[] } = JSON.parse(requestKey);
      if (s.authSession !== key.session) return;
      const ids = new Set(key.docs);
      const docs = s.docs.filter(d => ids.has(d.id)).sort((a, b) => compareText(a.path, b.path))
        .map(d => ({ path: d.path, password: store.passwordOf(d.id) }));
      backend.estimateCompression({ docs, preset: key.preset }).then(
        result => { if (active) setCompleted({ key: requestKey, result }); },
        () => { if (active) setCompleted({ key: requestKey }); },
      );
    }, 120);
    return () => { active = false; clearTimeout(timer); };
  }, [store, requestKey]);
  if (!requestKey) return { loading: false };
  return completed?.key === requestKey ? { loading: false, result: completed.result } : { loading: true };
}

export function usePdfToolkit(): PdfToolkitController {
  const [store] = useState(createStore);
  const state = useSyncExternalStore(store.subscribe, store.getState);
  const stats = useMemo(() => computeStats(state), [state]);
  const visibleBoardPages = useMemo(() => getVisibleBoardPages(state, stats), [state, stats]);
  const visibleTableDocs = useMemo(() => getVisibleTableDocs(state), [state]);
  const locale = useLocale();
  // Rebuilt on language change so palette labels follow the active locale.
  const commands = useMemo(() => commandsFor(store), [store, locale]);
  const comparePreview = useCompare(store, state, stats);
  const compressEstimate = useCompressEstimate(store, state, stats);
  const outlook = useMemo(() => compressOutlook(state, stats, compressEstimate.result),
    [state, stats, compressEstimate.result]);
  useLayoutEffect(() => { store.setEstimatedOutputBytes(outlook?.bytes); });
  // Before paint, so the first thumbnail request already knows its document.
  useLayoutEffect(() => { thumbCache.setDocs(state.docs, store.passwordOf); }, [store, state.docs]);
  useLayoutEffect(() => () => thumbCache.clear(), []);

  useEffect(() => {
    document.documentElement.dataset.theme = state.theme;
  }, [state.theme]);

  useEffect(() => {
    const media = window.matchMedia?.(darkThemeQuery);
    if (!media) return;
    function followSystem({ matches }: { matches: boolean }) {
      const theme = matches ? 'dark' : 'light';
      if (!readManualTheme() && store.getState().theme !== theme) store.patch({ theme });
    }
    media.addEventListener('change', followSystem);
    followSystem(media);
    return () => media.removeEventListener('change', followSystem);
  }, [store]);

  useEffect(() => {
    if (!state.toast) return;
    const timer = setTimeout(() => store.patch({ toast: null }), 4000);
    return () => clearTimeout(timer);
  }, [store, state.toast]);

  useEffect(() => {
    const shortcuts = (e: KeyboardEvent) => handleShortcut(e, store);
    window.addEventListener('keydown', shortcuts);
    const load = store.actions.loadSampleScenario;
    if (!backend.isTauriRuntime()) window.__PDF_TOOLKIT_LOAD_SCENARIO__ = load;
    let active = true;
    const cleanups: (() => void)[] = [];
    function attach(subscription: Promise<() => void>) {
      subscription.then(unlisten => { if (active) cleanups.push(unlisten); else unlisten(); },
        e => { if (active) store.actions.showToast(String(e)); });
    }
    attach(backend.onJobProgress(event => {
      if (active && store.getState().activeJobId === event.jobId) store.patch({ busyPct: event.percent, busyStep: event.currentStep });
    }));
    if (!store.launched) {
      store.launched = true;
      backend.getLaunchArgs().then(paths => { if (paths?.length) void store.actions.addFiles(paths, { enter: true }); }, () => {});
    }
    return () => {
      active = false;
      window.removeEventListener('keydown', shortcuts);
      if (window.__PDF_TOOLKIT_LOAD_SCENARIO__ === load) delete window.__PDF_TOOLKIT_LOAD_SCENARIO__;
      cleanups.forEach(stop => stop());
    };
  }, [store]);
  return { state, stats, actions: store.actions, visibleBoardPages, visibleTableDocs, commands, comparePreview, compressEstimate, outlook,
    resolvedOutputFileName: resolvedOutName(state, stats) };
}
