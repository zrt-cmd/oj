import { test } from '@playwright/test';
import { resolve } from 'node:path';
import { go, openAssignmentProblem, pilotPassword, setCode, signIn } from './helpers';

// 验收取证脚本：只在显式设置 MVP_EVIDENCE=1 时运行，截图落在 web/artifacts/evidence/。
// 使用 seed_mvp 创建的试点账号（teacher1/student01），页面里带真实的班级、作业与成绩。
// 产物用于 J3/J5/J6/J7 的页面证据；真实学生数据不得提交。
const enabled = process.env.MVP_EVIDENCE === '1';
const out = resolve(process.cwd(), 'artifacts', 'evidence');
const student = process.env.MVP_STUDENT || 'student01';
const teacher = process.env.MVP_TEACHER || 'teacher1';

test.describe('页面取证', () => {
  test.skip(!enabled, '设置 MVP_EVIDENCE=1 后运行才会生成截图。');

  test('桌面与手机关键页面截图', async ({ page }) => {
    test.setTimeout(180_000);
    const password = pilotPassword();

    await page.setViewportSize({ width: 1366, height: 900 });
    await signIn(page, student, password);
    await page.locator('.school-bank-row').first().waitFor();
    await page.screenshot({ path: `${out}/01-bank-1366.png`, fullPage: true });

    await go(page, '作业');
    await page.locator('.school-assignment').first().waitFor();
    await page.screenshot({ path: `${out}/02-assignments-1366.png`, fullPage: true });

    const card = page.locator('.school-assignment').first();
    const assignmentTitle = (await card.locator('h2').innerText()).trim();
    await card.locator('.school-problem-links button').first().click();
    await page.locator('.school-workspace').waitFor();
    await setCode(page, 'a, b = map(int, input().split())\nprint(a + b)');
    await page.screenshot({ path: `${out}/03-workspace-1366.png`, fullPage: true });

    await go(page, '提交记录');
    await page.screenshot({ path: `${out}/04-history-1366.png`, fullPage: true });

    await go(page, '进度');
    await page.screenshot({ path: `${out}/05-progress-1366.png`, fullPage: true });

    await page.setViewportSize({ width: 390, height: 844 });
    await openAssignmentProblem(page, assignmentTitle, '');
    await page.screenshot({ path: `${out}/06-workspace-390.png`, fullPage: true });

    await page.setViewportSize({ width: 1366, height: 900 });
    await signIn(page, teacher, password);
    await go(page, '成绩');
    await page.locator('.school-table tbody tr').first().waitFor();
    await page.screenshot({ path: `${out}/07-results-1366.png`, fullPage: true });

    await go(page, '布置作业');
    await page.screenshot({ path: `${out}/08-publish-1366.png`, fullPage: true });
  });
});
