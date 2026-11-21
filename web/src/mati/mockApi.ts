// 纯前端演示数据层：形状镜像 docs/API.md，后续接真后端时整体替换本文件。
// 红线：不含私有测试/参考解；判题结果为显式标注的演示脚本，非真实评测；不 eval 任何代码。
export const IS_DEMO = true;
export const DEMO_PASSWORD = "demo1234";

export interface DemoUser { id: number; username: string; first_name: string; role: "student" | "teacher"; is_staff: boolean }
export interface Sample { id: number; stdin: string; expected_stdout: string; position: number }
export interface Problem {
  id: number; slug: string; display_code: string; title: string; statement: string;
  input_description: string; output_description: string; constraints: string; starter: string;
  difficulty: "easy" | "medium" | "hard"; tags: string[]; time_limit_ms: number; memory_limit_mb: number;
  published: boolean; kind: "stdio"; samples: Sample[]; sample_count: number; user_status?: "solved" | "attempted" | "untried";
}
export interface Submission {
  id: string; owner: number; problem: number; problem_title: string; assignment: number | null;
  language: "python"; code: string; status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  verdict: "" | "AC" | "WA" | "TLE" | "MLE" | "RE" | "OLE"; report: null | { summary: { T1: [number, number] }; tests: { id: string; passed: boolean; time_ms: number; memory_kb: number }[] };
  error: string; created_at: string;
}
export interface Run {
  id: string; owner: number; problem: number; problem_title: string; code: string; stdin: string;
  sample: number | null; is_sample: boolean; status: "queued" | "running" | "succeeded" | "failed";
  result: null | { sandbox_status: string; stdout: string; stderr: string; exit_status: number; time_ms: number; memory_kb: number; matched?: boolean };
  error: string; created_at: string;
}
export interface Classroom { id: number; name: string; teacher: number; student_count: number; join_code: string }
export interface Member { id: number; username: string; first_name: string; is_active: boolean; joined_at: string }
export interface Assignment { id: number; classroom: number; classroom_name: string; title: string; description: string; problems: number[]; problem_count: number; due_at: string | null; published: boolean }
export interface ResultCell { problem_id: number; status: "ac" | "wrong" | "pending" | "failed" | "cancelled" | "ungraded" | "none"; verdict: string; passed: boolean; needs_review: boolean }
export interface ResultRow { student_id: number; username: string; first_name: string; score: string; passed: number; total: number; needs_review: boolean; results: ResultCell[] }
export interface Page<T> { count: number; next: number | null; previous: number | null; results: T[] }

const USERS: DemoUser[] = [
  { id: 1, username: "teacher1", first_name: "何远清", role: "teacher", is_staff: false },
  { id: 2, username: "teacher2", first_name: "李思", role: "teacher", is_staff: false },
  { id: 3, username: "admin", first_name: "管理员", role: "teacher", is_staff: true },
  { id: 11, username: "student01", first_name: "张润添", role: "student", is_staff: false },
  { id: 12, username: "student02", first_name: "叶子丰", role: "student", is_staff: false },
  { id: 13, username: "student03", first_name: "陈瀚森", role: "student", is_staff: false },
  { id: 14, username: "student04", first_name: "施坍淇", role: "student", is_staff: false },
  { id: 15, username: "student05", first_name: "黄天翔", role: "student", is_staff: false },
  { id: 16, username: "student06", first_name: "林子贤", role: "student", is_staff: false },
  { id: 17, username: "student07", first_name: "赵一诺", role: "student", is_staff: false },
  { id: 18, username: "student08", first_name: "钱二可", role: "student", is_staff: false },
  { id: 19, username: "student09", first_name: "孙三省", role: "student", is_staff: false },
  { id: 20, username: "student10", first_name: "李四光", role: "student", is_staff: false },
  { id: 21, username: "student11", first_name: "周五常", role: "student", is_staff: false },
  { id: 22, username: "student12", first_name: "吴六艺", role: "student", is_staff: false },
];

const P = (id: number, code: string, slug: string, title: string, difficulty: Problem["difficulty"], tags: string[], stmt: string, starter: string, s1: [string, string], s2: [string, string]): Problem => ({
  id, slug, display_code: code, title, statement: stmt,
  input_description: "见样例。", output_description: "见样例。", constraints: "时间限制 2000ms，内存限制 256MB。",
  starter, difficulty, tags, time_limit_ms: 2000, memory_limit_mb: 256, published: true, kind: "stdio",
  samples: [
    { id: id * 10 + 1, stdin: s1[0], expected_stdout: s1[1], position: 1 },
    { id: id * 10 + 2, stdin: s2[0], expected_stdout: s2[1], position: 2 },
  ],
  sample_count: 2,
});

export const PROBLEMS: Problem[] = [
  P(1, "P01", "p01-a-plus-b", "A+B：读取并输出", "easy", ["输入输出"], "读入一行两个整数，输出它们的和。", "a, b = map(int, input().split())\n# 输出 a+b\n", ["1 2", "3"], ["10 -4", "6"]),
  P(2, "P02", "p02-max-of-three", "三个数中的最大值", "easy", ["条件"], "读入一行三个整数，输出最大值。", "a, b, c = map(int, input().split())\n", ["1 5 3", "5"], ["-2 -9 -1", "-1"]),
  P(3, "P03", "p03-sum-to-n", "1 到 n 求和", "easy", ["循环"], "读入 n，输出 1+2+…+n。", "n = int(input())\n", ["10", "55"], ["100", "5050"]),
  P(4, "P04", "p04-factorial", "阶乘", "easy", ["循环"], "读入 n（0≤n≤12），输出 n!。", "n = int(input())\n", ["5", "120"], ["0", "1"]),
  P(5, "P05", "p05-palindrome", "回文判断", "medium", ["字符串"], "读入一行小写字母串，是回文输出 yes 否则 no。", "s = input().strip()\n", ["level", "yes"], ["abc", "no"]),
  P(6, "P06", "p06-prime-count", "质数计数", "medium", ["数论"], "读入 n，输出 1..n 中质数个数。", "n = int(input())\n", ["10", "4"], ["20", "8"]),
  P(7, "P07", "p07-fibonacci", "斐波那契", "medium", ["递推"], "读入 n，输出第 n 项斐波那契数（F1=1,F2=1）。", "n = int(input())\n", ["7", "13"], ["10", "55"]),
  P(8, "P08", "p08-reverse-string", "字符串反转", "easy", ["字符串"], "读入一行字符串，反序输出。", "s = input()\n", ["hello", "olleh"], ["ab cd", "dc ba"]),
  P(9, "P09", "p09-gcd", "最大公约数", "medium", ["数论"], "读入两个正整数，输出最大公约数。", "a, b = map(int, input().split())\n", ["12 18", "6"], ["7 13", "1"]),
  P(10, "P10", "p10-vowel-count", "元音计数", "medium", ["字符串"], "读入一行小写字母串，输出元音字母个数。", "s = input().strip()\n", ["education", "5"], ["rhythm", "0"]),
];

export const CLASSROOMS: Classroom[] = [
  { id: 1, name: "程序设计试点一班", teacher: 1, student_count: 3, join_code: "a1b2c3d4e5" },
  { id: 2, name: "程序设计试点二班", teacher: 2, student_count: 3, join_code: "f6e7d8c9b0" },
  { id: 3, name: "程序设计试点三班", teacher: 1, student_count: 4, join_code: "c3d4e5f6a7" },
  { id: 4, name: "算法提高班", teacher: 1, student_count: 4, join_code: "d4e5f6a7b8" },
  { id: 5, name: "2026 级新生班", teacher: 1, student_count: 5, join_code: "e5f6a7b8c9" },
  { id: 6, name: "数据结构研讨班", teacher: 2, student_count: 5, join_code: "f6a7b8c9d0" },
];
const ENROLL: Record<number, number[]> = {
  1: [11, 12, 13], 2: [14, 15, 16], 3: [17, 18, 19, 20],
  4: [11, 14, 17, 21], 5: [12, 15, 18, 19, 22], 6: [13, 16, 20, 21, 22],
};
export const ASSIGNMENTS: Assignment[] = [
  { id: 1, classroom: 1, classroom_name: CLASSROOMS[0].name, title: "基础输入输出与循环", description: "完成 P01–P04。", problems: [1, 2, 3, 4], problem_count: 4, due_at: "2026-12-26T23:59:00+08:00", published: true },
  { id: 2, classroom: 1, classroom_name: CLASSROOMS[0].name, title: "字符串、数论与动态规划", description: "完成 P05–P09。", problems: [5, 6, 7, 8, 9], problem_count: 5, due_at: "2026-12-30T23:59:00+08:00", published: true },
  { id: 3, classroom: 2, classroom_name: CLASSROOMS[1].name, title: "第一次实验：输入与输出", description: "完成 P01。", problems: [1], problem_count: 1, due_at: "2026-11-10T23:59:00+08:00", published: true },
  { id: 4, classroom: 2, classroom_name: CLASSROOMS[1].name, title: "循环结构巩固练习", description: "完成 P03、P04、P07、P10。", problems: [3, 4, 7, 10], problem_count: 4, due_at: "2026-12-20T23:59:00+08:00", published: true },
  { id: 5, classroom: 3, classroom_name: CLASSROOMS[2].name, title: "循环与字符串巩固", description: "完成 P03、P04、P05、P08。", problems: [3, 4, 5, 8], problem_count: 4, due_at: "2026-12-18T23:59:00+08:00", published: true },
  { id: 6, classroom: 4, classroom_name: CLASSROOMS[3].name, title: "数论与递推专题", description: "完成 P06、P07、P09。", problems: [6, 7, 9], problem_count: 3, due_at: "2026-12-24T23:59:00+08:00", published: true },
  { id: 7, classroom: 5, classroom_name: CLASSROOMS[4].name, title: "输入输出入门", description: "完成 P01、P02。", problems: [1, 2], problem_count: 2, due_at: "2026-12-05T23:59:00+08:00", published: true },
  { id: 8, classroom: 6, classroom_name: CLASSROOMS[5].name, title: "链表与树预习", description: "完成 P05、P07、P10。", problems: [5, 7, 10], problem_count: 3, due_at: null, published: false },
];

const now = () => new Date().toISOString();
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : "demo-" + Math.random().toString(16).slice(2) + Date.now().toString(16));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// 会话（演示）：sessionStorage 持久，刷新保留
const SESSION_KEY = "zhihuan.demo.session";
export function getSession(): DemoUser | null {
  try { const id = sessionStorage.getItem(SESSION_KEY); return USERS.find((u) => u.id === Number(id)) ?? null; } catch { return null; }
}
export async function signIn(username: string, password: string): Promise<DemoUser> {
  await wait(350);
  const u = USERS.find((x) => x.username === username);
  if (!u || password !== DEMO_PASSWORD) throw new Error("用户名或密码错误（演示账号见模态内提示）。");
  try { sessionStorage.setItem(SESSION_KEY, String(u.id)); } catch { /* 隐私模式降级为内存态 */ }
  return u;
}
export async function signOut(): Promise<void> { await wait(150); try { sessionStorage.removeItem(SESSION_KEY); } catch { /* noop */ } }

// 提交/运行存储（内存 + 会话级种子）
const submissions: Submission[] = [];
const runs: Run[] = [];
let seeded = false;
function seed() {
  if (seeded) return; seeded = true;
  const mk = (owner: number, problem: number, assignment: number | null, verdict: Submission["verdict"], minsAgo: number): Submission => ({
    id: uid(), owner, problem, problem_title: PROBLEMS[problem - 1].title, assignment, language: "python",
    code: "# 演示历史提交\n", status: "succeeded", verdict,
    report: { summary: { T1: [verdict === "AC" ? 7 : 4, 7] }, tests: Array.from({ length: 7 }, (_, i) => ({ id: `case_${i + 1}`, passed: verdict === "AC" || i < 4, time_ms: 20 + i * 3, memory_kb: 8600 + i * 40 })) },
    error: "", created_at: new Date(Date.now() - minsAgo * 60000).toISOString(),
  });
  submissions.push(
    mk(11, 1, 1, "AC", 2880), mk(11, 2, 1, "AC", 2800), mk(11, 3, 1, "AC", 2700), mk(11, 4, 1, "WA", 2600),
    mk(11, 5, 2, "AC", 1500), mk(11, 6, 2, "WA", 1400),
    mk(12, 1, 1, "AC", 2500), mk(12, 2, 1, "WA", 2400),
    mk(13, 1, 1, "WA", 2300),
    mk(14, 1, 3, "AC", 4000), mk(15, 3, 4, "AC", 3000), mk(16, 3, 4, "WA", 2900),
    mk(17, 3, 5, "AC", 2000), mk(18, 3, 5, "WA", 1900), mk(19, 4, 5, "AC", 1800), mk(20, 5, 5, "WA", 1700),
    mk(11, 6, 6, "AC", 1600), mk(14, 7, 6, "WA", 1500), mk(17, 9, 6, "AC", 1400),
    mk(12, 1, 7, "AC", 1300), mk(15, 2, 7, "AC", 1200), mk(18, 1, 7, "WA", 1100),
  );
}

const page = <T,>(items: T[], pageNum = 1, size = 50): Page<T> => ({
  count: items.length, next: pageNum * size < items.length ? pageNum + 1 : null,
  previous: pageNum > 1 ? pageNum - 1 : null, results: items.slice((pageNum - 1) * size, pageNum * size),
});

export async function listProblems(q = "", difficulty = "", status = "", pageNum = 1, tag = ""): Promise<Page<Problem>> {
  seed(); await wait(300);
  const me = getSession();
  let items = PROBLEMS.filter((p) => p.published);
  if (q) items = items.filter((p) => p.title.includes(q) || p.slug.includes(q) || p.statement.includes(q));
  if (difficulty) items = items.filter((p) => p.difficulty === difficulty);
  if (tag) items = items.filter((p) => p.tags.includes(tag));
  const withStatus = items.map((p) => {
    const mine = submissions.filter((s) => s.owner === me?.id && s.problem === p.id);
    const user_status: Problem["user_status"] = mine.some((s) => s.verdict === "AC") ? "solved" : mine.length ? "attempted" : "untried";
    return { ...p, user_status };
  });
  const filtered = status ? withStatus.filter((p) => p.user_status === status) : withStatus;
  return page(filtered, pageNum);
}
export async function getProblem(id: number): Promise<Problem> {
  seed(); await wait(200);
  const p = PROBLEMS.find((x) => x.id === id);
  if (!p) throw new Error("题目不存在。");
  return p;
}

// 演示判题脚本：结论按提交序号循环预设，UI 必须标注"演示脚本，非真实评测"
const SCRIPT: Submission["verdict"][] = ["WA", "AC", "TLE", "AC", "RE", "AC"];
let scriptIdx = 0;
export async function createSubmission(input: { problem: number; assignment: number | null; code: string; id?: string }): Promise<Submission> {
  seed(); await wait(250);
  const me = getSession(); if (!me) throw new Error("未登录。");
  if (input.id) {
    const old = submissions.find((s) => s.id === input.id);
    if (old) {
      if (old.code !== input.code) throw new Error("该编号已用于另一份提交。");
      return old;
    }
  }
  const unfinished = submissions.filter((s) => s.owner === me.id && (s.status === "queued" || s.status === "running")).length;
  if (unfinished >= 5) throw new Error("未完成任务过多（演示上限 5），请稍后再试。");
  const verdict = SCRIPT[scriptIdx++ % SCRIPT.length];
  const s: Submission = {
    id: input.id ?? uid(), owner: me.id, problem: input.problem, problem_title: PROBLEMS[input.problem - 1].title,
    assignment: input.assignment, language: "python", code: input.code, status: "queued", verdict: "", report: null, error: "", created_at: now(),
  };
  submissions.unshift(s);
  setTimeout(() => { s.status = "running"; }, 600);
  setTimeout(() => {
    s.status = "succeeded"; s.verdict = verdict;
    s.report = { summary: { T1: [verdict === "AC" ? 7 : 4, 7] }, tests: Array.from({ length: 7 }, (_, i) => ({ id: `case_${i + 1}`, passed: verdict === "AC" || i < 4, time_ms: 20 + i * 3, memory_kb: 8600 + i * 40 })) };
  }, 1800);
  return s;
}
export async function getSubmission(id: string): Promise<Submission> {
  await wait(150);
  const s = submissions.find((x) => x.id === id);
  if (!s) throw new Error("提交不存在。");
  return { ...s };
}
export async function cancelSubmission(id: string): Promise<Submission> {
  await wait(150);
  const s = submissions.find((x) => x.id === id);
  if (!s) throw new Error("提交不存在。");
  if (s.status !== "queued") throw new Error("只能取消尚未开始的任务。");
  s.status = "cancelled"; return { ...s };
}
export async function listSubmissions(filter: { problem?: number; assignment?: number } = {}, pageNum = 1): Promise<Page<Submission>> {
  seed(); await wait(250);
  const me = getSession(); if (!me) throw new Error("未登录。");
  let items = submissions.filter((s) => s.owner === me.id);
  if (filter.problem) items = items.filter((s) => s.problem === filter.problem);
  if (filter.assignment) items = items.filter((s) => s.assignment === filter.assignment);
  return page(items, pageNum);
}

export async function createRun(input: { problem: number; code: string; stdin?: string; sample?: number }): Promise<Run> {
  seed(); await wait(250);
  const me = getSession(); if (!me) throw new Error("未登录。");
  if (input.stdin && input.sample) throw new Error("自定义输入与样例不能同时指定。");
  const p = PROBLEMS[input.problem - 1];
  const sample = input.sample ? p.samples.find((s) => s.id === input.sample) : undefined;
  if (input.sample && !sample) throw new Error("样例不存在。");
  const unfinished = runs.filter((r) => r.owner === me.id && (r.status === "queued" || r.status === "running")).length;
  if (unfinished >= 3) throw new Error("未完成运行过多（演示上限 3），请稍后再试。");
  const r: Run = {
    id: uid(), owner: me.id, problem: input.problem, problem_title: p.title, code: input.code,
    stdin: sample ? sample.stdin : (input.stdin ?? ""), sample: sample?.id ?? null, is_sample: !!sample,
    status: "queued", result: null, error: "", created_at: now(),
  };
  runs.unshift(r);
  setTimeout(() => { r.status = "running"; }, 500);
  setTimeout(() => {
    r.status = "succeeded";
    // 演示：样例运行回放公开样例输出；自定义输入不执行，显式说明
    r.result = sample
      ? { sandbox_status: "Accepted", stdout: sample.expected_stdout, stderr: "", exit_status: 0, time_ms: 24, memory_kb: 8600, matched: true }
      : { sandbox_status: "Accepted", stdout: "（演示模式：自定义输入未真实执行）", stderr: "", exit_status: 0, time_ms: 18, memory_kb: 8400 };
  }, 1400);
  return r;
}
export async function getRun(id: string): Promise<Run> {
  await wait(150);
  const r = runs.find((x) => x.id === id);
  if (!r) throw new Error("运行不存在。");
  return { ...r };
}

export async function getProgress(): Promise<{ total: number; solved: number; attempted: number; unsolved: number }> {
  seed(); await wait(200);
  const me = getSession(); if (!me) throw new Error("未登录。");
  const mine = submissions.filter((s) => s.owner === me.id);
  const solved = new Set(mine.filter((s) => s.verdict === "AC").map((s) => s.problem)).size;
  const attempted = new Set(mine.map((s) => s.problem)).size;
  return { total: PROBLEMS.length, solved, attempted, unsolved: Math.max(PROBLEMS.length - attempted, 0) };
}

export async function listClassrooms(): Promise<Page<Classroom>> {
  seed(); await wait(250);
  const me = getSession(); if (!me) throw new Error("未登录。");
  const items = me.role === "teacher" || me.is_staff
    ? CLASSROOMS.filter((c) => me.is_staff || c.teacher === me.id)
    : CLASSROOMS.filter((c) => (ENROLL[c.id] ?? []).includes(me.id));
  return page(items);
}
export async function joinClassroom(code: string): Promise<Classroom> {
  await wait(250);
  const me = getSession(); if (!me || me.role !== "student") throw new Error("仅学生可自助入班。");
  const c = CLASSROOMS.find((x) => x.join_code === code);
  if (!c) throw new Error("班级码不存在。");
  const list = ENROLL[c.id] ?? (ENROLL[c.id] = []);
  if (!list.includes(me.id)) { list.push(me.id); c.student_count = list.length; }
  return c;
}
export async function listMembers(classroomId: number): Promise<Member[]> {
  await wait(250);
  const me = getSession();
  const c = CLASSROOMS.find((x) => x.id === classroomId);
  if (!c) throw new Error("班级不存在。");
  if (!me || (!me.is_staff && c.teacher !== me.id)) throw new Error("没有访问权限。");
  return (ENROLL[classroomId] ?? []).map((id) => {
    const u = USERS.find((x) => x.id === id)!;
    return { id: u.id, username: u.username, first_name: u.first_name, is_active: true, joined_at: "2026-11-12T10:00:00+08:00" };
  });
}
export async function enrollMember(classroomId: number, username: string): Promise<void> {
  await wait(250);
  const u = USERS.find((x) => x.username === username && x.role === "student");
  if (!u) throw new Error("学生账号不存在。");
  const list = ENROLL[classroomId] ?? (ENROLL[classroomId] = []);
  if (!list.includes(u.id)) { list.push(u.id); CLASSROOMS.find((c) => c.id === classroomId)!.student_count = list.length; }
}
export async function removeMember(classroomId: number, username: string): Promise<void> {
  await wait(250);
  const u = USERS.find((x) => x.username === username);
  if (!u) throw new Error("账号不存在。");
  const list = ENROLL[classroomId] ?? [];
  const i = list.indexOf(u.id);
  if (i >= 0) { list.splice(i, 1); CLASSROOMS.find((c) => c.id === classroomId)!.student_count = list.length; }
}
export async function listAssignments(): Promise<Page<Assignment>> {
  seed(); await wait(250);
  const me = getSession(); if (!me) throw new Error("未登录。");
  const items = me.role === "teacher" || me.is_staff
    ? ASSIGNMENTS.filter((a) => me.is_staff || CLASSROOMS.find((c) => c.id === a.classroom)?.teacher === me.id)
    : ASSIGNMENTS.filter((a) => a.published && (ENROLL[a.classroom] ?? []).includes(me.id));
  return page(items);
}
export async function createAssignment(input: Omit<Assignment, "id" | "classroom_name" | "problem_count">): Promise<Assignment> {
  await wait(300);
  const me = getSession(); if (!me || (me.role !== "teacher" && !me.is_staff)) throw new Error("仅教师可布置作业。");
  if (!input.problems.length) throw new Error("作业至少包含一道题。");
  const a: Assignment = { ...input, id: ASSIGNMENTS.length + 1, classroom_name: CLASSROOMS.find((c) => c.id === input.classroom)?.name ?? "", problem_count: input.problems.length };
  ASSIGNMENTS.push(a); return a;
}
export async function getResults(assignmentId: number): Promise<{ assignment: Assignment; problems: { id: number; title: string }[]; rows: ResultRow[] }> {
  seed(); await wait(350);
  const me = getSession();
  const a = ASSIGNMENTS.find((x) => x.id === assignmentId);
  if (!a) throw new Error("作业不存在。");
  const c = CLASSROOMS.find((x) => x.id === a.classroom)!;
  if (!me || (!me.is_staff && c.teacher !== me.id)) throw new Error("没有访问权限。");
  const rows: ResultRow[] = (ENROLL[a.classroom] ?? []).map((sid) => {
    const u = USERS.find((x) => x.id === sid)!;
    const results: ResultCell[] = a.problems.map((pid) => {
      const mine = submissions.filter((s) => s.owner === sid && s.problem === pid && s.assignment === a.id);
      if (mine.some((s) => s.verdict === "AC")) return { problem_id: pid, status: "ac", verdict: "AC", passed: true, needs_review: false };
      if (mine.some((s) => s.status === "queued" || s.status === "running")) return { problem_id: pid, status: "pending", verdict: "", passed: false, needs_review: true };
      if (mine.some((s) => s.status === "failed")) return { problem_id: pid, status: "failed", verdict: "", passed: false, needs_review: true };
      const done = mine.find((s) => s.status === "succeeded" && s.verdict);
      if (done) return { problem_id: pid, status: "wrong", verdict: done.verdict, passed: false, needs_review: false };
      if (mine.some((s) => s.status === "cancelled")) return { problem_id: pid, status: "cancelled", verdict: "", passed: false, needs_review: false };
      return { problem_id: pid, status: "none", verdict: "", passed: false, needs_review: false };
    });
    const passed = results.filter((r) => r.passed).length;
    const score = ((passed / a.problems.length) * 100).toFixed(2);
    return { student_id: sid, username: u.username, first_name: u.first_name, score, passed, total: a.problems.length, needs_review: results.some((r) => r.needs_review), results };
  });
  return { assignment: a, problems: a.problems.map((pid) => ({ id: pid, title: PROBLEMS[pid - 1].title })), rows };
}

// 学生作业完成度（前端聚合，契约增量落地后换后端端点）
export async function myAssignmentCompletion(): Promise<{ assignment_id: number; passed: number; total: number; state: "none" | "doing" | "done" | "late" }[]> {
  seed(); await wait(250);
  const me = getSession(); if (!me) throw new Error("未登录。");
  const mine = ASSIGNMENTS.filter((a) => a.published && (ENROLL[a.classroom] ?? []).includes(me.id));
  return mine.map((a) => {
    const passed = new Set(submissions.filter((s) => s.owner === me.id && s.assignment === a.id && s.verdict === "AC").map((s) => s.problem)).size;
    const late = a.due_at ? new Date(a.due_at).getTime() < Date.now() : false;
    const state = passed === a.problems.length ? "done" : late && passed === 0 ? "late" : passed > 0 || submissions.some((s) => s.owner === me.id && s.assignment === a.id) ? "doing" : "none";
    return { assignment_id: a.id, passed, total: a.problems.length, state };
  });
}

// CSV：与后端同口径（BOM + 公式注入中和）
export function resultsCsv(data: { assignment: Assignment; problems: { id: number; title: string }[]; rows: ResultRow[] }): string {
  const safe = (v: string) => (/^[=+\-@\t\r]/.test(v) ? "'" + v : v);
  const head = ["用户名", "姓名", ...data.problems.map((p) => `题目 ${p.id}：${p.title}`), "通过题数", "总分", "待核查"];
  const lines = data.rows.map((r) => [
    r.username, r.first_name,
    ...r.results.map((c) => c.status === "ac" ? "通过" : c.status === "wrong" ? `未通过（${c.verdict}）` : c.status === "none" ? "未提交" : c.status === "pending" ? "评测中" : c.status === "failed" ? "服务失败" : "已取消"),
    String(r.passed), r.score, r.needs_review ? "是" : "否",
  ].map((x) => safe(String(x))).join(","));
  return "" + [head.map(safe).join(","), ...lines].join("\r\n");
}
