import { api, download, query } from "../school/api";
import type { Language } from "../school/languages";
import type { Assignment, AssignmentResults, Classroom, ClassroomMember, Page, Problem, Progress, Run, Submission } from "../school/api";

export type { Assignment, Classroom, ClassroomMember as Member, Page, Problem, ResultRow, Run, Submission, User } from "../school/api";

export type Completion = {
  assignment_id: number; passed: number; total: number; state: "none" | "doing" | "done" | "late";
  problems: { id: number; title: string; passed: boolean }[];
};
type Overview = { classroom_count: number; student_count: number; published_count: number; needs_review_count: number };
type Calendar = { month: string; today: string; days_in_month: number; dates: { date: string; count: number }[] };

function post<T>(path: string, body: unknown) {
  return api<T>(path, { method: "POST", body: JSON.stringify(body) });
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
  api<Page<Problem>>("/api/v1/problems/" + problemFilters(...args) + "&catalog=1");
export const listAllProblems = () => allPages(page => api<Page<Problem>>("/api/v1/problems/" + problemFilters("", "", "", page)));
export const randomProblem = (q: string, difficulty: string, status: string, tag: string) =>
  api<Problem | null>("/api/v1/problems/random/" + problemFilters(q, difficulty, status, 1, tag));
export const recommendedProblem = () => api<Problem | null>("/api/v1/problems/recommendation/");
export const problemTags = () => api<Record<string, number>>("/api/v1/problems/tag-counts/?catalog=1");
export const getProblem = (id: number) => api<Problem>(`/api/v1/problems/${id}/?catalog=1`);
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
export const getProgress = (catalog = false) => api<Progress>("/api/v1/progress/" + query({ catalog: catalog ? 1 : null }));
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

export function problemLink(id: number, assignment?: number | null) {
  return `#/code/${id}` + query({ assignment });
}
