export const schoolMode = import.meta.env.VITE_API_MODE === 'school';
export type User = { id: number; username: string; first_name: string; role: 'student' | 'teacher'; is_staff: boolean };
export type Classroom = { id: number; name: string; teacher: number; join_code?: string; student_count: number };
export type Problem = { id: number; title: string; slug: string; statement: string; starter: string; kind: string; upstream_id: string; online_judge_available: boolean };
export type Assignment = { id: number; classroom: number; classroom_name: string; title: string; description: string; problems: number[]; due_at: string | null };
export type Submission = { id: string; owner: number; problem: number; problem_title: string; assignment: number | null; code: string; source_sha256: string; status: string; verdict: string; report: { tests: { id: string; passed: boolean; message?: string }[] } | null; error: string; created_at: string };
export type Hint = { id: string; submission: string; level: number; status: string; question: string; answer: string; error: string };
export type Page<T> = { count: number; next: string | null; previous: string | null; results: T[] };
let csrfToken = '';

function errorMessage(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(errorMessage).join('；');
  if (value && typeof value === 'object') return Object.entries(value).map(([key, item]) => `${['error', 'detail', 'non_field_errors'].includes(key) ? '' : key + '：'}${errorMessage(item)}`).join('；');
  return '请求失败，请稍后重试。';
}

export class ApiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

export async function api<T>(path: string, init: RequestInit = {}, fetcher: typeof fetch = fetch): Promise<T> {
  if (!path.startsWith('/api/') || path.includes('..') || path.includes('\\')) throw new ApiError('无效接口路径。', 400);
  const method = (init.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method) && !csrfToken) await session(fetcher);
  const response = await fetcher(path, {
    ...init, credentials: 'same-origin', redirect: 'error', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', ...(!['GET', 'HEAD', 'OPTIONS'].includes(method) ? { 'X-CSRFToken': csrfToken } : {}), ...init.headers },
  });
  const contentType = response.headers.get('content-type') || '';
  const value = contentType.includes('application/json') ? await response.json() : null;
  if (!response.ok) throw new ApiError(value ? errorMessage(value) : `接口返回 ${response.status}，请检查服务和登录状态。`, response.status);
  return value as T;
}

export async function session(fetcher: typeof fetch = fetch) {
  const value = await api<{ user: User | null; csrfToken: string }>('/api/v1/session/', {}, fetcher);
  csrfToken = value.csrfToken;
  return value;
}

export async function signIn(username: string, password: string) {
  const value = await api<{ user: User; csrfToken: string }>('/api/v1/login/', { method: 'POST', body: JSON.stringify({ username, password }) });
  csrfToken = value.csrfToken;
  return value.user;
}

export async function signOut() {
  await api('/api/v1/logout/', { method: 'POST', body: '{}' });
  csrfToken = '';
}
