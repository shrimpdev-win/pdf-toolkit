import { expect, test as base, type Page } from '@playwright/test';

/** Every test fails on a page error, a console error or a failed request. */
export const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('response', (response) => {
      if (response.status() >= 400) errors.push(response.status() + ' ' + response.url());
    });
    await use(page);
    expect(errors).toEqual([]);
  }
});
export { expect };

export type Scenario = 'default' | 'empty' | 'error' | 'stress' | 'mixed' | 'large';
export async function scenario(page: Page, name: Scenario) {
  await page.waitForFunction(() => '__PDF_TOOLKIT_LOAD_SCENARIO__' in window);
  await page.evaluate((value) => {
    const app = window as unknown as { __PDF_TOOLKIT_LOAD_SCENARIO__: (s: Scenario) => void };
    app.__PDF_TOOLKIT_LOAD_SCENARIO__(value);
  }, name);
}
export async function open(page: Page, name: Scenario, tool?: string) {
  await page.goto('/');
  await scenario(page, name);
  if (tool) await selectTool(page, tool);
}
/** Answers the next file dialog of the browser preview. An empty list means "cancelled". */
export const nextPick = (page: Page, paths: string[]) =>
  page.evaluate((value) => { (window as unknown as { __PDF_TOOLKIT_NEXT_PICK__: string[] }).__PDF_TOOLKIT_NEXT_PICK__ = value; }, paths);

export const runButton = (page: Page) => page.locator('#btnExec');
export const selectTool = (page: Page, name: string) => page.locator('.tool-rail [data-tool="' + name + '"]').click();
export const view = (page: Page, name: string) => page.locator('.subribbon [data-vm="' + name + '"]').click();
export const card = (page: Page, uid: string) => page.locator('[data-pgcard="' + uid + '"]');
/** Page order as shown: virtualised cards are absolutely placed, so DOM order is not reliable. */
export const boardOrder = (page: Page, count: number) => page.locator('[data-pgcard]').evaluateAll((nodes, n) =>
  nodes.map((el) => [Number((el as HTMLElement).dataset.index), (el as HTMLElement).dataset.pgcard!] as const)
    .sort((a, b) => a[0] - b[0]).slice(0, n).map(([, uid]) => uid), count);

/** Rules that hold on every screen, in both themes and languages. Returns readable problems. */
export async function verifyScreen(page: Page, where: string) {
  const issues = await page.evaluate(() => {
    const found: string[] = [];
    const name = (el: Element) => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + '.' + (el.getAttribute('class') ?? '') +
      ' "' + (el.textContent ?? '').trim().slice(0, 24) + '"';
    const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
    const size = (selector: string, side: 'width' | 'height', expected: number) => {
      const rect = box(selector);
      if (!rect || Math.abs(rect[side] - expected) > 0.5) found.push(selector + ' ' + side + ' ' + rect?.[side] + ' ≠ ' + expected);
    };

    if (document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight) found.push('창 전체 스크롤');
    for (const el of document.querySelectorAll('.topbar,.subribbon,.tool-rail,.canvas-scroll,.compare,.notices,.banner,.result-ribbon,.ribbon-text,.ins-body,.ins-foot,.tbl-bar,.tbl-card,.hub,.hub-mat,.hub-tools,.bento,.tile,.trust-strip,.modal-box,.settings-box')) {
      if (el.scrollWidth > el.clientWidth + 1) found.push(name(el) + ' 가로 넘침 ' + (el.scrollWidth - el.clientWidth));
    }
    for (const el of document.querySelectorAll('.hub,.hub-mat,.hub-tools,.bento,.tile')) {
      if (el.scrollHeight > el.clientHeight + 1) found.push(name(el) + ' 세로 넘침 ' + (el.scrollHeight - el.clientHeight));
    }
    for (const el of document.querySelectorAll('button,.tag,.seg > label,.rail-btn span')) {
      if (el.clientWidth && el.scrollWidth > el.clientWidth + 1) found.push(name(el) + ' 글자 잘림 ' + (el.scrollWidth - el.clientWidth));
    }

    const cta = document.querySelector('#btnExec');
    const working = !!document.querySelector('.workspace');
    if (working) {
      const rect = cta!.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      if (rect.top < 0 || rect.bottom > innerHeight || rect.right > innerWidth || (hit !== cta && !hit?.closest('dialog'))) found.push('실행 버튼 가림');
      size('.topbar', 'height', 42);
      size('.subribbon', 'height', 44);
      size('.tool-rail', 'width', innerWidth <= 1080 ? 68 : 84);
      size('.inspector', 'width', innerWidth <= 1080 ? 264 : innerWidth >= 1440 ? 320 : 300);
      size('.result-ribbon', 'height', document.querySelector('.result-ribbon.compact') ? 28 : 50);
      const bar = box('.subribbon')!;
      for (const el of document.querySelectorAll('.subribbon :is(button,select,input)')) {
        const r = el.getBoundingClientRect();
        if (!r.width) continue;
        if (r.top < bar.top || r.bottom > bar.bottom || r.left < bar.left || r.right > bar.right + 0.5) found.push('맥락 바 이탈 ' + name(el));
      }
      for (const el of document.querySelectorAll<HTMLSelectElement>('.subribbon select')) {
        if (el.classList.contains('doc-filter') && el.value !== 'all') continue;
        const copy = el.cloneNode(false) as HTMLSelectElement;
        copy.append(el.selectedOptions[0].cloneNode(true));
        copy.style.cssText = 'position:absolute;visibility:hidden;width:auto;min-width:0;max-width:none;flex:none';
        el.after(copy);
        if (copy.getBoundingClientRect().width > el.getBoundingClientRect().width + 0.5) found.push('선택 상자 글자 잘림 ' + el.selectedOptions[0].text);
        copy.remove();
      }
      const canvas = document.querySelector('main.work > :nth-last-child(2)')!.getBoundingClientRect();
      if (canvas.height < 120) found.push('작업 영역이 너무 낮음 ' + canvas.height);
    }

    const probe = document.createElement('i');
    probe.style.background = 'var(--accent)';
    document.body.append(probe);
    const accent = getComputedStyle(probe).backgroundColor;
    probe.remove();
    for (const el of document.querySelectorAll('button')) {
      if (el !== cta && getComputedStyle(el).backgroundColor === accent) found.push('저장 버튼이 아닌 강조 채움 ' + name(el));
    }
    const weights = new Set<string>();
    for (const el of document.body.querySelectorAll('*')) {
      const weight = getComputedStyle(el).fontWeight;
      if (weight !== '400' && weight !== '700') weights.add(weight + ' ' + name(el));
    }
    found.push(...weights);
    for (const el of document.querySelectorAll('.sheet,.compare-sheet')) {
      const style = getComputedStyle(el);
      const light = style.backgroundColor.match(/\d+/g)!.slice(0, 3).every((n) => Number(n) > 235);
      if (style.borderRadius !== '2px' || !light) { found.push('종이 규칙 위반 ' + style.borderRadius + ' ' + style.backgroundColor); break; }
    }
    if (/\p{Extended_Pictographic}/u.test(document.body.innerText)) found.push('이모지 사용');
    if (document.documentElement.lang === 'en') {
      const visible = [...document.querySelectorAll('button,label,h1,h2,h3,h4,legend,.hint,option')].filter((el) => {
        const text = [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('');
        return /[가-힣]/.test(text) && text.trim() !== '한국어' && !/\.(pdf|jpg|png)/.test(text);
      });
      found.push(...visible.map((el) => '번역 누락 ' + name(el)));
    }
    return found;
  });
  expect(issues, where).toEqual([]);
}
