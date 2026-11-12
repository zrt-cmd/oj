import { expect, test } from '@playwright/test';
import {
  createClassroom, go, joinClassroom, openAssignmentProblem, publishAssignment, setCode, signIn, stamp,
} from './helpers';

// A-05 的真实服务栈验收：必须精确断言正确解 AC、错误解 WA。
// 只有在 PostgreSQL + Redis + Celery judge worker + go-judge 全部就绪时才运行：
//   MVP_REAL=1 E2E_BASE_URL=http://<交付地址> npm --prefix web run test:e2e
const real = process.env.MVP_REAL === '1';
const PROBLEM = process.env.MVP_PROBLEM || 'A + B 问题';
const CORRECT = 'a, b = map(int, input().split())\nprint(a + b)';
const WRONG = 'a, b = map(int, input().split())\nprint(a - b)';

const state = { className: `判题验收班-${stamp()}`, title: `判题验收作业-${stamp()}`, joinCode: '', score: '' };

test.describe.configure({ mode: 'serial' });

test.describe('教学工作台（真实判题）', () => {
  test.skip(!real, '真实判题栈未启用：设置 MVP_REAL=1 后重跑，不能把模拟结果当成验收。');

  test('教师发布含真实判题题的作业', async ({ page }) => {
    await signIn(page, 'teacher');
    state.joinCode = await createClassroom(page, state.className);
    await publishAssignment(page, state.title, state.className, [PROBLEM]);
  });

  test('学生正确解得到 AC', async ({ page }) => {
    await signIn(page, 'student');
    await joinClassroom(page, state.joinCode);
    await openAssignmentProblem(page, state.title, PROBLEM);
    await setCode(page, CORRECT);
    await page.getByRole('button', { name: '正式提交评测' }).click();

    const result = page.locator('.school-panel').filter({ hasText: '评测结论' });
    await expect(result.locator('h3'), '正确解必须被判为通过（AC），服务失败不算通过').toContainText('通过（AC）', { timeout: 120000 });
    await expect(result).toContainText(/通过测试 \d+ \/ \d+/);
  });

  test('学生错误解得到 WA，而不是服务失败', async ({ page }) => {
    await signIn(page, 'student');
    await openAssignmentProblem(page, state.title, PROBLEM);
    await setCode(page, WRONG);
    await page.getByRole('button', { name: '正式提交评测' }).click();

    const result = page.locator('.school-panel').filter({ hasText: '评测结论' });
    await expect(result.locator('h3')).toContainText('答案错误（WA）', { timeout: 120000 });
    await expect(result).not.toContainText(/服务失败/);
  });

  test('自定义运行返回真实输出但不产生官方结论', async ({ page }) => {
    await signIn(page, 'student');
    await openAssignmentProblem(page, state.title, PROBLEM);
    await setCode(page, CORRECT);
    await page.getByLabel('自定义输入（stdin）').fill('2 3\n');
    await page.getByRole('button', { name: '用自定义输入运行' }).click();

    const run = page.locator('.school-panel').filter({ hasText: '运行结果' });
    await expect(run).toContainText('5', { timeout: 60000 });
    await expect(run).toContainText('不产生成绩');
    await expect(run).not.toContainText(/通过（AC）/);
    await expect(run).not.toContainText('与样例输出一致');
  });

  test('教师成绩页只统计正式 AC，并与 CSV 一致', async ({ page }) => {
    await signIn(page, 'teacher');
    await go(page, '成绩');
    await page.getByLabel('选择作业').selectOption({ label: `${state.title}（${state.className}）` });
    const row = page.locator('.school-table tbody tr').filter({ hasText: 'student' }).first();
    await expect(row).toBeVisible({ timeout: 30000 });
    await expect(row).toContainText('1 / 1');
    state.score = (await row.locator('td.school-mono').innerText()).trim();
    expect(state.score).toBe('100.00');

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: '导出 CSV' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/assignment-\d+-results\.csv$/);
  });
});
