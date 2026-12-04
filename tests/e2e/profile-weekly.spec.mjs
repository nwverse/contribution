import { test, expect, open, BOARD, LAST, RULES, weekValue, mag } from './fixtures.mjs';

const weekStart = (i) => BOARD.weeks[i].start;
const weekShort = (i) => new Date(weekStart(i) + RULES.tzOffsetHours * 3600000).toISOString().slice(5, 10);
const composition = (page) => page.getByRole('region', { name: '魔力构成', exact: true });

async function detailBoard(page, login) {
  const board = structuredClone(BOARD);
  const p = board.people.find((x) => x.login === login);
  const trae = RULES.models.find((m) => m.key === 'trae');
  p.weeklyDetail = [LAST - 1, LAST].map((i) => {
    const bonus = weekValue(p, weekStart(i));
    const model = i === LAST ? 0.5 : -0.2;
    return {
      week: weekStart(i), bonus, pr: bonus - model - 1, model, collab: 1,
      rawPr: 24, rawModel: model * 2, rawCollab: 1.2,
      merged: 4, lines: 1080, commits: 12, direct: 2, directLines: 14,
      stylePrs: 1, styleCut: 0.18, collabCount: 2, issuesFiled: 1,
      prCommentOnly: 1, models: [{ label: trae.label, count: 4 }, { label: RULES.modelNone.label, count: 2 }],
    };
  });
  await page.route('**/data/board.json', (route) => route.fulfill({ json: board }));
  return { p, trae };
}

test('档案构成与柱图双向联动，切周控件和柱图保留键盘焦点 @mobile', async ({ page }) => {
  const { p, trae } = await detailBoard(page, 'frog-03');
  await open(page, `/profile.html?week=${weekShort(LAST - 1)}#u=${p.login}`);
  const comp = composition(page), select = comp.getByRole('combobox', { name: '选择周' });
  const chart = page.locator('#wkHost .chart'), legend = page.locator('#wkLegend');
  const selected = chart.locator('.col[fill="var(--yolk-deep)"]');
  const current = chart.locator('.col[fill="var(--leaf)"]');
  await expect(comp.getByRole('radio', { name: '单周' })).toBeChecked();
  await expect(select).toHaveValue(String(LAST - 1));
  await expect(select.locator('option').first()).toContainText(`本周 · 11月2日 – 8日（+${mag(weekValue(p, weekStart(LAST)))}）`);
  await expect(comp.getByText(/当周第/)).toBeVisible();
  await expect(comp.locator('.cv.neg')).toContainText('−0.2');
  await expect(comp.getByText(`${trae.label} (×${trae.weight}) × 4`)).toBeVisible();
  await expect(comp.getByText(/直接推送 2 个 commit（14 行）.*减分 −0.18/)).toBeVisible();
  await expect(comp.getByText(`单纯他人 PR 评论 1 次 ×${RULES.score.prCommentWeight}`, { exact: false })).toBeVisible();
  await expect(comp.locator('.sbar i').first()).toHaveAttribute('data-tip-html', /已扣模型系数 0.2/);
  await expect(comp.locator('.meter.sm')).toHaveCount(2);
  const prCard = comp.locator('.comp3-week > div').first();
  const history = p.weeklyDetail[0];
  await expect(prCard.locator('.cv')).toContainText(mag(history.pr));
  await expect(prCard.locator('.fold')).toContainText('PR + 模型原始分 23.6');
  await expect(prCard.locator('.meter i')).toHaveAttribute('style', `width:${((history.pr + history.model) / RULES.weeklyScoreCaps.pr * 100).toFixed(1)}%`);
  await expect(legend.getByText('已选周')).toBeVisible();
  await expect(selected).toHaveCount(1);
  await expect(current).toHaveCount(1);

  await comp.getByRole('radio', { name: '累计' }).click();
  await expect(select).toBeHidden();
  await expect(comp.getByText(/每个合入 PR 的原始分/)).toBeVisible();
  await expect(comp.getByText(`C 为当周协作权重之和 × ${RULES.score.collab}；单纯在他人 PR 下评论按 ×${RULES.score.prCommentWeight} 折算`, { exact: false })).toBeVisible();
  await expect(selected).toHaveCount(0);
  await expect(legend.getByText('已选周')).toHaveCount(0);

  await chart.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(chart).toBeFocused();
  await expect(select).toHaveValue(String(LAST - 1));
  await expect(selected).toHaveCount(1);

  await current.click();
  await expect(select).toHaveValue(String(LAST));
  const thisWeek = p.weeklyDetail[1];
  await expect(prCard.locator('.cv')).toContainText(mag(thisWeek.pr));
  await expect(comp.locator('.comp3-week > div').nth(1).locator('.cv')).toContainText('+0.5');
  await expect(prCard.locator('.fold')).toContainText('PR + 模型原始分 25.0');
  await expect(prCard.locator('.meter i')).toHaveAttribute('style', `width:${((thisWeek.pr + thisWeek.model) / RULES.weeklyScoreCaps.pr * 100).toFixed(1)}%`);
  await expect(comp.getByRole('button', { name: '下一周' })).toBeDisabled();
  await expect(comp.getByRole('button', { name: '回本周' })).toBeHidden();
  const prev = comp.getByRole('button', { name: '上一周' });
  await prev.click();
  await prev.focus();
  await page.keyboard.press('ArrowRight');
  await expect(select).toHaveValue(String(LAST - 1));
  await select.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page).toHaveURL(/#u=frog-03$/);
  await select.selectOption(String(LAST - 1));
  await comp.getByRole('button', { name: '回本周' }).click();
  await expect(select).toHaveValue(String(LAST));

  await select.selectOption(String(LAST - 1));
  await page.getByRole('button', { name: /下一位：frog-04/ }).click();
  await expect(page).toHaveURL(/\/profile\.html#u=frog-04$/);
  await expect(select).toHaveValue(String(LAST));
});

test('hash 导航读取链接中的历史周，同一贡献者也重新应用 URL，应用内换人回本周', async ({ page }) => {
  await open(page, `/profile.html?week=${weekShort(LAST - 1)}#u=frog-03`);
  const select = composition(page).getByRole('combobox', { name: '选择周' });
  const path = `/profile.html?week=${weekShort(LAST - 1)}#u=frog-10`;
  await page.goto(path);
  await expect(select).toHaveValue(String(LAST - 1));
  await expect(page).toHaveURL(new RegExp(`week=${weekShort(LAST - 1)}#u=frog-10$`));
  await expect(page.locator('#wkHost .col[fill="var(--yolk-deep)"]')).toHaveCount(1);

  await composition(page).getByRole('radio', { name: '累计' }).click();
  await page.evaluate((week) => {
    const url = new URL(location.href);
    url.searchParams.set('week', week);
    history.replaceState(history.state, '', url);
    dispatchEvent(new HashChangeEvent('hashchange'));
  }, weekShort(LAST - 2));
  await expect(select).toHaveValue(String(LAST - 2));
  await expect(composition(page).getByRole('radio', { name: '单周' })).toBeChecked();

  await page.getByRole('button', { name: /下一位：frog-11/ }).click();
  await expect(select).toHaveValue(String(LAST));
  await expect(page).not.toHaveURL(/[?&]week=/);
});

for (const bonus of [0, 0.004]) {
  for (const activity of ['merged', 'direct', 'collabCount']) {
    test(`单周 ${activity} 活动在魔力 ${bonus} 时展示构成，零总分无百分比 @mobile`, async ({ page }) => {
      const board = structuredClone(BOARD);
      const p = board.people.find((p) => p.login === 'frog-03');
      const detail = { ...p.weeklyDetail.at(-1), bonus, pr: 0, model: 0, collab: bonus, rawPr: 0, rawModel: 0, rawCollab: bonus,
        merged: 0, direct: 0, collabCount: 0, issuesFiled: 0, prCommentOnly: 0, [activity]: 1 };
      p.weekly = p.weekly.map(([week, value]) => [week, week === detail.week ? bonus : value]);
      p.weeklyDetail = [detail];
      await page.route('**/data/board.json', (route) => route.fulfill({ json: board }));
      await open(page, `/profile.html#u=${p.login}`);
      const comp = composition(page);
      await expect(comp.locator('.comp3-week > div')).toHaveCount(3);
      await expect(comp.getByText('这一周没有拿到魔力')).toHaveCount(0);
      await expect(comp.locator('.wk-score .big')).toHaveText(`${bonus > 0 ? '+' : ''}0.0`);
      if (bonus === 0) await expect(comp.locator('.share')).toHaveText(['占比 —', '占比 —', '占比 —']);
      await expect(comp).not.toContainText(/NaN|Infinity/);
    });
  }
}

test('档案构成限制在首次贡献周，零分周可跳转，旧快照保留周总分', async ({ page }) => {
  const board = structuredClone(BOARD);
  const p = board.people.find((x) => x.login === 'frog-10');
  delete p.weeklyDetail;
  const first = board.weeks.findLastIndex((w) => w.start <= p.firstAt);
  await page.route('**/data/board.json', (route) => route.fulfill({ json: board }));
  await open(page, `/profile.html?week=${weekShort(0)}#u=${p.login}`);
  const comp = composition(page), select = comp.getByRole('combobox', { name: '选择周' });
  await expect(select).toHaveValue(String(first));
  await expect(select.locator('option')).toHaveCount(LAST - first + 1);
  await expect(comp.getByRole('button', { name: '上一周' })).toBeDisabled();

  await comp.getByRole('button', { name: '回本周' }).click();
  await expect(comp.getByText('这一周没有拿到魔力')).toBeVisible();
  await comp.getByRole('button', { name: '查看全部累计' }).click();
  await expect(comp.getByRole('radio', { name: '累计' })).toBeFocused();
  await expect(comp.getByText(/每个合入 PR 的原始分/)).toBeVisible();

  await comp.getByRole('radio', { name: '单周' }).click();
  await comp.getByRole('button', { name: /跳到最近活跃周/ }).click();
  await expect(select).toHaveValue(String(LAST - 1));
  await expect(comp.getByText(/当前数据快照暂不含单周成分明细/)).toBeVisible();
  await expect(comp.locator('.wk-score .big')).toHaveText(`+${mag(weekValue(p, weekStart(LAST - 1)))}`);
});

for (const theme of ['light', 'dark']) {
  test(`档案单周构成在 ${theme} 主题达到文字与图表对比度，窄屏无横向溢出 @mobile`, async ({ page, isMobile }) => {
    if (isMobile) await page.setViewportSize({ width: 320, height: 680 });
    const { p } = await detailBoard(page, 'frog-03');
    await open(page, `/profile.html?theme=${theme}&week=${weekShort(LAST - 1)}#u=${p.login}`);
    const comp = composition(page);
    await expect(comp.locator('.comp3-week')).toBeVisible();
    const result = await comp.evaluate((section) => {
      const drawer = section.closest('.drawer');
      const css = getComputedStyle(drawer);
      const surface = css.backgroundColor;
      const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
      const luminance = (color) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => {
          const c = v / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const contrast = (a, b) => {
        const x = luminance(a), y = luminance(b);
        return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
      };
      const card = getComputedStyle(section.querySelector('.comp3-week > div')).backgroundColor;
      const cardText = [...section.querySelectorAll('.comp3-week :is(.cv, .cd, .key, .share)')].map((el) => contrast(getComputedStyle(el).color, card));
      const select = section.querySelector('.wk-sel');
      const picker = getComputedStyle(select);
      const barColors = [...section.querySelectorAll('.comp3-week .key')].map((el) => contrast(getComputedStyle(el, '::before').backgroundColor, surface));
      const columns = [...drawer.querySelectorAll('#wkHost .col:not([fill="var(--viz-muted)"])')].map((el) => {
        const { fill, stroke } = getComputedStyle(el);
        return Math.max(contrast(fill, surface), stroke === 'none' ? 0 : contrast(stroke, surface));
      });
      const sizes = [section, ...section.querySelectorAll('.wk-pick, .comp3-week > div'), drawer.querySelector('#pfBody')];
      return {
        text: Math.min(contrast(picker.color, picker.backgroundColor), ...cardText),
        chart: Math.min(...barColors, ...columns),
        overflow: Math.max(...sizes.map((el) => el.scrollWidth - el.clientWidth)),
        drawer: drawer.offsetWidth,
      };
    });
    expect(result.text).toBeGreaterThanOrEqual(4.5);
    expect(result.chart).toBeGreaterThanOrEqual(3);
    expect(result.overflow).toBe(0);
    expect(result.drawer).toBe(isMobile ? 320 : 600);
  });
}
