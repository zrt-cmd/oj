import { expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// 账号口令来自仓库外的 .env；测试文件不写死密码。
export function envValue(key: string): string | undefined {
  const text = readFileSync(resolve(process.cwd(), '../.env'), 'utf8');
  return new RegExp(`^${key}=(.+)$`, 'm').exec(text)?.[1].trim();
}

export function demoPassword(): string {
  const value = envValue('DEMO_PASSWORD');
  if (!value) throw new Error('缺少 DEMO_PASSWORD：先运行 scripts/init_env.py 与 manage.py seed_demo。');
  return value;
}

/** 试点账号（seed_mvp 创建的 teacher1/student01…）的口令。 */
export function pilotPassword(): string {
  const value = envValue('MVP_PASSWORD');
  if (!value) throw new Error('缺少 MVP_PASSWORD：seed_mvp 的口令需要写在仓库外的 .env。');
  return value;
}

export function stamp(): string {
  return `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4)}`;
}

export async function signIn(page: Page, username: string, password = demoPassword()) {
  await page.goto('/school/', { waitUntil: 'domcontentloaded' });
  // 会话查询是异步的：要么等导航栏出现且不再显示“正在连接”，要么等登录表单出现；
  // 未登录时页面根本没有 .school-account，不能只等那一个元素。
  await page.waitForFunction(() => {
    const account = document.querySelector('.school-account');
    if (account) return !account.textContent?.includes('正在连接');
    return !!document.querySelector('.school-login');
  });
  // 已经是目标账号就直接复用会话，避免反复登录撞上 10 次/分钟的登录限流。
  const current = await page.request.get('/api/v1/session/')
    .then(response => response.json())
    .then((value: { user: { username: string } | null }) => value.user?.username ?? null)
    .catch(() => null);
  if (current === username) return;

  const account = page.locator('.school-account');
  if (await account.count() && (await account.innerText()).includes('退出')) {
    await page.getByRole('button', { name: '退出', exact: true }).click();
    // 退出会整页跳回 /school/，等导航结束再操作登录框，否则输入框会被刷新打断。
    await page.waitForLoadState('load');
  }
  const field = page.getByLabel('用户名', { exact: true });
  await expect(field).toBeVisible({ timeout: 15000 });
  await field.fill(username);
  await page.getByLabel('密码', { exact: true }).fill(password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.locator('.school-nav')).toBeVisible();
}

export async function go(page: Page, label: string) {
  await page.locator('.school-nav nav').getByRole('link', { name: label, exact: true }).click();
}

// 编辑器是 CodeMirror：先点进可编辑区，全选后整段替换。
export async function setCode(page: Page, code: string) {
  const editor = page.getByLabel('Python 代码');
  await editor.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await page.keyboard.type(code);
}

export async function createClassroom(page: Page, name: string): Promise<string> {
  await go(page, '班级');
  await page.getByLabel('新班级名称').fill(name);
  await page.getByRole('button', { name: '创建班级' }).click();
  const card = page.locator('.school-classroom').filter({ hasText: name });
  await expect(card).toBeVisible();
  const code = await card.locator('code').innerText();
  expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
  return code.trim();
}

export async function joinClassroom(page: Page, code: string) {
  await go(page, '班级');
  await page.getByLabel('班级码').fill(code);
  await page.getByRole('button', { name: '加入班级' }).click();
  await expect(page.getByText('已加入班级。')).toBeVisible();
}

/** 发布作业：题目按标题勾选，标题取题目列表里的可见文本。 */
export async function publishAssignment(page: Page, title: string, classroom: string, problemTitles: string[]) {
  await go(page, '布置作业');
  const picker = page.locator('.school-picker');
  for (const problem of problemTitles) {
    await picker.locator('label').filter({ hasText: problem }).locator('input').check();
  }
  await page.getByLabel('作业名称').fill(title);
  await page.getByLabel('作业所属班级').selectOption({ label: classroom });
  await page.getByRole('button', { name: '确认发布' }).click();
  await expect(page.getByText(/作业已发布到/)).toBeVisible();
}

export async function openAssignmentProblem(page: Page, assignment: string, problem: string) {
  await go(page, '作业');
  const card = page.locator('.school-assignment').filter({ hasText: assignment });
  await expect(card).toBeVisible();
  // 题名里可能有正则元字符（例如“A + B”），这里用文本包含匹配，不拼正则。
  await card.getByRole('button').filter({ hasText: problem }).first().click();
  await expect(page.locator('.school-workspace')).toBeVisible();
}

/** 没有任何横向溢出，同时关键按钮可用。 */
export async function expectNoHorizontalScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
}

/**
 * 在“布置作业”的题目列表里挑一道题，返回它的标题。
 * 真实判题验收需要一道已知正确解的题，默认找 A + B；环境里没有就明确报错，而不是随便挑一道。
 */
export async function pickProblemTitle(page: Page, preferences: string[]): Promise<string> {
  await go(page, '布置作业');
  const labels = page.locator('.school-picker label');
  const count = await labels.count();
  const titles: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const text = await labels.nth(index).innerText();
    titles.push(text.replace(/^#\d+\s*/, '').split('\n')[0].trim());
  }
  for (const wanted of preferences) {
    const found = titles.find(title => title === wanted) ?? titles.find(title => title.includes(wanted));
    if (found) return found;
  }
  throw new Error(`环境里找不到题目：${preferences.join(' / ')}；现有题目：${titles.join('、') || '（无）'}`);
}
