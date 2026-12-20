import { expect, open, runButton, scenario, selectTool, test, verifyScreen, view, type Scenario } from './helpers';

const views: Record<string, string[]> = {
  merge: ['list', 'board', 'table'], compress: ['compare', 'list', 'table'], organize: ['list', 'board', 'table'],
  split: ['list', 'board', 'table'], image: ['list', 'board', 'table'], protect: []
};

for (const [width, height] of [[960, 640], [1280, 640], [1280, 800], [1600, 920]]) {
  for (const theme of ['light', 'dark'] as const) {
    for (const locale of ['ko', 'en'] as const) {
      test(`${width}×${height} ${theme} ${locale} — 모든 화면에서 넘침·잘림 0, 실행 버튼 노출`, async ({ page }, info) => {
        test.setTimeout(90_000);
        await page.setViewportSize({ width, height });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await page.addInitScript((value) => localStorage.setItem('pdf-toolkit-locale', value), locale);
        await page.goto('/');
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        const shot = async (name: string) => info.attach(name, { body: await page.screenshot(), contentType: 'image/png' });

        await expect(page.locator('.bento button')).toHaveCount(6);
        await verifyScreen(page, '홈');
        await shot('hub');
        await scenario(page, 'stress');
        await page.locator('.brand').click();
        await verifyScreen(page, '파일이 열린 홈');

        for (const name of ['default', 'stress', 'error'] as Scenario[]) {
          await scenario(page, name);
          for (const [tool, modes] of Object.entries(views)) {
            await selectTool(page, tool);
            await verifyScreen(page, [name, tool].join(' '));
            for (const mode of modes) {
              await view(page, mode);
              await verifyScreen(page, [name, tool, mode].join(' '));
            }
          }
        }

        // The widest context bars: every split and image mode, then the selection bar.
        await scenario(page, 'default');
        await selectTool(page, 'split');
        await view(page, 'board');
        const mode = page.locator('.subribbon select').nth(1);
        for (const option of ['pick', 'cut', 'range', 'every']) {
          await mode.selectOption(option);
          if (option === 'range') await page.locator('.split-range').fill('0-999');
          await verifyScreen(page, '나누기 ' + option);
          if (option === 'cut') await shot('split-cut');
        }
        await selectTool(page, 'image');
        await page.locator('.subribbon .seg').nth(1).locator('button').nth(1).click();
        await verifyScreen(page, '이미지 고른 쪽만');
        await selectTool(page, 'organize');
        await page.locator('.pg-card').nth(1).click();
        await expect(page.locator('.selection-bar')).toBeVisible();
        await verifyScreen(page, '쪽 선택 중');
        await selectTool(page, 'compress');
        await page.locator('[data-cp="5mb"]').click();
        await expect(page.locator('.banner.warn')).toBeVisible();
        await expect(page.locator('[data-pane="after"] .tag')).toBeVisible();
        await verifyScreen(page, '목표 미달 비교');
        await shot('compress');
        await selectTool(page, 'protect');
        await page.locator('[data-protect="unlock"]').click();
        await verifyScreen(page, '비밀번호 풀기');

        await selectTool(page, 'merge');
        await view(page, 'list');
        await runButton(page).click();
        await Promise.all([
          expect(page.getByRole('progressbar')).toBeVisible(),
          expect(runButton(page)).toBeDisabled(),
        ]);
        await verifyScreen(page, '작업 중');
        await expect(page.locator('.done-card')).toBeVisible();
        await verifyScreen(page, '완료');
        await shot('done');

        await page.keyboard.press('Control+,');
        await expect(page.getByRole('dialog')).toBeVisible();
        await verifyScreen(page, '설정');
        await page.keyboard.press('Escape');
        await page.keyboard.press('Control+k');
        await verifyScreen(page, '명령 검색');
        await page.keyboard.press('Escape');
        await page.keyboard.press('F1');
        await expect(page.locator('.kbd-pop')).toBeInViewport({ ratio: 1 });
        await verifyScreen(page, '단축키');
        await page.keyboard.press('Escape');
        await view(page, 'board');
        await page.locator('.pg-card').nth(1).dblclick();
        await verifyScreen(page, '크게 보기');
      });
    }
  }
}

test('홈은 960×640에서도 좌우 2열이고 작업 화면의 빈 상태는 안내와 비활성 저장 버튼을 보여 준다', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 640 });
  await page.goto('/');
  const [mat, tools] = await Promise.all([page.locator('.hub-mat').boundingBox(), page.locator('.hub-tools').boundingBox()]);
  expect(mat!.y).toBe(tools!.y);
  expect(mat!.width / tools!.width).toBeCloseTo(1.1, 1);
  for (const tile of await page.locator('.bento button').all()) await expect(tile).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Control+k');
  await page.locator('#cmd-merge').click();
  await expect(page.getByRole('heading', { name: '아직 파일이 없습니다' })).toBeVisible();
  await expect(runButton(page)).toBeDisabled();
  await expect(runButton(page)).toHaveText('파일을 먼저 추가하세요');
  await verifyScreen(page, '빈 작업 화면');
});

test('쪽을 골라도 맥락 바 높이와 보드 위치가 바뀌지 않는다', async ({ page }) => {
  await open(page, 'default', 'organize');
  const place = () => page.locator('.board-scroll').boundingBox();
  const before = await place();
  await page.locator('.pg-card').first().click();
  await expect(page.locator('.selection-bar')).toContainText('1쪽 선택');
  expect(await place()).toEqual(before);
  await page.keyboard.press('Escape');
  await expect(page.locator('.selection-bar')).toHaveCount(0);
  expect(await place()).toEqual(before);
});
