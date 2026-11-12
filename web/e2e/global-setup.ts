import { mkdirSync } from 'node:fs';
import { request } from '@playwright/test';
import type { FullConfig } from '@playwright/test';
import { demoPassword } from './helpers';

// 整个验收过程只登录两次，复用会话状态。
// 原因：登录接口有 10 次/分钟的限流，逐个用例重新登录既慢又会撞上限流，
// 而限流本身是真实存在的产品约束（机房 NAT 下整班同时登录更明显）。
export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0]?.use?.baseURL ?? 'http://127.0.0.1:5173';
  mkdirSync('e2e/.auth', { recursive: true });
  for (const [file, username] of [['teacher', 'teacher'], ['student', 'student']] as const) {
    const context = await request.newContext({ baseURL });
    const session = await (await context.get('/api/v1/session/')).json();
    const response = await context.post('/api/v1/login/', {
      data: { username, password: demoPassword() },
      headers: { 'X-CSRFToken': session.csrfToken },
    });
    if (!response.ok()) throw new Error(`准备 ${username} 会话失败：${response.status()} ${await response.text()}`);
    await context.storageState({ path: `e2e/.auth/${file}.json` });
    await context.dispose();
  }
}
