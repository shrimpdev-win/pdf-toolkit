import type { Locator, Page } from '@playwright/test';
import { boardOrder, card, expect, nextPick, open, runButton, scenario, selectTool, test, view } from './helpers';

const done = (page: Page) => page.locator('.done-card');
const center = async (target: Locator) => {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
};
const dataTransfer = (page: Page, names: string[]) => page.evaluateHandle((list) => {
  const data = new DataTransfer();
  for (const name of list) data.items.add(new File(['x'], name));
  return data;
}, names);

// ── 홈 ──────────────────────────────────────────────────────────────

test('홈은 여섯 도구를 같은 순서로 보여 주고, 파일 창을 취소하면 홈에 머문다', async ({ page }) => {
  await page.goto('/');
  const names = ['합치기', '용량 줄이기', '페이지 정리', '나누기', '이미지로 저장', '비밀번호'];
  await expect(page.locator('.bento button b')).toHaveText(names);
  await expect(page.locator('#sbStats')).toHaveText('준비됨');
  await expect(page.getByText('파일은 이 PC를 벗어나지 않습니다')).toBeVisible();
  await nextPick(page, []);
  await page.locator('[data-open-tool="organize"]').click();
  await expect(page.locator('.hub')).toBeVisible();
  await nextPick(page, ['C:\\문서\\계약서.pdf']);
  await page.locator('[data-open-tool="organize"]').click();
  await expect(page.locator('[data-tool="organize"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.pg-card')).toHaveCount(2);
  await expect(page.locator('.tool-rail [data-tool]')).toHaveCount(6);
});

test('왼쪽 매트에 놓으면 홈에 머물며 추천하고, 타일에 놓으면 그 도구로 시작한다', async ({ page }) => {
  await page.goto('/');
  const mat = page.locator('.hub-mat');
  const files = await dataTransfer(page, ['견적서.pdf', '현장.jpg', '메모.txt']);
  await mat.dispatchEvent('dragenter', { dataTransfer: files });
  await expect(mat).toHaveClass(/over/);
  await mat.dispatchEvent('drop', { dataTransfer: files });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('파일 2개 · 3쪽 · 4.2 MB');
  await expect(page.getByRole('status')).toContainText('메모.txt은(는) 열 수 없는 형식입니다.');
  await expect(page.locator('.tile-badge')).toHaveCount(1);
  await expect(page.locator('[data-open-tool="merge"] .tile-badge')).toHaveText('추천 · 파일 2개를 하나로');

  const tile = page.locator('[data-open-tool="split"]');
  const more = await dataTransfer(page, ['끌어놓기.pdf']);
  await tile.dispatchEvent('dragenter', { dataTransfer: more });
  await expect(tile).toContainText('여기에 놓으면 바로 시작');
  await tile.dispatchEvent('drop', { dataTransfer: more });
  await expect(page.locator('[data-tool="split"]')).toHaveAttribute('aria-current', 'page');
  await page.locator('.brand').click();
  await page.getByRole('button', { name: '작업 화면으로' }).click();
  await expect(page.locator('[data-tool="split"]')).toHaveAttribute('aria-current', 'page');
});

test('작업 화면에 파일을 놓으면 추가하고, 지원하지 않는 형식은 알려 준다', async ({ page }) => {
  await open(page, 'default');
  const shell = page.locator('.app-shell');
  const good = await dataTransfer(page, ['끌어놓기.pdf']);
  await shell.dispatchEvent('dragenter', { dataTransfer: good });
  await expect(page.locator('.drop-overlay')).toBeVisible();
  await shell.dispatchEvent('drop', { dataTransfer: good });
  await expect(page.locator('.drop-overlay')).toHaveCount(0);
  await expect(page.locator('.sdoc-card')).toHaveCount(5);
  await shell.dispatchEvent('drop', { dataTransfer: await dataTransfer(page, ['제외.txt']) });
  await expect(page.getByRole('status')).toContainText('PDF나 사진(JPG, PNG, WebP, BMP) 파일을 선택해 주세요');
  await expect(page.locator('.sdoc-card')).toHaveCount(5);
});

test('탐색기에서 열면 명령줄 파일이 한 번만 추가된 작업 화면으로 시작한다', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __PDF_TOOLKIT_LAUNCH_ARGS__: string[] }).__PDF_TOOLKIT_LAUNCH_ARGS__ = ['C:\\문서\\탐색기에서.pdf'];
  });
  await page.goto('/');
  await expect(page.locator('.sdoc-card')).toHaveCount(1);
  await expect(page.locator('.sdoc-card')).toContainText('탐색기에서.pdf');
});

// ── 합치기와 목록·표 ────────────────────────────────────────────────

test('목록 제외와 되돌리기, 세 가지 보기, 사진을 섞은 합치기', async ({ page }) => {
  await open(page, 'mixed');
  const first = page.locator('.sdoc-card').first();
  await first.locator('.doc-name').click();
  await page.keyboard.press('Delete');
  await expect(first).toHaveClass(/unchecked/);
  await expect(first).toContainText('미포함');
  await page.keyboard.press('Control+z');
  await expect(first.getByRole('checkbox')).toBeChecked();
  await view(page, 'board');
  await expect(page.locator('.pg-card')).toHaveCount(8);
  await view(page, 'table');
  await expect(page.locator('[data-trow]')).toHaveCount(4);
  await view(page, 'list');
  const fit = page.getByRole('button', { name: '사진 크기대로' });
  await fit.click();
  await expect(fit).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#sbStats')).toHaveText('결과 1개 파일 · 8쪽 · 9.3 MB');
  await runButton(page).click();
  await expect(done(page)).toContainText('2026_근로계약서_최종_합침.pdf');
  await expect(page.locator('.sdoc-card').first()).toBeVisible();
  await done(page).getByRole('button', { name: '폴더 열기' }).click();
  await expect(page.getByRole('status')).toContainText('저장 위치 미리보기');
  await done(page).getByRole('button', { name: '이어서 용량 줄이기' }).click();
  await expect(page.locator('[data-tool="compress"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.compare-file')).toContainText('_합침.pdf');
});

test('표 검색 범위 체크, Shift 선택, 범위 오류, 순서·회전과 검색 0건', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 640 });
  await open(page, 'default');
  await page.keyboard.press('Control+f');
  const search = page.getByRole('searchbox', { name: '파일명 검색' });
  await expect(search).toBeFocused();
  await search.fill('사업자');
  const rows = page.locator('[data-trow]');
  await expect(rows).toHaveCount(1);
  await page.locator('#chkAll').uncheck();
  await search.fill('');
  await expect(rows.locator('input[type="checkbox"]:checked')).toHaveCount(3);
  await rows.nth(1).getByRole('checkbox').check();
  await rows.nth(0).getByRole('checkbox').click();
  await rows.nth(2).getByRole('checkbox').click({ modifiers: ['Shift'] });
  await expect(rows.locator('input[type="checkbox"]:checked')).toHaveCount(1);
  await page.locator('#chkAll').check();
  const row = rows.nth(1);
  const range = row.getByRole('textbox');
  await range.fill('1-999');
  await expect(range).toHaveClass(/invalid/);
  await expect(row).toContainText('범위 오류');
  await expect(runButton(page)).toBeDisabled();
  await range.fill('1-2');
  await expect(runButton(page)).toBeEnabled();
  const buttons = row.locator('.order-cell button');
  const [up, down] = await Promise.all([buttons.first().boundingBox(), buttons.last().boundingBox()]);
  expect(up!.y).toBe(down!.y);
  await expect(row.getByTitle('문서 전체 90° 회전 (R)')).toBeInViewport({ ratio: 1 });
  await row.locator('.file-name').click();
  await page.keyboard.press('r');
  await expect(row.locator('.tag')).toHaveText('회전됨');
  await search.fill('일치하지않는문자');
  await expect(page.locator('.empty-row')).toContainText('일치하는 파일이 없습니다');
});

test('잠긴 파일은 빈 값을 막고 Enter로 풀며, 손상 파일은 빼고 계속한다', async ({ page }) => {
  await open(page, 'error');
  const password = page.locator('.banner.err input[type="password"]');
  await password.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('비밀번호를 입력해 주세요');
  await password.fill('sample-password');
  await password.press('Enter');
  await expect(password).toHaveCount(0);
  await expect(page.locator('.ins-foot')).toContainText('저장한 파일에는 비밀번호가 없습니다.');
  await view(page, 'board');
  await page.getByRole('combobox', { name: '표시할 문서' }).selectOption('d6');
  await expect(page.locator('.pg-card')).toHaveCount(0);
  await expect(page.locator('.empty-note')).toContainText('손상된 파일');
  await page.getByRole('button', { name: '빼고 계속' }).click();
  await expect(page.getByRole('combobox', { name: '표시할 문서' })).toHaveValue('all');
  await expect(page.locator('.pg-card').first()).toBeVisible();
});

test('합치기 자동 교정은 원본 스캔 1쪽만 바로 세우고 직접 돌린 쪽은 보존한다', async ({ page }) => {
  await open(page, 'default', 'merge');
  await view(page, 'board');
  const autoFix = page.getByRole('checkbox', { name: '저장할 때 누운 쪽 바로 세우기 (1쪽)' });
  await expect(autoFix).not.toBeChecked();
  await autoFix.check();
  const manual = card(page, 'd1_p1').locator('.sheet'), scanned = card(page, 'd1_p2').locator('.sheet');
  await expect(scanned).toHaveAttribute('data-rotation', '90');
  await card(page, 'd1_p1').click();
  await page.keyboard.press('r');
  await expect(manual).toHaveAttribute('data-rotation', '90');
  await expect(autoFix).toBeVisible();
  await autoFix.focus();
  await page.keyboard.press('Control+Enter');
  await expect(done(page)).toContainText('기울어짐 1쪽 자동 교정');
  await expect(manual).toHaveAttribute('data-rotation', '90');
  await expect(scanned).toHaveAttribute('data-rotation', '0');
  await expect(autoFix).toHaveCount(0);
});

// ── 페이지 보드 ─────────────────────────────────────────────────────

test('가상 보드는 186쪽 중 화면 근처만 그리고 끝까지 스크롤된다', async ({ page }) => {
  await open(page, 'stress', 'organize');
  const cards = page.locator('.pg-card'), scroller = page.locator('.board-scroll');
  await expect(cards.first()).toBeVisible();
  expect(await cards.count()).toBeLessThan(60);
  await expect(cards.first()).toHaveAttribute('aria-setsize', '186');
  await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight; });
  const last = page.locator('[data-index="185"]');
  await expect(last).toBeInViewport({ ratio: 1 });
  await expect(last).toContainText('#186');
  expect(await cards.count()).toBeLessThan(60);
  await scroller.evaluate((el) => { el.scrollTop = 0; });
  await page.locator('[data-index="0"]').click();
  await page.keyboard.press('End');
  await expect(last).toBeInViewport({ ratio: 1 });
  await expect(last).toBeFocused();
});

test('포인터로 여러 쪽을 함께 옮기고 Esc로 취소하며 한 번에 되돌린다', async ({ page }) => {
  await open(page, 'default', 'organize');
  const original = ['d1_p1', 'd1_p2', 'd1_p3', 'd1_p4', 'd2_p1'];
  await card(page, 'd1_p1').click();
  await card(page, 'd1_p3').click({ modifiers: ['Control'] });
  await expect(page.locator('.selection-bar')).toContainText('2쪽 선택');

  const from = await center(card(page, 'd1_p1')), to = await center(card(page, 'd1_p4'));
  const drag = async () => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + 3, from.y);
    await expect(page.locator('.drag-ghost')).toHaveCount(0);
    await page.mouse.move(to.box.x + to.box.width - 6, to.y, { steps: 6 });
    await expect(page.locator('.drag-count')).toHaveText('2쪽 이동');
    await expect(page.locator('.insert-line')).toHaveCSS('width', '4px');
    await expect(page.locator('.pg-card.lifted')).toHaveCount(2);
  };
  await drag();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.drag-ghost')).toHaveCount(0);
  expect(await boardOrder(page, 5)).toEqual(original);

  await drag();
  await page.mouse.up();
  await expect.poll(() => boardOrder(page, 5)).toEqual(['d1_p2', 'd1_p4', 'd1_p1', 'd1_p3', 'd2_p1']);
  await expect(page.locator('.selection-bar')).toContainText('2쪽 선택');
  await page.keyboard.press('Control+z');
  await expect.poll(() => boardOrder(page, 5)).toEqual(original);
  await expect(page.getByRole('button', { name: '되돌리기' })).toBeDisabled();
});

test('선택을 해제한 쪽은 제외·회전되지 않고 되돌리기 한 번으로 돌아온다', async ({ page }) => {
  await open(page, 'default', 'organize');
  await card(page, 'd1_p1').click();
  await card(page, 'd1_p3').click({ modifiers: ['Control'] });
  await card(page, 'd1_p3').click({ modifiers: ['Control'] });
  const bar = page.locator('.selection-bar');
  await expect(bar).toContainText('1쪽 선택');
  await bar.getByRole('button', { name: '제외' }).click();
  await expect(page.locator('.pg-card.excluded')).toHaveCount(1);
  await expect(card(page, 'd1_p1')).toHaveClass(/excluded/);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.pg-card.excluded')).toHaveCount(0);
  await page.keyboard.press('r');
  await expect(card(page, 'd1_p1').locator('.sheet')).toHaveAttribute('data-rotation', '90');
  await expect(card(page, 'd1_p3').locator('.sheet')).toHaveAttribute('data-rotation', '0');
});

test('손잡이를 아래 가장자리로 끌면 보드가 스스로 스크롤된다', async ({ page }) => {
  await open(page, 'large', 'organize');
  const scroller = page.locator('.board-scroll');
  const box = (await scroller.boundingBox())!;
  await page.locator('[data-index="0"]').hover();
  const grip = await center(page.locator('[data-index="0"] [data-grip]'));
  await page.mouse.move(grip.x, grip.y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 8, { steps: 5 });
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(900);
  await page.mouse.up();
  await expect.poll(() => page.locator('[data-pgcard="d1_p1"]').getAttribute('data-index').then(Number)).toBeGreaterThan(10);
});

test('키보드와 번호로 쪽을 옮기고, 문서 필터 중에는 잠그며, 섞인 순서를 되돌린다', async ({ page }) => {
  await open(page, 'default', 'organize');
  await card(page, 'd1_p1').click();
  await page.keyboard.press('ArrowRight');
  await expect(card(page, 'd1_p2')).toBeFocused();
  await page.keyboard.press('Control+Shift+ArrowRight');
  await expect.poll(() => boardOrder(page, 3)).toEqual(['d1_p1', 'd1_p3', 'd1_p2']);
  await expect(card(page, 'd1_p2')).toBeFocused();
  await page.getByRole('spinbutton', { name: '옮길 자리 번호' }).fill('14');
  await page.getByRole('button', { name: '번째로 이동' }).click();
  await expect(card(page, 'd1_p2')).toContainText('#14');
  await card(page, 'd1_p1').click();
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Delete');
  await expect(page.locator('.pg-card.excluded')).toHaveCount(2);
  await page.keyboard.press('Delete');
  await expect(page.locator('.pg-card.excluded')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.getByRole('combobox', { name: '표시할 문서' }).selectOption('d3');
  await expect(page.locator('.banner')).toContainText('한 문서만 보는 중');
  await expect(page.locator('[data-grip]')).toHaveCount(0);
  await page.getByRole('button', { name: '전체 보기' }).click();
  await view(page, 'list');
  await expect(page.getByRole('button', { name: '아래로' }).first()).toBeDisabled();
  await page.getByRole('button', { name: '문서 순서로 되돌리기' }).click();
  await expect(page.getByRole('button', { name: '아래로' }).first()).toBeEnabled();
});

async function expectSheetFits(frame: Locator, rotation: number) {
  const sheet = frame.locator('.sheet');
  await expect(sheet).toHaveAttribute('data-rotation', String(rotation));
  const outer = (await sheet.boundingBox())!, image = (await sheet.locator('.sheet-image').boundingBox())!;
  for (const side of ['x', 'y', 'width', 'height'] as const) expect(Math.abs(outer[side] - image[side])).toBeLessThan(1);
  expect(outer.width > outer.height).toBe(rotation % 180 !== 0);
}
test('작은 썸네일은 회전해도 종이 비율을 지키며 틀을 벗어나지 않는다', async ({ page }) => {
  await open(page, 'default');
  const doc = page.locator('.sdoc-card').first();
  await doc.locator('.doc-name').click();
  for (const rotation of [0, 90, 180, 270]) {
    if (rotation) await page.keyboard.press('r');
    await expectSheetFits(doc.locator('.sdoc-thumb'), rotation);
  }
  await view(page, 'table');
  await expectSheetFits(page.locator('.ms-sheet').first(), 270);
});

test('크게 보기 확대 유지, 명령 검색과 키보드 실행', async ({ page }) => {
  await open(page, 'default');
  await view(page, 'board');
  await card(page, 'd1_p1').hover();
  await card(page, 'd1_p1').locator('.pg-zoom-btn').click();
  const lb = page.getByRole('dialog', { name: '페이지 크게 보기' }), sheet = lb.locator('.sheet');
  await expect(sheet).toHaveCSS('height', '600px');
  await lb.getByRole('button', { name: '확대 100%' }).click();
  await lb.getByRole('button', { name: '확대 150%' }).click();
  await expect(sheet).toHaveCSS('height', '1200px');
  await lb.getByRole('button', { name: '오른쪽 90°' }).click();
  await expect(sheet).toHaveCSS('width', '1200px');
  await lb.getByRole('button', { name: '제외' }).click();
  await lb.getByRole('button', { name: '복원' }).click();
  await expect(lb.getByRole('button', { name: '확대 200%' })).toBeVisible();
  await page.keyboard.press('Escape');
  await card(page, 'd1_p3').dblclick();
  await expect(lb).toContainText('#3');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Space');
  await expect(lb).toBeVisible();
  await page.keyboard.press('Escape');

  await page.keyboard.press('Control+k');
  const input = page.getByRole('combobox', { name: '빠른 명령 검색' });
  await input.fill('no-such-command');
  await expect(page.locator('.pal-list')).toContainText('일치하는 명령이 없습니다');
  await input.fill('PNG');
  const selected = page.getByRole('listbox', { name: '명령 목록' }).getByRole('option', { selected: true });
  await expect(selected).toContainText('이미지');
  await input.press('ArrowDown');
  await expect(selected).toContainText('1쪽');
  await input.press('ArrowUp');
  await input.press('Enter');
  await expect(page.locator('[data-tool="image"]')).toHaveAttribute('aria-current', 'page');
});

// ── 나누기와 이미지 ─────────────────────────────────────────────────

test('문서 필터에 맞춰 쪽을 고르고 비례 용량으로 추출한다', async ({ page }) => {
  await open(page, 'default', 'split');
  await expect(runButton(page)).toBeDisabled();
  const filter = page.getByRole('combobox', { name: '표시할 문서' });
  await filter.selectOption('d2');
  await page.getByRole('button', { name: '전체 선택', exact: true }).click();
  await expect(page.locator('.pg-card.picked')).toHaveCount(2);
  await expect(runButton(page)).toHaveText('고른 2쪽을 PDF로 저장');
  await expect(page.locator('#sbStats')).toHaveText('결과 1개 파일 · 2쪽 · 5.4 MB');
  await filter.selectOption('all');
  await card(page, 'd2_p1').click();
  await expect(page.locator('.pg-card.picked')).toHaveCount(1);
  await card(page, 'd2_p1').click();
  await runButton(page).click();
  await expect(done(page)).toContainText('42.8 MB에서 5.4 MB로 · 뺀 쪽 37.4 MB');
  await expect(page.locator('.kept')).toContainText('원본 파일 유지');
});

test('가위선, 번호 입력과 N쪽 분할이 같은 쪽 순서를 사용한다', async ({ page }) => {
  await open(page, 'default', 'split');
  const mode = page.getByRole('combobox', { name: '나누기 방식' });
  await mode.selectOption('cut');
  await page.getByRole('button', { name: '문서 경계마다 자르기' }).click();
  await expect(runButton(page)).toHaveText('PDF 4개로 나눠 저장');
  await expect(page.locator('.track .strip')).toHaveCount(4);
  await page.locator('.cut-div.on').first().click();
  await expect(runButton(page)).toHaveText('PDF 3개로 나눠 저장');
  await mode.selectOption('range');
  const range = page.getByRole('textbox', { name: '추출할 쪽 번호' }), clear = page.getByRole('button', { name: '범위 지우기' });
  await expect(range).toHaveValue('');
  await expect(range).toHaveAttribute('aria-invalid', 'false');
  await expect(page.locator('#range-error')).toHaveCount(0);
  await expect(clear).toHaveCount(0);
  await expect(runButton(page)).toHaveText('추출할 쪽 번호를 입력하세요');
  await range.fill('0-999');
  await expect(range).toHaveClass(/invalid/);
  await expect(page.locator('#range-error')).toHaveText('1–14 범위로 입력');
  await expect(page.locator('#range-error')).toBeInViewport({ ratio: 1 });
  await expect(runButton(page)).toBeDisabled();
  await clear.click();
  await expect(range).toBeFocused();
  await expect(page.locator('#range-error')).toHaveCount(0);
  await range.fill('1,3-4');
  await expect(page.locator('.pg-card.picked')).toHaveCount(3);
  await expect(runButton(page)).toHaveText('고른 3쪽을 PDF로 저장');
  await mode.selectOption('every');
  await page.getByRole('spinbutton', { name: '분할 간격' }).fill('5');
  await expect(runButton(page)).toHaveText('PDF 3개로 나눠 저장');
  await expect(page.locator('.track .strip')).toHaveCount(3);
});

test('이미지 형식·선명도·저장 폴더를 바꾸고 고른 쪽을 저장한다', async ({ page }) => {
  await open(page, 'default', 'image');
  await page.getByRole('radio', { name: /PNG/ }).check();
  await page.getByRole('button', { name: /인쇄용/ }).click();
  await page.getByRole('button', { name: '고른 쪽만' }).click();
  await expect(runButton(page)).toBeDisabled();
  await page.locator('.pg-card').first().click();
  await expect(runButton(page)).toHaveText('PNG 1장 저장');
  await page.getByRole('combobox', { name: '저장 위치' }).selectOption('customFolder');
  await expect(page.getByRole('combobox', { name: '저장 위치' })).toHaveValue('customFolder');
  await page.getByRole('textbox', { name: '저장 파일명' }).fill('선택한_페이지.png');
  await runButton(page).click();
  await expect(done(page)).toContainText('선택한_페이지.png');
  await expect(done(page)).toContainText('300 DPI');
});

// ── 용량 줄이기 ─────────────────────────────────────────────────────

test('원본과 줄인 뒤를 나란히 놓고 배율과 위치를 함께 움직인다', async ({ page }) => {
  await open(page, 'default', 'compress');
  await expect(page.locator('[data-vm="compare"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.compare-file')).toContainText('포트폴리오');
  const sheets = page.locator('.compare-sheet');
  await expect(sheets).toHaveCount(2);
  const styles = () => sheets.evaluateAll((nodes) => nodes.map((el) => {
    const { width, height, transform } = getComputedStyle(el);
    return [width, height, transform].join(' ');
  }));
  const panes = page.locator('.compare-view');
  for (const i of [0, 1]) {
    const [view, sheet] = await Promise.all([panes.nth(i).boundingBox(), sheets.nth(i).boundingBox()]);
    expect(sheet!.height).toBeLessThan(view!.height);
    expect(sheet!.width).toBeLessThan(view!.width);
  }
  await page.getByRole('button', { name: '200%' }).click();
  await expect(sheets).toHaveCount(2);
  const [a, b] = await styles();
  expect(a).toBe(b);
  expect(parseFloat(a)).toBeCloseTo(595 * (96 / 72) * 2, 0);
  const at = await center(panes.nth(1));
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x - 90, at.y - 60, { steps: 4 });
  await page.mouse.up();
  const dragged = await styles();
  expect(dragged[0]).toBe(dragged[1]);
  expect(dragged[0]).not.toBe(a);
  await page.mouse.wheel(0, 200);
  await expect.poll(async () => (await styles())[0]).not.toBe(dragged[0]);
  const wheeled = await styles();
  expect(wheeled[0]).toBe(wheeled[1]);

  await page.getByRole('button', { name: '다음 쪽' }).click();
  await expect(page.locator('.compare-file')).toContainText('2쪽');
  await view(page, 'list');
  await page.getByRole('checkbox', { name: /포트폴리오.*포함/ }).uncheck();
  await view(page, 'compare');
  await expect(page.locator('.compare-file')).toContainText('근로계약서');
  await expect(page.locator('[data-pane="after"] .tag')).toHaveText('글자 유지');
});

test('글자 유지가 기본이며, 목표 미달이면 그림 변환·나누기·그대로 저장을 고를 수 있다', async ({ page }) => {
  await open(page, 'default', 'compress');
  await view(page, 'list');
  for (const name of ['근로계약서', '사업자등록증', '수학학습지']) await page.getByRole('checkbox', { name: new RegExp(name) }).uncheck();
  await view(page, 'compare');
  await page.locator('[data-cp="5mb"]').click();
  const keep = page.getByRole('radio', { name: /글자 유지/ }), raster = page.getByRole('radio', { name: /용량 맞추기/ });
  await expect(keep).toBeChecked();
  const banner = page.locator('.banner.warn'), after = page.locator('[data-pane="after"]');
  await expect(banner).toContainText('글자를 유지하면 12.8 MB입니다');
  await expect(banner).toContainText('목표 5.0 MB보다 7.8 MB 큽니다');
  await expect(after).toContainText('12.8 MB');

  await banner.getByRole('button', { name: '실측 크기로 저장' }).click();
  await expect(done(page)).toContainText('31.6 MB에서 12.8 MB로');
  await expect(done(page)).toContainText('목표 5 MB보다 큽니다. 글자는 그대로 남아 있습니다.');
  await done(page).getByRole('button', { name: '완료 안내 닫기' }).click();

  await banner.getByRole('button', { name: '그림으로 바꿔 맞추기' }).click();
  await expect(raster).toBeChecked();
  await expect(after.locator('.tag')).toHaveText('그림 변환');
  await expect(after).toContainText('4.8 MB');
  await expect(banner).toHaveCount(0);
  await runButton(page).click();
  // The saved size is exactly the compared one, and the choice does not carry over to the next job.
  await expect(done(page)).toContainText('31.6 MB에서 4.8 MB로');
  await expect(done(page)).toContainText('글자 검색과 복사가 안 됩니다');
  await expect(keep).toBeChecked();
  await done(page).getByRole('button', { name: '완료 안내 닫기' }).click();

  await banner.getByRole('button', { name: '3개로 나누기' }).click();
  await expect(page.locator('[data-tool="split"]')).toHaveAttribute('aria-current', 'page');
  await expect(runButton(page)).toHaveText('PDF 3개로 나눠 저장');
  await selectTool(page, 'compress');
  await page.locator('[data-cp="balanced"]').click();
  await expect(keep).toHaveCount(0);
  await page.locator('[data-cp="custom"]').click();
  await page.getByRole('spinbutton', { name: '목표 용량(MB)' }).fill('20');
  await expect(banner).toHaveCount(0);
  await expect(after.locator('.tag')).toHaveText('글자 유지');
});

test('비교한 파일을 연달아 저장해도 실측 크기와 저장본이 같고, 편집하면 다시 비교한다', async ({ page }) => {
  await open(page, 'large', 'compress');
  await page.locator('[data-cp="5mb"]').click();
  const banner = page.locator('.banner.warn'), save = banner.getByRole('button', { name: '실측 크기로 저장' });
  for (let i = 0; i < 2; i++) {
    await expect(save).toBeVisible();
    const size = (await page.locator('[data-pane="after"] figcaption .num').textContent())!;
    await save.click();
    await expect(done(page)).toContainText(size + '로');
    await done(page).getByRole('button', { name: '완료 안내 닫기' }).click();
  }
  await view(page, 'list');
  await page.locator('.sdoc-card .doc-name').click();
  await page.keyboard.press('r');
  await expect(save).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await view(page, 'compare');
  await expect(save).toBeVisible();
});

test('사진에서 PDF로 넘겨도 비교 화면이 창에 맞고, 목표 없는 최대에는 그림 변환 선택이 없다', async ({ page }) => {
  await open(page, 'mixed', 'compress');
  const next = page.getByRole('button', { name: '다음 쪽' }), sheet = page.locator('.compare-sheet').first();
  for (let i = 0; i < 4; i++) await next.click();
  await expect(page.locator('.empty-note')).toContainText('사진은 비교 없이');
  for (let i = 0; i < 2; i++) await next.click();
  await expect(page.locator('.compare-file')).toContainText('수학학습지');
  await expect.poll(async () => (await sheet.boundingBox())!.width).toBeGreaterThan(150);
  const wide = (await sheet.boundingBox())!.height;
  await page.setViewportSize({ width: 1280, height: 640 });
  await expect.poll(async () => (await sheet.boundingBox())!.height).toBeLessThan(wide);
  await expect(page.locator('input[name="text-policy"]')).toHaveCount(2);
  await page.locator('[data-cp="ultra"]').click();
  await expect(page.locator('input[name="text-policy"]')).toHaveCount(0);
});

// ── 비밀번호 ────────────────────────────────────────────────────────

test('비밀번호를 걸고 나면 입력한 값이 화면과 저장소에 남지 않는다', async ({ page }) => {
  await open(page, 'default', 'protect');
  const secret = 'Zx9-비밀번호';
  await expect(page.locator('.callout.warn')).toContainText('비밀번호를 잊으면 복구할 수 없으며');
  const first = page.getByLabel('새 비밀번호'), again = page.getByLabel('한 번 더 입력');
  await expect(first).toHaveAttribute('type', 'password');
  await first.fill(secret);
  await again.fill('다름');
  await expect(page.getByRole('alert').filter({ hasText: '두 비밀번호가 서로 다릅니다' })).toBeVisible();
  await expect(runButton(page)).toBeDisabled();
  await page.getByRole('button', { name: '비밀번호 보기' }).click();
  await expect(first).toHaveAttribute('type', 'text');
  await again.fill(secret);
  await expect(runButton(page)).toHaveText('4개 파일에 비밀번호 걸기');
  await again.press('Enter');
  await expect(done(page)).toContainText('4개 파일에 비밀번호 걸기');
  await expect(first).toHaveValue('');
  await expect(again).toHaveValue('');
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }) + document.documentElement.outerHTML)).not.toContain(secret);
  await first.fill(secret);
  await selectTool(page, 'merge');
  await selectTool(page, 'protect');
  await expect(first).toHaveValue('');
});

test('잠긴 파일의 비밀번호를 확인한 뒤 풀린 사본을 저장한다', async ({ page }) => {
  await open(page, 'error', 'protect');
  await page.locator('[data-protect="unlock"]').click();
  const row = page.locator('[data-protect-doc="d5"]');
  await expect(row).toContainText('비밀번호 필요');
  await expect(runButton(page)).toBeDisabled();
  await row.getByRole('button', { name: '확인' }).click();
  await expect(row.getByRole('alert')).toHaveText('비밀번호를 입력해 주세요');
  await row.locator('input[type="password"]').fill('sample');
  await row.locator('input[type="password"]').press('Enter');
  await expect(row).toContainText('확인됨');
  await expect(runButton(page)).toHaveText('1개 파일 비밀번호 풀기');
  await runButton(page).click();
  await expect(done(page)).toContainText('급여명세서_2026_암호잠금_해제.pdf');
  await expect(row).toContainText('비밀번호 필요');
});

test('일반 도구에서 푼 파일은 도구를 바꾸거나 홈에 가거나 저장하면 다시 잠긴다', async ({ page }) => {
  await open(page, 'error');
  const password = page.locator('.banner.err input[type="password"]');
  const unlock = async () => {
    await expect(password).toHaveValue('');
    await password.fill('sample-password');
    await password.press('Enter');
    await expect(password).toHaveCount(0);
  };
  await unlock();
  await selectTool(page, 'organize');
  await unlock();
  await page.locator('.brand').click();
  await page.getByRole('button', { name: '작업 화면으로' }).click();
  await unlock();
  await runButton(page).click();
  await expect(done(page)).toBeVisible();
  await expect(password).toHaveValue('');
  await password.fill('보내지 않은 값');
  await selectTool(page, 'merge');
  await expect(password).toHaveValue('');
});

// ── 설정, 언어, 테마 ────────────────────────────────────────────────

test('탐색기 우클릭 메뉴는 기본 꺼짐이고 스위치가 실제 상태를 보여 준다', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Control+,');
  const menu = page.getByRole('switch', { name: 'Windows 탐색기 우클릭 메뉴' });
  await expect(menu).toHaveAttribute('aria-checked', 'false');
  await menu.click();
  await expect(menu).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '설정' }).click();
  await expect(menu).toHaveAttribute('aria-checked', 'true');
  await menu.press('Space');
  await expect(menu).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('.settings-about')).toContainText('PDF Toolkit v0.4.0');
});

test('설정에서 언어와 테마를 바꾸면 즉시 반영되고 다시 열어도 유지된다', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '설정' }).click();
  let dialog = page.getByRole('dialog', { name: '설정' });
  const language = dialog.getByRole('group', { name: '언어' }).getByRole('radio', { name: '시스템' });
  await expect(language).toBeChecked();
  await expect(language).toBeFocused();
  await dialog.getByRole('radio', { name: 'English', exact: true }).check();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Settings' })).toBeFocused();
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toHaveText('Drop PDFs or images here');
  await page.reload();
  await expect(title).toHaveText('Drop PDFs or images here');
  await page.getByRole('button', { name: 'Settings' }).click();
  dialog = page.getByRole('dialog', { name: 'Settings' });
  await dialog.getByRole('radio', { name: 'Dark', exact: true }).check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await dialog.getByRole('group', { name: 'Theme' }).getByRole('radio', { name: 'System' }).check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => localStorage.getItem('pdf-toolkit-theme'))).toBeNull();
  await dialog.getByRole('radio', { name: '한국어', exact: true }).check();
  await page.mouse.click(10, 300);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(title).toHaveText('PDF나 사진을 여기에 놓으세요');
});

test('저장된 다크 테마는 첫 화면이 그려지기 전에 적용된다', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.addInitScript(() => {
    localStorage.setItem('pdf-toolkit-theme', 'dark');
    const observer = new MutationObserver(() => {
      if (!document.body) return;
      performance.mark('theme-at-body', { detail: document.documentElement.dataset.theme });
      observer.disconnect();
    });
    observer.observe(document, { subtree: true, childList: true });
  });
  await page.goto('/');
  await expect(page.locator('.hub')).toBeVisible();
  const theme = await page.evaluate(() => (performance.getEntriesByName('theme-at-body')[0] as PerformanceMark).detail);
  expect(theme).toBe('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('작업 중 Esc로 취소하면 결과를 남기지 않는다', async ({ page }) => {
  await open(page, 'stress');
  await runButton(page).click();
  await expect(page.getByRole('progressbar')).toBeVisible();
  await scenario(page, 'default');
  await expect(page.locator('[data-trow]')).toHaveCount(24);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('progressbar')).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('작업을 취소했습니다');
  await expect(done(page)).toHaveCount(0);
});
