import { expect, test } from '@playwright/test';
import {
  createClassroom, expectNoHorizontalScroll, go, joinClassroom, openAssignmentProblem,
  setCode, signIn, stamp,
} from './helpers';

// 开发/接口模式验收：没有 go-judge 时，提交只能停在排队或服务失败。
// 本文件允许“服务失败”，但绝不允许页面出现伪造的通过或答案错误；
// 真实 AC/WA 的精确断言在 mvp-real.spec.ts。
const state = {
  className: `浏览器验收班-${stamp()}`,
  title: `验收作业-${stamp()}`,
  joinCode: '',
  problems: [] as string[],
  marker: `草稿标记-${stamp()}`,
  submissionId: '',
};

test.describe.configure({ mode: 'serial' });

test.describe('教学工作台（开发/接口模式）', () => {
  test('教师建班并发布含两道题的作业', async ({ page }) => {
    await signIn(page, 'teacher');
    await expect(page.locator('.school-nav nav').getByRole('link', { name: '题库', exact: true })).toBeVisible();
    state.joinCode = await createClassroom(page, state.className);

    await go(page, '布置作业');
    const labels = page.locator('.school-picker label');
    const count = await labels.count();
    expect(count, '至少需要两道已发布的在线题（B-05）').toBeGreaterThanOrEqual(2);
    // 只选带公开样例的题：没有样例的题会在做题页提示“暂未提供公开样例”，不适合做验收。
    const usable: number[] = [];
    for (let index = 0; index < count && usable.length < 2; index += 1) {
      const text = await labels.nth(index).innerText();
      if (Number(/(\d+)\s*组公开样例/.exec(text)?.[1] ?? '0') > 0) usable.push(index);
    }
    expect(usable.length, '需要两道带公开样例的题').toBe(2);
    for (const index of usable) {
      const text = await labels.nth(index).innerText();
      state.problems.push(text.replace(/^#\d+\s*/, '').split('\n')[0].trim());
      await labels.nth(index).locator('input').check();
    }
    await page.getByLabel('作业名称').fill(state.title);
    await page.getByLabel('作业所属班级').selectOption({ label: state.className });
    await page.getByRole('button', { name: '确认发布' }).click();
    await expect(page.getByText(/作业已发布到/)).toBeVisible();

    await go(page, '作业');
    const card = page.locator('.school-assignment').filter({ hasText: state.title });
    await expect(card).toBeVisible();
    await expect(card.locator('.school-problem-links button')).toHaveCount(2);
    await page.reload();
    await expect(page.locator('.school-assignment').filter({ hasText: state.title })).toBeVisible();
  });

  test('学生用班级码入班并打开作业题目', async ({ page }) => {
    await signIn(page, 'student');
    await joinClassroom(page, state.joinCode);
    await openAssignmentProblem(page, state.title, state.problems[0]);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(state.problems[0]);
    await expect(page.getByRole('heading', { name: '题目描述' })).toBeVisible();
    await expect(page.locator('.school-sample').first()).toBeVisible();
  });

  test('运行与正式提交分离，且不出现伪造结论', async ({ page }) => {
    await signIn(page, 'student');
    await openAssignmentProblem(page, state.title, state.problems[0]);

    await setCode(page, 'a, b = map(int, input().split())\nprint(a + b)');
    await page.getByLabel('自定义输入（stdin）').fill('1 2\n');
    await page.getByRole('button', { name: '用自定义输入运行' }).click();

    const runPanel = page.locator('.school-panel').filter({ hasText: '运行结果' });
    await expect(runPanel).toBeVisible();
    // 开发模式没有沙箱：要么给出真实输出，要么明确显示服务失败，不能伪装成功。
    await expect(runPanel.getByText(/沙箱状态|运行服务暂不可用|服务失败/)).toBeVisible({ timeout: 20000 });
    await expect(runPanel).not.toContainText(/通过（AC）/);

    await page.getByRole('button', { name: '正式提交评测' }).click();
    const result = page.locator('.school-panel').filter({ hasText: '评测结论' });
    await expect(result).toBeVisible({ timeout: 20000 });
    await expect(result).toContainText(/提交编号/);
    await expect(result.locator('h3')).not.toContainText(/通过|答案错误/);
    await expect(result).toContainText(/排队中|评测中|服务失败|评测完成/);

    state.submissionId = (await result.locator('code').getAttribute('title')) ?? '';
    expect(state.submissionId).toMatch(/^[0-9a-f-]{36}$/);
  });

  test('刷新后同一提交编号仍可复核', async ({ page }) => {
    await signIn(page, 'student');
    await go(page, '提交记录');
    const row = page.locator('.school-history-row').filter({ hasText: state.problems[0] }).first();
    await expect(row).toBeVisible();
    await row.click();
    await expect(page.locator('.school-detail')).toContainText(state.submissionId.slice(0, 8));
  });

  test('换账号不泄露上一账号的草稿', async ({ page }) => {
    await signIn(page, 'student');
    await openAssignmentProblem(page, state.title, state.problems[0]);
    await setCode(page, `# ${state.marker}\nprint(1)`);

    await page.getByRole('button', { name: '退出', exact: true }).click();
    await signIn(page, 'teacher');
    await openAssignmentProblem(page, state.title, state.problems[0]);
    // 教师端不渲染学生编辑器，页面里也不应出现学生草稿内容。
    await expect(page.getByText('教师视图只显示题面与代码区；提交由学生完成。')).toBeVisible();
    await expect(page.locator('.school-main')).not.toContainText(state.marker);
  });

  test('手机 390px 关键操作可用且不横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, 'student');
    await openAssignmentProblem(page, state.title, state.problems[0]);
    await expect(page.getByRole('button', { name: '正式提交评测' })).toBeVisible();
    await expectNoHorizontalScroll(page);
    await go(page, '题库');
    await expectNoHorizontalScroll(page);
  });
});
