// 学校工作台的接口层。字段以 backend 的 docs/API.md 为唯一依据：
// 这里只做类型声明、请求发送和错误归一化，不在浏览器计算成绩或推断评测结论。
export const schoolMode = import.meta.env.VITE_API_MODE === 'school';

export type Role = 'student' | 'teacher';

export type User = {
  id: number; username: string; first_name: string; role: Role;
  is_staff: boolean; is_superuser?: boolean;
};

export type AdminUser = {
  id: number; username: string; first_name: string; role: Role;
  is_active: boolean; is_staff: boolean; is_superuser: boolean; date_joined: string;
};

export type Classroom = {
  id: number; name: string; teacher: number; join_code?: string; student_count: number;
};
export type ClassroomMember = { id: number; username: string; first_name: string; is_active: boolean; joined_at: string };

// succeeded 只表示评测完成；是否正确看 verdict。两者不能混为一谈。
export type SubmissionStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
export type Verdict = 'AC' | 'WA' | 'TLE' | 'MLE' | 'RE' | 'OLE' | 'CE';
export type Difficulty = 'easy' | 'medium' | 'hard';
export type JudgeMode = 'exact' | 'float' | 'spj' | 'functional';
export type ProblemState = 'solved' | 'attempted' | 'untried';

export type Sample = { id: number; stdin: string; expected_stdout: string; position: number };
export type TestCase = {
  id: number; problem: number; stdin: string; expected_stdout: string;
  position: number; is_public: boolean; subtask: string; score: number;
};

export type Problem = {
  id: number; slug: string; title: string; statement: string;
  input_description: string; output_description: string; constraints: string;
  starter: string; kind: 'stdio' | 'paperleet';
  judge_mode?: JudgeMode; float_tolerance?: number;
  checker_code?: string; checker_language?: string; fail_fast?: boolean;
  difficulty: Difficulty;
  tags: string[]; source: string; upstream_id: string; version: number;
  time_limit_ms: number; memory_limit_mb: number;
  language_limits?: Record<string, { time_limit_ms: number; memory_limit_mb: number }>;
  published: boolean; owner: number; owner_username?: string;
  online_judge_available: boolean;
  samples: Sample[]; sample_count: number;
  // 只有题目拥有者或管理员拿得到私有测试数量，其他人是 null。
  private_test_count: number | null;
  user_status: ProblemState;
  submission_count?: number; accepted_count?: number; pass_rate?: number | null;
};

export type Assignment = {
  id: number; classroom: number; classroom_name: string; title: string; description: string;
  problems: number[]; problem_count: number; due_at: string | null; published: boolean;
};

// report 只含安全摘要：不含私有输入、期望输出和原始输出。
// 沙箱没有返回资源数据时 time_ms/memory_kb 是 null，页面必须显示“不可用”而不是 0。
export type TestRecord = {
  id: string; layer: string; passed: boolean; why: string; message: string;
  time_ms: number | null; memory_kb: number | null;
};
export type SubmissionReport = {
  problem: string; official: boolean; language: string; source_sha256: string;
  problem_version: number; limits: { time_limit_ms: number; memory_limit_mb: number };
  summary: Record<string, [number, number]>; tests: TestRecord[];
};

export type Submission = {
  id: string; owner: number; problem: number; problem_title: string; assignment: number | null;
  language: string; code: string; source_sha256: string; status: SubmissionStatus;
  verdict: string; report: SubmissionReport | null; error: string;
  created_at: string; updated_at: string;
};

export type RunResult = {
  sandbox_status: string; stdout: string; stderr: string;
  // 退出码与资源数据都可能缺失（例如超时、被信号终止、沙箱未上报）。
  exit_status: number | null;
  time_ms: number | null;
  memory_kb: number | null;
  matched?: boolean;
};
export type Run = {
  id: string; owner: number; problem: number; problem_title: string; language: string;
  code: string; stdin: string; sample: number | null; is_sample: boolean;
  status: SubmissionStatus; result: RunResult | null; error: string;
  time_limit_ms: number; memory_limit_mb: number; created_at: string; updated_at: string;
};

// 每个学生 × 题目单元的结论由服务端聚合，前端只负责展示。
export type ResultCell = {
  problem_id: number; status: string; verdict: string; passed: boolean; needs_review: boolean;
};
export type ResultRow = {
  student_id: number; username: string; first_name: string;
  score: string; passed: number; total: number; needs_review: boolean; results: ResultCell[];
};
export type AssignmentResults = {
  assignment: { id: number; title: string; classroom_id: number; classroom_name: string; problem_count: number };
  problems: Array<{ id: number; title: string }>;
  rows: ResultRow[];
  generated_at: string;
};

export type Progress = { total: number; solved: number; attempted: number; unsolved: number };

export type Health = { ok: boolean; mode: string; version: string; auth_required: boolean; judge: { ready: boolean }; ai: { configured: boolean } };

export type Page<T> = { count: number; next: string | null; previous: string | null; results: T[] };

let csrfToken = '';
let onExpired: (() => void) | null = null;
let verifying = false;

/**
 * 会话失效时通知界面重新登录。
 * 只有用 /api/v1/session/ 复核确认已经是匿名，才判定会话失效；
 * 否则越权请求返回的 403 会让用户莫名被登出。
 */
export function onSessionExpired(callback: () => void) {
  onExpired = callback;
  return () => { if (onExpired === callback) onExpired = null; };
}

async function confirmLoggedOut(status: number, path: string, fetcher: typeof fetch): Promise<boolean> {
  if (verifying || (status !== 401 && status !== 403)) return false;
  if (path.startsWith('/api/v1/session/') || path.startsWith('/api/v1/login/')) return false;
  verifying = true;
  try {
    const value = await api<{ user: User | null }>('/api/v1/session/', {}, fetcher);
    if (value.user) return false;
    csrfToken = '';
    onExpired?.();
    return true;
  } catch {
    return false;
  } finally {
    verifying = false;
  }
}

function errorMessage(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(errorMessage).join('；');
  if (value && typeof value === 'object') {
    return Object.entries(value)
      .map(([key, item]) => `${['error', 'detail', 'non_field_errors'].includes(key) ? '' : key + '：'}${errorMessage(item)}`)
      .join('；');
  }
  return '请求失败，请稍后重试。';
}

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function api<T>(path: string, init: RequestInit = {}, fetcher: typeof fetch = fetch): Promise<T> {
  if (!path.startsWith('/api/') || path.includes('..') || path.includes('\\')) throw new ApiError('无效接口路径。', 400);
  const method = (init.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !csrfToken) await session(fetcher);
  let response: Response;
  try {
    response = await fetcher(path, {
      ...init, credentials: 'same-origin', redirect: 'error', cache: 'no-store',
      headers: {
        ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...(!['GET', 'HEAD', 'OPTIONS'].includes(method) ? { 'X-CSRFToken': csrfToken } : {}),
        ...init.headers,
      },
    });
  } catch {
    // 断网或服务未启动时 fetch 直接抛错，不能把英文异常原样丢给师生。
    throw new ApiError('网络连接失败，请检查网络后重试。', 0);
  }
  const contentType = response.headers.get('content-type') || '';
  const value = contentType.includes('application/json') ? await response.json() : null;
  if (!response.ok) {
    if (await confirmLoggedOut(response.status, path, fetcher)) throw new ApiError('登录已失效，请重新登录。', 401);
    // 没有 JSON 错误体时（网关/代理直接返回状态码）也要给出可读的中文原因。
    const fallback = response.status === 503
      ? '服务暂时不可用（判题或数据服务未就绪），请稍后重试。'
      : response.status === 429
        ? '操作过于频繁，请稍后再试。'
        : response.status === 403
          ? '没有访问权限，请联系教师确认班级或作业。'
          : `接口返回 ${response.status}，请检查服务和登录状态。`;
    throw new ApiError(value ? errorMessage(value) : fallback, response.status);
  }
  return value as T;
}

// 查询串只保留有值的参数，避免把空字符串当成筛选条件发给服务端。
export function query(params: Record<string, string | number | null | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

/**
 * 提交与运行的幂等编号。
 * crypto.randomUUID 只在安全上下文（https 或 localhost）可用，
 * 校园网常见 http 访问下必须退回手写 UUID v4，否则提交会直接报错。
 */
export function newId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
  const bytes = new Uint8Array(16);
  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') cryptoApi.getRandomValues(bytes);
  else for (let index = 0; index < bytes.length; index += 1) bytes[index] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function session(fetcher: typeof fetch = fetch) {
  const value = await api<{ user: User | null; csrfToken: string }>('/api/v1/session/', {}, fetcher);
  csrfToken = value.csrfToken;
  return value;
}

export async function signIn(username: string, password: string) {
  const value = await api<{ user: User; csrfToken: string }>('/api/v1/login/', {
    method: 'POST', body: JSON.stringify({ username, password }),
  });
  csrfToken = value.csrfToken;
  return value.user;
}

export async function signOut() {
  await api('/api/v1/logout/', { method: 'POST', body: '{}' });
  csrfToken = '';
}

export async function changePassword(current: string, next: string) {
  const value = await api<{ ok: boolean; csrfToken: string }>('/api/v1/password/', {
    method: 'POST', body: JSON.stringify({ current_password: current, new_password: next }),
  });
  csrfToken = value.csrfToken;
}

/** 下载服务端生成的 CSV。失败时把服务端中文提示交给页面展示，不静默失败。 */
export async function download(path: string, filename: string) {
  let response: Response;
  try {
    response = await fetch(path, { credentials: 'same-origin', redirect: 'error', cache: 'no-store' });
  } catch {
    throw new ApiError('网络连接失败，请检查网络后重试。', 0);
  }
  if (!response.ok) {
    const contentType = response.headers.get('content-type') || '';
    const value = contentType.includes('application/json') ? await response.json() : null;
    throw new ApiError(value ? errorMessage(value) : `下载失败（${response.status}）。`, response.status);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // 立刻回收会让部分浏览器取消下载，延后释放。
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
