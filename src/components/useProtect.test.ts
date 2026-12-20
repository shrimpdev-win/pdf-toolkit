import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as backend from '../lib/backend';
import { usePdfToolkit } from '../state/usePdfToolkit';
import { useProtect } from './useProtect';

afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });
function setup() {
  const { result } = renderHook(() => { const ui = usePdfToolkit(); return { ui, protect: useProtect(ui) }; });
  act(() => { result.current.ui.actions.loadSampleScenario('error'); result.current.ui.actions.selectTool('protect'); });
  return { ui: () => result.current.ui, p: () => result.current.protect };
}
const SECRET = 'S3cret-비밀';

describe('password tool', () => {
  it('needs two equal passwords of at most 127 bytes', () => {
    const { p } = setup();
    expect(p().runnable).toBe(false);
    act(() => { p().setPassword('가'.repeat(43)); p().setConfirm('가'.repeat(43)); });
    expect(p()).toMatchObject({ tooLong: true, runnable: false });
    act(() => p().setPassword(SECRET));
    expect(p()).toMatchObject({ mismatch: true, runnable: false });
    act(() => p().setConfirm(SECRET));
    expect(p()).toMatchObject({ mismatch: false, tooLong: false, runnable: true });
  });
  it('locks whole source files and leaves no trace of the password', async () => {
    const { ui, p } = setup();
    const execute = vi.spyOn(backend, 'executeJob');
    act(() => { ui().actions.rotatePage('d1_p1', 90); ui().actions.toggleExcludePage('d1_p3'); });
    act(() => { p().setPassword(SECRET); p().setConfirm(SECRET); });
    await act(() => p().run());
    const req = execute.mock.calls[0][0];
    expect(req).toMatchObject({ tool: 'protect', protect: { mode: 'lock', newPassword: SECRET } });
    // Page edits belong to the other tools: all 14 pages keep their source rotation.
    expect(req.pages).toHaveLength(14);
    expect(req.pages.slice(0, 2).map(x => x.rotation)).toEqual([0, 90]);
    expect(ui().state.done).toMatchObject({ tool: 'protect', fileCount: 4 });
    expect(p()).toMatchObject({ password: '', confirm: '', runnable: false });
    expect(JSON.stringify(ui().state) + JSON.stringify({ ...localStorage })).not.toContain(SECRET);
  });
  it('checks each locked file, saves only the accepted ones and forgets them afterwards', async () => {
    const { ui, p } = setup();
    const unlock = vi.spyOn(backend, 'unlockPdf').mockRejectedValueOnce(new Error('wrong'));
    const execute = vi.spyOn(backend, 'executeJob');
    act(() => ui().actions.setProtectMode('unlock'));
    expect(p().targets.map(d => d.id)).toEqual(['d5']);
    await act(() => p().tryUnlock(['d5'], ''));
    expect(p().errors.get('d5')).toBe('비밀번호를 입력해 주세요');
    expect(unlock).not.toHaveBeenCalled();
    await act(() => p().tryUnlock(['d5'], 'wrong'));
    expect(p().errors.get('d5')).toBe('비밀번호가 맞지 않습니다');
    expect(p().runnable).toBe(false);
    await act(() => p().tryUnlock(['d5'], SECRET));
    expect(p().errors.size).toBe(0);
    expect(p().runnable).toBe(true);
    expect(JSON.stringify(ui().state)).not.toContain(SECRET);
    await act(() => p().run());
    expect(execute.mock.calls[0][0]).toMatchObject({ protect: { mode: 'unlock', newPassword: null }, pages: [{ password: SECRET }, {}, {}] });
    expect(p().verified.size).toBe(0);
  });
  it('drops typed passwords when the user switches mode or leaves the tool', () => {
    const { ui, p } = setup();
    act(() => p().setPassword(SECRET));
    act(() => ui().actions.setProtectMode('unlock'));
    expect(p().password).toBe('');
    act(() => ui().actions.setProtectMode('lock'));
    act(() => p().setPassword(SECRET));
    act(() => ui().actions.selectTool('merge'));
    expect(p().password).toBe('');
  });
});
