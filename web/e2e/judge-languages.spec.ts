import { expect, test, type APIRequestContext } from '@playwright/test';

test.skip(process.env.JUDGE_LANGUAGES_REAL !== '1', '需要本地 Compose 判题服务栈');

const solutions = {
  python: 'print(sum(map(int, input().split())))',
  c: '#include <stdio.h>\nint main(void) { int a,b; if (scanf("%d%d",&a,&b)==2) printf("%d\\n",a+b); return 0; }',
  cpp: '#include <iostream>\nint main() { int a,b; std::cin >> a >> b; std::cout << a+b << "\\n"; }',
  java: 'import java.util.*; public class Main { public static void main(String[] args) { System.out.println(new Input().sum()); } } class Input { int sum() { Scanner s = new Scanner(System.in); return s.nextInt()+s.nextInt(); } }',
  javascript: 'const [a,b] = require("node:fs").readFileSync(0,"utf8").trim().split(/\\s+/).map(Number); console.log(a+b);',
  typescript: 'import { readFileSync } from "node:fs"; const [a,b]: number[] = readFileSync(0,"utf8").trim().split(/\\s+/).map(Number); console.log(a+b);',
  go: 'package main\nimport "fmt"\nfunc main() { var a,b int; fmt.Scan(&a,&b); fmt.Println(a+b) }',
  rust: 'use std::io::{self, Read}; fn main() { let mut s=String::new(); io::stdin().read_to_string(&mut s).unwrap(); println!("{}",s.split_whitespace().map(|n|n.parse::<i32>().unwrap()).sum::<i32>()); }',
  csharp: 'using System; class Program { static void Main() { var p=Console.ReadLine()!.Split((char[]?)null,StringSplitOptions.RemoveEmptyEntries); Console.WriteLine(int.Parse(p[0])+int.Parse(p[1])); } }',
  kotlin: 'fun main() { val (a,b) = readln().trim().split(Regex("\\\\s+")).map(String::toInt); println(a+b) }',
};

async function fixture(request: APIRequestContext) {
  const session = await (await request.get('/api/v1/session/')).json();
  const bank = await (await request.get('/api/v1/problems/?online=1&q=intro-a-plus-b')).json();
  const entry = bank.results.find((row: { slug: string }) => row.slug === 'intro-a-plus-b');
  expect(entry?.id, '请先运行 seed_demo 准备内置 A+B 题').toBeTruthy();
  const problem = await (await request.get(`/api/v1/problems/${entry.id}/`)).json();
  return { problem, headers: { 'X-CSRFToken': session.csrfToken } };
}

async function queue(request: APIRequestContext, resource: 'runs' | 'submissions',
  headers: Record<string, string>, data: Record<string, unknown>) {
  const response = await request.post(`/api/v1/${resource}/`, { data, headers });
  expect(response.status(), await response.text()).toBe(201);
  const created = await response.json();
  const url = `/api/v1/${resource}/${created.id}/`;
  await expect.poll(async () => (await (await request.get(url)).json()).status, {
    timeout: 125_000, intervals: [300, 700, 1500],
  }).toMatch(/^(succeeded|failed|cancelled)$/);
  const result = await (await request.get(url)).json();
  expect(result.status, JSON.stringify(result.result ?? result.error)).toBe('succeeded');
  expect(result.language).toBe(data.language);
  return result;
}

test.use({ storageState: 'e2e/.auth/student.json' });

for (const [language, code] of Object.entries(solutions)) {
  test(`${language} 真实样例、自定义运行与正式提交`, async ({ request }) => {
    test.setTimeout(250_000);
    const { problem, headers } = await fixture(request);
    const data = { problem: problem.id, language, code };
    const sample = problem.samples[0];
    const example = await queue(request, 'runs', headers, { ...data, sample: sample.id });
    expect(example.result, JSON.stringify(example.result)).toMatchObject({ sandbox_status: 'Accepted', matched: true });
    const custom = await queue(request, 'runs', headers, { ...data, stdin: '40 -6\n' });
    expect(custom.result.stdout.trim()).toBe('34');
    expect(custom.result).not.toHaveProperty('matched');
    const submission = await queue(request, 'submissions', headers, data);
    expect(submission.verdict, JSON.stringify(submission.report)).toBe('AC');
    expect(submission.report.language).toBe(language);
    expect(submission.report.tests.length).toBeGreaterThan(problem.samples.length);
    expect(JSON.stringify(submission.report)).not.toMatch(/expected_stdout|stdin|stderr/);
  });
}

test('区分编译错误、答案错误、运行错误和资源超限', async ({ request }) => {
  test.setTimeout(180_000);
  const { problem, headers } = await fixture(request);
  const data = { problem: problem.id, language: 'cpp' };
  const verdicts = [
    ['int main( {', 'CE'],
    ['#include <iostream>\nint main() { std::cout << -999; }', 'WA'],
    ['int main() { return 2; }', 'RE'],
    ['int main() { volatile unsigned i=0; for (;;) i=i+1; }', 'TLE'],
  ];
  for (const [code, verdict] of verdicts) {
    const result = await queue(request, 'submissions', headers, { ...data, code });
    expect(result.verdict, JSON.stringify(result.report)).toBe(verdict);
  }
  for (const [code, verdict] of [['x = bytearray(512 * 1024 * 1024)', 'MLE'], ['print("x" * 100000)', 'OLE']]) {
    const result = await queue(request, 'submissions', headers, { ...data, language: 'python', code });
    expect(result.verdict, JSON.stringify(result.report)).toBe(verdict);
  }
  const run = await queue(request, 'runs', headers, { ...data, code: verdicts[0][0], sample: problem.samples[0].id });
  expect(run.result).toMatchObject({ sandbox_status: 'Compile Error', matched: false });
  expect(run.result.stderr).toBeTruthy();
  const invalid = await request.post('/api/v1/submissions/', { headers, data: { ...data, code: 'x', language: 'unsupported' } });
  expect(invalid.status()).toBe(400);
});

test('云码空间切换语言、恢复草稿并提交 C++', async ({ page }) => {
  const { problem } = await fixture(page.request);
  await page.goto(`/#/code/${problem.id}`);
  const picker = page.getByLabel('编程语言');
  await expect(picker.locator('option')).toHaveCount(Object.keys(solutions).length);
  await picker.selectOption('python');
  const editor = page.locator('.cm-content');
  await editor.fill(solutions.python);
  await picker.selectOption('cpp');
  await editor.fill(solutions.cpp);
  await page.reload();
  await expect(picker).toHaveValue('cpp');
  await expect(editor).toContainText('std::cin');
  await picker.selectOption('python');
  await expect(editor).toContainText('print(sum(');
  await picker.selectOption('cpp');
  await expect(editor).toContainText('std::cin');
  await page.getByRole('button', { name: '提交评测' }).click();
  const result = page.getByRole('region', { name: '提交结果' });
  await expect(result.getByText('AC', { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(result.getByText(/^C\+\+ · 提交于/)).toBeVisible();
  const history = page.getByRole('region', { name: '本题提交历史' });
  await expect(history.getByRole('row').filter({ hasText: 'AC' }).first().getByText('C++', { exact: true })).toBeVisible();
});
