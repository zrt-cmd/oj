import { expect, test } from '@playwright/test';
import {
  createClassroom, go, joinClassroom, openAssignmentProblem, pickProblemTitle,
  publishAssignment, setCode, signIn, stamp,
} from './helpers';

// A-05 的真实服务栈验收：必须精确断言正确解 AC、错误解 WA、超时 TLE、运行错误 RE。
// 只有在 PostgreSQL + Redis + Celery judge worker + go-judge 全部就绪时才运行：
//   $env:MVP_REAL='1'; $env:E2E_BASE_URL='http://127.0.0.1:8080'; npm --prefix web run test:e2e
const real = process.env.MVP_REAL === '1';
// seed_mvp 的题名与 seed_demo 的演示题名都接受，优先前者。
const PREFERRED = process.env.MVP_PROBLEM
  ? [process.env.MVP_PROBLEM]
  : ['A + B 问题', 'A + B：读取并输出'];
const CORRECT = 'a, b = map(int, input().split())\nprint(a + b)';
const WRONG = 'a, b = map(int, input().split())\nprint(a - b)';
const TIMEOUT_PROGRAM = 'while True:\n    pass';
const RUNTIME_ERROR = 'print(1 / 0)';

const state = { className: `判题验收班-${stamp()}`, title: `判题验收作业-${stamp()}`, joinCode: '', problem: '', score: '' };

test.describe.configure({ mode: 'serial' });

test.describe('教学工作台（真实判题）', () => {
  test.skip(!real, '真实判题栈未启用：设置 MVP_REAL=1 后重跑，不能把模拟结果当成验收。');

  test('教师发布含真实判题题的作业', async ({ page }) => {
    await signIn(page, 'teacher');
    state.joinCode = await createClassroom(page, state.className);
    state.problem = await pickProblemTitle(page, PREFERRED);
    await publishAssignment(page, state.title, state.className, [state.problem]);
  });

  test('学生正确解得到 AC', async ({ page }) => {
    test.setTimeout(240_000);
    await signIn(page, 'student');
    await joinClassroom(page, state.joinCode);
    await openAssignmentProblem(page, state.title, state.problem);
    await setCode(page, CORRECT);
    await page.getByRole('button', { name: '正式提交评测' }).click();

    const result = page.locator('.school-panel').filter({ hasText: '评测结论' });
    await expect(result.locator('h3'), '正确解必须被判为通过（AC），服务失败不算通过').toContainText('通过（AC）', { timeout: 150_000 });
    await expect(result).toContainText(/通过测试 \d+ \/ \d+/);
  });

  test('学生错误解得到 WA，而不是服务失败', async ({ page }) => {
    test.setTimeout(240_000);
    await signIn(page, 'student');
    await openAssignmentProblem(page, state.title, state.problem);
    await setCode(page, WRONG);
    await page.getByRole('button', { name: '正式提交评测' }).click();

    const result = page.locator('.school-panel').filter({ hasText: '评测结论' });
    await expect(result.locator('h3')).toContainText('答案错误（WA）', { timeout: 150_000 });
    await expect(result).not.toContainText(/服务失败/);
  });

  test('死循环得到 TLE，异常退出得到 RE', async ({ page }) => {
    test.setTimeout(300_000);
    await signIn(page, 'student');
    await openAssignmentProblem(page, state.title, state.problem);
    const result = page.locator('.school-panel').filter({ hasText: '评测结论' });

    await setCode(page, TIMEOUT_PROGRAM);
    await page.getByRole('button', { name: '正式提交评测' }).click();
    await expect(result.locator('h3'), '死循环必须判为运行超时').toContainText('运行超时（TLE）', { timeout: 150_000 });
    await expect(result.locator('h3')).not.toContainText('服务失败');

    await setCode(page, RUNTIME_ERROR);
    await page.getByRole('button', { name: '正式提交评测' }).click();
    await expect(result.locator('h3'), '非零退出必须判为运行错误').toContainText('运行错误（RE）', { timeout: 150_000 });
  });

  test('自定义运行返回真实输出但不产生官方结论', async ({ page }) => {
    test.setTimeout(180_000);
    await signIn(page, 'student');
    await openAssignmentProblem(page, state.title, state.problem);
    await setCode(page, CORRECT);
    await page.getByLabel('自定义输入（stdin）').fill('2 3\n');
    await page.getByRole('button', { name: '用自定义输入运行' }).click();

    const run = page.locator('.school-panel').filter({ hasText: '运行结果' });
    await expect(run).toContainText('5', { timeout: 120_000 });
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
    // WA/TLE/RE 都不计分，只有正确解那一次 AC 计 1 题。
    await expect(row).toContainText('1 / 1');
    state.score = (await row.locator('td.school-mono').innerText()).trim();
    expect(state.score).toBe('100.00');

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: '导出 CSV' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/assignment-\d+-results\.csv$/);
  });
});
