import { api, download, query } from "../school/api";
import type { Language } from "../school/languages";
import type { AdminUser, Assignment, AssignmentResults, Classroom, ClassroomMember, Difficulty, JudgeMode, Page, Problem, Progress, Role, Run, Submission, TestCase } from "../school/api";

export type { AdminUser, Assignment, Classroom, ClassroomMember as Member, Difficulty, JudgeMode, Page, Problem, ResultRow, Role, Run, Submission, TestCase, User } from "../school/api";

export type Completion = {
  assignment_id: number; passed: number; total: number; state: "none" | "doing" | "done" | "late";
  problems: { id: number; title: string; passed: boolean }[];
};
type Overview = { classroom_count: number; student_count: number; published_count: number; needs_review_count: number };
type Calendar = { month: string; today: string; days_in_month: number; dates: { date: string; count: number }[] };

function post<T>(path: string, body: unknown) {
  return api<T>(path, { method: "POST", body: JSON.stringify(body) });
}
function patch<T>(path: string, body: unknown) {
  return api<T>(path, { method: "PATCH", body: JSON.stringify(body) });
}
function del(path: string) {
  return api<void>(path, { method: "DELETE" });
}

async function allPages<T>(getPage: (page: number) => Promise<Page<T>>) {
  const first = await getPage(1);
  const results = [...first.results];
  let current = first;
  for (let page = 2; current.next; page++) {
    current = await getPage(page);
    results.push(...current.results);
  }
  return { ...first, results, next: null, previous: null };
}

const problemFilters = (q = "", difficulty = "", status = "", page = 1, tag = "") =>
  query({ q, difficulty, status, page, tag, online: 1 });
export const listProblems = (...args: Parameters<typeof problemFilters>) =>
  api<Page<Problem>>("/api/v1/problems/" + problemFilters(...args));
export const listAllProblems = () => allPages(page => listProblems("", "", "", page));
export const randomProblem = (q: string, difficulty: string, status: string, tag: string) =>
  api<Problem | null>("/api/v1/problems/random/" + problemFilters(q, difficulty, status, 1, tag));
export const recommendedProblem = () => api<Problem | null>("/api/v1/problems/recommendation/");
export const problemTags = () => api<Record<string, number>>("/api/v1/problems/tag-counts/");
export const getProblem = (id: number) => api<Problem>(`/api/v1/problems/${id}/?online=1`);
export const displayCode = (problem: Pick<Problem, "id" | "slug">) =>
  problem.slug.match(/^p(\d+)(?:-|$)/i)?.[0].replace(/-$/, "").toUpperCase() ?? `#${problem.id}`;

export const createSubmission = (input: { problem: number; assignment: number | null; code: string; id: string; language: Language }) =>
  post<Submission>("/api/v1/submissions/", input);
export const getSubmission = (id: string) => api<Submission>(`/api/v1/submissions/${id}/`);
export const cancelSubmission = (id: string) => post<Submission>(`/api/v1/submissions/${id}/cancel/`, {});
export const listSubmissions = (filters: { problem?: number; assignment?: number }, page = 1) =>
  api<Page<Submission>>("/api/v1/submissions/" + query({ ...filters, page, mine: 1 }));
export const createRun = (input: { problem: number; code: string; language: Language; stdin?: string; sample?: number }) =>
  post<Run>("/api/v1/runs/", input);
export const getRun = (id: string) => api<Run>(`/api/v1/runs/${id}/`);
export const getProgress = () => api<Progress>("/api/v1/progress/");
export const getCalendar = () => api<Calendar>("/api/v1/practice-calendar/");

export const listClassrooms = () => allPages(page => api<Page<Classroom>>(`/api/v1/classrooms/?page=${page}`));
export const createClassroom = (name: string) => post<Classroom>("/api/v1/classrooms/", { name });
export const joinClassroom = (join_code: string) => post<Classroom>("/api/v1/classrooms/join/", { join_code });
export const listMembers = (id: number) => api<ClassroomMember[]>(`/api/v1/classrooms/${id}/members/`);
export const enrollMember = (id: number, username: string) => post(`/api/v1/classrooms/${id}/enroll/`, { username });
export const removeMember = (id: number, username: string) => post(`/api/v1/classrooms/${id}/remove-member/`, { username });
export const listAssignments = () => allPages(page => api<Page<Assignment>>(`/api/v1/assignments/?page=${page}`));
export const createAssignment = (input: Omit<Assignment, "id" | "classroom_name" | "problem_count">) =>
  post<Assignment>("/api/v1/assignments/", input);
export const publishAssignment = (id: number) => api<Assignment>(`/api/v1/assignments/${id}/`, {
  method: "PATCH", body: JSON.stringify({ published: true }),
});
export const getResults = (id: number) => api<AssignmentResults>(`/api/v1/assignments/${id}/results/`);
export const downloadResults = (id: number) =>
  download(`/api/v1/assignments/${id}/results/?export=csv`, `assignment-${id}-results.csv`);
export const teacherOverview = () => api<Overview>("/api/v1/assignments/overview/");
export const myAssignmentCompletion = async () =>
  (await allPages(page => api<Page<Completion>>(`/api/v1/assignments/completion/?page=${page}`))).results;

// ---- 教师 / 超管题库与测试点管理 ----
export type ManageProblemPayload = {
  slug: string; title: string; statement: string;
  input_description?: string; output_description?: string; constraints?: string;
  starter?: string; difficulty: Difficulty; tags?: string[]; source?: string;
  judge_mode?: JudgeMode; float_tolerance?: number;
  checker_code?: string; checker_language?: string; fail_fast?: boolean;
  time_limit_ms?: number; memory_limit_mb?: number; published?: boolean;
};

export const listManageProblems = (params: {
  q?: string; difficulty?: string; published?: string; mine?: number; judge_mode?: string; ordering?: string; page?: number;
} = {}) => api<Page<Problem>>("/api/v1/problems/" + query(params));
export const getManageProblem = (id: number) => api<Problem>(`/api/v1/problems/${id}/`);
export const createProblem = (input: ManageProblemPayload) => post<Problem>("/api/v1/problems/", input);
export const updateProblem = (id: number, input: Partial<ManageProblemPayload>) =>
  patch<Problem>(`/api/v1/problems/${id}/`, input);
export const deleteProblem = (id: number) => del(`/api/v1/problems/${id}/`);

export const listTestCases = (problemId: number) =>
  allPages(page => api<Page<TestCase>>(`/api/v1/test-cases/${query({ problem: problemId, page })}`));
export const createTestCase = (input: Omit<TestCase, "id">) => post<TestCase>("/api/v1/test-cases/", input);
export const updateTestCase = (id: number, input: Partial<Omit<TestCase, "id" | "problem">>) =>
  patch<TestCase>(`/api/v1/test-cases/${id}/`, input);
export const deleteTestCase = (id: number) => del(`/api/v1/test-cases/${id}/`);

export type ImportFormat = "json" | "jsonl" | "csv";
export type ImportItemResult = {
  index: number; slug: string; title: string;
  difficulty?: Difficulty; judge_mode?: JudgeMode;
  public_count?: number; private_count?: number; will_publish?: boolean;
  action: "create" | "update" | "duplicate" | "error";
  reason: string;
};
export type ImportResult = {
  dry_run: boolean; total: number; valid_count: number; duplicate_count: number; error_count: number;
  created: number; updated: number; published: number;
  items: ImportItemResult[];
};

export function importProblemsFile(input: { file: File; dry_run: boolean; update: boolean; publish: boolean }) {
  const form = new FormData();
  form.append("file", input.file);
  form.append("dry_run", input.dry_run ? "1" : "0");
  form.append("update", input.update ? "1" : "0");
  form.append("publish", input.publish ? "1" : "0");
  return api<ImportResult>("/api/v1/problems/import/", { method: "POST", body: form });
}

export function importProblemsText(input: { format: ImportFormat; content: string; dry_run: boolean; update: boolean; publish: boolean }) {
  return post<ImportResult>("/api/v1/problems/import/", input);
}

export const downloadImportTemplate = (format: ImportFormat) =>
  download(`/api/v1/problems/import-template/?fmt=${format}`, `oj-problems-template.${format}`);

// ---- 超管账号管理 ----
export const listAdminUsers = (params: { role?: string; is_active?: string; q?: string; page?: number } = {}) =>
  api<Page<AdminUser>>("/api/v1/users/" + query(params));
export const createAdminUser = (input: { username: string; password: string; role: Role; first_name?: string }) =>
  post<AdminUser>("/api/v1/users/", input);
export const updateAdminUser = (id: number, input: { first_name?: string; role?: Role; is_active?: boolean }) =>
  patch<AdminUser>(`/api/v1/users/${id}/`, input);
export const resetAdminUserPassword = (id: number, new_password: string) =>
  post<void>(`/api/v1/users/${id}/reset-password/`, { new_password });

export function problemLink(id: number, assignment?: number | null) {
  return `#/code/${id}` + query({ assignment });
}
