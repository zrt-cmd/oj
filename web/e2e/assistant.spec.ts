import { expect, test } from '@playwright/test';

test('访客可通过折环查找语言选择入口', async ({ page }) => {
  await page.goto('/#/');
  await page.getByRole('button', { name: '打开知环助手' }).click();
  await page.getByLabel('给知环发消息').fill('在哪里选语言？');
  await page.getByLabel('发送消息').click();
  await expect(page.getByRole('log')).toContainText('代码编辑');
  await expect(page.getByRole('log').getByRole('link')).toHaveAttribute('href', '#/code');
});

test.describe('已登录助手', () => {
  test.use({ storageState: 'e2e/.auth/student.json' });
  test('学生在高校空间查看自己的作业', async ({ page }) => {
    await page.goto('/#/campus');
    await page.getByText('学生视图', { exact: true }).first().waitFor();
    await page.getByRole('button', { name: '打开知环助手' }).click();
    await page.getByLabel('给知环发消息').fill('我的作业有哪些？');
    await page.getByLabel('发送消息').click();
    await expect(page.getByRole('log')).toContainText('平台查询');
    await expect(page.getByRole('log').getByRole('link')).toHaveAttribute('href', '#/campus');
  });

  test('真实 Flash 读截图后能接着回答', async ({ page }) => {
    test.skip(process.env.E2E_LIVE_FLASH !== '1', '仅在显式开启真实模型验收时产生费用');
    test.setTimeout(130_000);
    await page.goto('/#/code');
    await expect(page.getByRole('button', { name: /student.*学生/ }).first()).toBeVisible();
    await page.getByLabel('打开知环助手').click();
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 450; canvas.height = 100;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 450, 100);
      ctx.fillStyle = 'black'; ctx.font = 'bold 40px sans-serif';
      ctx.fillText('Result: 57362', 16, 65);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await page.getByLabel('选择截图').setInputFiles({ name: 'result.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
    await expect(page.getByAltText('待发送截图')).toBeVisible();
    await page.getByLabel('给知环发消息').fill('读出这张运行结果截图上的五位数字，只回复数字。');
    const finished = page.waitForResponse(async r => r.request().method()==='GET' && r.url().includes('/assistant/messages/')
      && (await r.json()).status === 'succeeded', { timeout: 60000 });
    await page.getByLabel('发送消息').click();
    await finished;
    await expect(page.getByRole('log')).toContainText('57362');
    await page.getByLabel('给知环发消息').fill('把刚才的五位数字加一，只回复结果。');
    await page.getByLabel('发送消息').click();
    await expect(page.getByRole('log')).toContainText('57363', { timeout: 55000 });
  });

  test('云码选中代码求助、附上实际运行结果、正式判题', async ({ page }) => {
    test.skip(process.env.E2E_LIVE_FLASH !== '1', '需要真实模型和本地判题服务');
    test.setTimeout(140000);
    const bank = await (await page.request.get('/api/v1/problems/?q=intro-a-plus-b')).json();
    const problem = bank.results.find((p: { slug: string }) => p.slug === 'intro-a-plus-b');
    await page.goto('/#/code/' + problem.id);
    await page.getByLabel('编程语言').selectOption('python');
    const editor = page.locator('.cm-content');
    await editor.fill('a, b = map(int, input().split())\nprint(a-b)');
    await editor.press('Control+a');
    await page.getByRole('button', { name: '附上选中代码' }).click();
    await expect(page.getByLabel('移除附带内容')).toContainText('代码');
    await page.getByLabel('给知环发消息').fill('为什么与这道加法题的样例不一致？请提示我一个检查点。');
    await page.getByLabel('发送消息').click();
    await expect(page.getByRole('log').locator('p').last()).toContainText(/减|运算符|减号|a\s*-\s*b/, { timeout: 55000 });
    await page.getByLabel('收起助手').click();
    await page.getByLabel('自定义输入（stdin）').fill('3 1');
    await page.getByRole('button', { name: '运行', exact: true }).click();
    await expect(page.getByLabel('运行结果', { exact: true })).toContainText('运行完成', { timeout: 20000 });
    await page.getByRole('button', { name: '附上运行结果' }).click();
    await page.getByLabel('给知环发消息').fill('本次运行的实际输出是什么？请读出数字。');
    await page.getByLabel('发送消息').click();
    await expect(page.getByRole('log').locator('p').last()).toContainText('2', { timeout: 55000 });
    await page.getByLabel('收起助手').click();
    await page.getByRole('button', { name: '提交评测' }).click();
    await expect(page.getByRole('region', { name: '提交结果' })).toContainText('WA', { timeout: 20000 });
    await page.getByRole('button', { name: '向知环询问这次评测' }).click();
    await expect(page.getByLabel('移除附带内容')).toContainText('评测结论');
    await page.getByLabel('给知环发消息').fill('用两个英文字母读出我本次正式提交的评测结论。');
    await page.getByLabel('发送消息').click();
    await expect(page.getByRole('log').locator('p').last()).toContainText('WA', { timeout: 55000 });
  });
});
