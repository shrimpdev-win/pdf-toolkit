import { useEffect, useRef, useState } from 'react';
import { L } from '../i18n';
import { unlockPdf } from '../lib/backend';
import { protectTargets } from '../lib/pdfMath';
import type { InspectPdfResult, PdfDoc, ProtectPayload } from '../types/pdf';
import type { UI } from './shared';

interface Verified { password: string; info: InspectPdfResult }
/** The PDF standard allows 127 bytes; the native engine rejects anything longer. */
const MAX_PASSWORD_BYTES = 127;

/**
 * Passwords for the password tool. They exist only in this component state: the store, undo history, logs and
 * localStorage never see them, and they are dropped when the job ends or the user leaves the tool.
 */
export function useProtect(ui: UI) {
  const { state, actions } = ui;
  const { tool, docs, protectMode: mode } = state;
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [verified, setVerified] = useState<ReadonlyMap<string, Verified>>(new Map());
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const [checking, setChecking] = useState(false);
  const [resetKey, setResetKey] = useState(0);
  const session = useRef(0);
  /** Files whose password is being checked. Closing a file takes it out, so its answer is ignored. */
  const inFlight = useRef(new Set<string>());

  function clear() {
    session.current++;
    inFlight.current.clear();
    setResetKey(n => n + 1);
    setPassword(''); setConfirm(''); setShow(false); setVerified(new Map()); setErrors(new Map()); setChecking(false);
  }
  useEffect(() => clear, [tool, mode]);
  useEffect(() => {
    const open = new Set(docs.map(d => d.id));
    for (const id of inFlight.current) if (!open.has(id)) inFlight.current.delete(id);
    const keepOpen = <T,>(old: ReadonlyMap<string, T>) => [...old.keys()].every(id => open.has(id)) ? old : new Map([...old].filter(([id]) => open.has(id)));
    setVerified(keepOpen);
    setErrors(keepOpen);
  }, [docs]);

  const targets = protectTargets(state);
  const locked = targets.filter(d => d.status === 'locked');
  const isReady = (d: PdfDoc) => d.status === 'ok' || verified.has(d.id);
  const ready = targets.filter(isReady);
  const tooLong = new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES;
  const mismatch = confirm.length > 0 && confirm !== password;
  const runnable = !state.isBusy && !checking && ready.length > 0
    && (mode === 'unlock' || (password.length > 0 && password === confirm && !tooLong));

  async function tryUnlock(ids: string[], candidate: string) {
    const started = session.current;
    const pending = docs.filter(d => ids.includes(d.id) && d.status === 'locked' && !verified.has(d.id));
    if (!candidate) {
      setErrors(old => new Map([...old, ...pending.map(d => [d.id, L({ ko: '비밀번호를 입력해 주세요', en: 'Enter the password' })] as const)]));
      return;
    }
    setChecking(true);
    pending.forEach(d => inFlight.current.add(d.id));
    const ok: [string, Verified][] = [], failed: [string, string][] = [];
    for (const doc of pending) {
      if (!inFlight.current.has(doc.id)) continue;
      try {
        const info = await unlockPdf(doc.path, candidate);
        if (info.status !== 'ok') throw new Error();
        ok.push([doc.id, { password: candidate, info }]);
      } catch { failed.push([doc.id, L({ ko: '비밀번호가 맞지 않습니다', en: 'Incorrect password' })]); }
      // The user left the tool while a file was being checked: forget everything.
      if (session.current !== started) return;
    }
    const stillOpen = ([id]: [string, unknown]) => inFlight.current.has(id);
    const accepted = ok.filter(stillOpen), rejected = failed.filter(stillOpen);
    inFlight.current.clear();
    setVerified(old => new Map([...old, ...accepted]));
    setErrors(old => new Map([...[...old].filter(([id]) => !accepted.some(([done]) => done === id)), ...rejected]));
    setChecking(false);
  }

  async function run() {
    if (!runnable) return;
    const payload: ProtectPayload = {
      mode, newPassword: mode === 'lock' ? password : undefined,
      docs: ready.map(d => {
        const entry = verified.get(d.id);
        const rotations = entry ? entry.info.pageMeta.map(p => p.rotation)
          : state.pages.filter(p => p.docId === d.id).sort((a, b) => a.pageInDoc - b.pageInDoc).map(p => p.sourceRot);
        return { docId: d.id, path: d.path, pages: entry?.info.pages ?? d.pages, password: entry?.password, rotations };
      }),
    };
    try { await actions.executeJob(payload); } finally { clear(); }
  }

  return { mode, password, setPassword, confirm, setConfirm, show, setShow, tooLong, mismatch, verified, errors, checking, resetKey,
    targets, locked, ready, isReady, runnable, tryUnlock, run };
}
export type ProtectSession = ReturnType<typeof useProtect>;
