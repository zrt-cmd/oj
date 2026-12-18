import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

type Question = { question: string; image?: string; image_source?: string; image_revision?: string; voice_confirmed?: boolean };
async function openAssistant(page: Page, authenticated = true) {
  const messages: Question[] = [];
  await page.route('**/api/v1/session/', route => route.fulfill({ json: {
    user: authenticated ? { id: 7, username: 'media-student', role: 'student' } : null, csrfToken: 'test-csrf',
  } }));
  await page.route('**/api/v1/assistant/messages/', route => {
    messages.push(route.request().postDataJSON());
    return route.fulfill({ json: { status: 'succeeded', answer: '请检查循环边界。', source: '测试助教' } });
  });
  await page.goto('/#/');
  if (authenticated) await expect(page.getByText('media-student', { exact: false }).first()).toBeVisible();
  await page.getByRole('button', { name: '打开知环助手' }).click();
  return messages;
}
async function startShare(page: Page) {
  await page.getByRole('button', { name: '共享屏幕', exact: true }).click();
  await page.getByRole('button', { name: '选择共享画面' }).click();
}
test('共享只在确认发送时取最新帧，停止后不再附带画面', async ({ page }) => {
  await page.addInitScript(() => {
    let count = 0;
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { value: async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 360; canvas.height = 120;
      const ctx = canvas.getContext('2d')!;
      const paint = () => {
        ctx.fillStyle = ++count % 2 ? '#1459ac' : '#6d349a';
        ctx.fillRect(0, 0, 360, 120);
        ctx.fillStyle = '#fff'; ctx.fillText('frame ' + count, 8, 22);
      };
      paint();
      const stream = canvas.captureStream(10);
      const track = stream.getVideoTracks()[0];
      const interval = window.setInterval(() => {
        if (track.readyState === 'ended') clearInterval(interval); else paint();
      }, 90);
      Object.assign(window, { mediaTestTrack: track });
      return stream;
    } });
  });
  const messages = await openAssistant(page);
  const shareEffect = page.locator('.zh-share-viewport');
  await expect(shareEffect).toHaveCount(0);
  await startShare(page);
  await expect(page.getByLabel('共享画面预览')).toBeVisible();
  await expect(shareEffect).toBeVisible();
  await expect(shareEffect).toHaveCSS('position', 'fixed');
  await expect(shareEffect).toHaveCSS('pointer-events', 'none');
  expect(messages).toHaveLength(0);
  for (const word of ['第一帧', '再看一下']) {
    if (word === '再看一下') {
      await page.locator('video[aria-label="共享画面预览"]').evaluate(async (node: HTMLVideoElement) => {
        await new Promise<void>(resolve => node.requestVideoFrameCallback(() => node.requestVideoFrameCallback(() => resolve())));
      });
    }
    await page.getByLabel('给知环发消息').fill(word);
    await page.getByLabel('发送消息').click();
    await expect(page.getByRole('log').getByText('请检查循环边界。').last()).toBeVisible();
    await expect.poll(() => messages.length).toBe(word === '第一帧' ? 1 : 2);
  }
  expect(messages[0]).toMatchObject({ image_source: 'screen', image_revision: 'unknown' });
  expect(messages[0].image).toMatch(/^data:image\/png;base64,/);
  expect(messages[1].image).not.toBe(messages[0].image);
  await page.evaluate(() => window.dispatchEvent(new Event('zhihuan:run-complete')));
  await expect(page.getByAltText('最近运行结束画面')).toBeVisible();
  const runFrame = await page.getByAltText('最近运行结束画面').getAttribute('src');
  await page.getByRole('checkbox', { name: /附上运行结束/ }).check();
  await page.getByLabel('给知环发消息').fill('用这次运行画面');
  await page.getByLabel('发送消息').click();
  await expect.poll(() => messages.length).toBe(3);
  expect(messages[2].image).toBe(runFrame);
  await page.getByRole('button', { name: '停止共享' }).click();
  await expect(page.getByLabel('共享画面预览')).toHaveCount(0);
  await expect(shareEffect).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { mediaTestTrack: MediaStreamTrack }).mediaTestTrack.readyState)).toBe('ended');
  await page.getByLabel('给知环发消息').fill('纯文字');
  await page.getByLabel('发送消息').click();
  await expect.poll(() => messages.length).toBe(4);
  expect(messages[3]).not.toHaveProperty('image');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await startShare(page);
  await expect(shareEffect).toBeVisible();
  expect(await shareEffect.evaluate(node => getComputedStyle(node, '::after').animationName)).toBe('none');
  await page.getByLabel('收起助手').click();
  await expect(shareEffect).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { mediaTestTrack: MediaStreamTrack }).mediaTestTrack.readyState)).toBe('ended');
});
test('共享取消时可继续打字，访客不提供采集入口', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', { value: async () => { throw new DOMException('cancelled', 'NotAllowedError'); } });
  });
  const messages = await openAssistant(page);
  await startShare(page);
  await expect(page.getByRole('alert')).toContainText('未获得屏幕共享权限');
  await expect(page.locator('.zh-share-viewport')).toHaveCount(0);
  await page.getByLabel('给知环发消息').fill('循环边界');
  await page.getByLabel('发送消息').click();
  await expect.poll(() => messages.length).toBe(1);
  await page.goto('about:blank');
  await openAssistant(page, false);
  await expect(page.getByRole('button', { name: '共享屏幕', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '语音提问' })).toHaveCount(0);
});
test('录音取消不上传，确认录音后编码 WAV、校对并发送', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { value: async () => {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const destination = ctx.createMediaStreamDestination();
      osc.connect(destination); osc.start(); await ctx.resume();
      return destination.stream;
    } });
  });
  const messages = await openAssistant(page);
  let wav: Buffer | null = null;
  await page.route('**/api/v1/assistant/transcribe/', route => {
    const payload = route.request().postDataBuffer()!;
    const offset = payload.indexOf('RIFF');
    if (offset >= 0) wav = payload.subarray(offset);
    return route.fulfill({ status: 202, json: { id: 'audio-job', status: 'queued' } });
  });
  let polls = 0;
  await page.route('**/api/v1/assistant/transcribe/audio-job/', route => {
    polls++;
    return route.fulfill({ json: polls === 1 ? { status: 'running' } : { status: 'succeeded', text: '检查循坏条件' } });
  });
  async function record() {
    await page.getByLabel('语音提问').click();
    await page.getByRole('button', { name: '开始录音' }).click();
    await expect(page.getByText('正在录音', { exact: false }).last()).toBeVisible();
  }
  await record(); await page.getByRole('button', { name: '取消语音' }).click();
  expect(wav).toBeNull();
  await record();
  await page.waitForTimeout(700); // Give the recording a known nonzero duration.
  await page.getByRole('button', { name: '结束并转写' }).click();
  await expect(page.getByLabel('给知环发消息')).toHaveValue('检查循坏条件');
  expect(polls).toBe(2);
  const bytes = wav as unknown as Buffer;
  expect(bytes.toString('ascii', 8, 12)).toBe('WAVE');
  expect(bytes.readUInt16LE(22)).toBe(1);
  expect(bytes.readUInt32LE(24)).toBe(16000);
  expect(bytes.readUInt16LE(34)).toBe(16);
  expect(messages).toHaveLength(0);
  await page.getByLabel('给知环发消息').fill('检查循环条件');
  await page.getByLabel('发送消息').click();
  await expect.poll(() => messages.length).toBe(1);
  expect(messages[0]).toMatchObject({ question: '检查循环条件', voice_confirmed: true });
});


test('上传截图可裁剪和标记旧版本，诊断显示引用材料', async ({ page }) => {
  await openAssistant(page);
  let payload: Question | undefined;
  await page.route('**/api/v1/assistant/messages/', route => {
    payload = route.request().postDataJSON();
    return route.fulfill({ json: { status: 'succeeded', answer: '请重新运行公开样例。', source: '平台核对',
      diagnosis: { status: 'needs_evidence', concept_label: '待补充证据', intent_label: '排查程序', level: 1, evidence: ['本次截图'], next_step: '请附上当前运行结果。', knowledge_card: '' } } });
  });
  const initial = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 200; canvas.height = 100;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#102b47'; ctx.fillRect(0,0,200,100);
    return canvas.toDataURL().split(',')[1];
  });
  await page.getByLabel('选择截图').setInputFiles({ name: 'result.png', mimeType: 'image/png', buffer: Buffer.from(initial, 'base64') });
  await page.getByRole('button', {name: '裁剪', exact:true}).click();
  const area = (await page.getByAltText('截图裁剪预览').boundingBox())!;
  await page.mouse.move(area.x + 10, area.y + 10); await page.mouse.down();
  await page.mouse.move(area.x + 80, area.y + 60, {steps: 6}); await page.mouse.up();
  await page.getByRole('button', {name: '应用裁剪'}).click();
  await page.getByLabel('截图版本').selectOption('previous');
  await page.getByLabel('发送消息').click();
  await page.getByText('补充材料与依据', {exact:true}).click();
  await expect(page.getByRole('log')).toContainText('本次截图');
  const pixels = Buffer.from(payload!.image!.split(',')[1], 'base64');
  expect(pixels.readUInt32BE(16)).toBeLessThan(200);
  expect(payload).toMatchObject({ image_revision: 'previous', image_source: 'upload' });
});
