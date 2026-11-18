import type { Difficulty, ProblemState } from './api';

// 视图状态全部放在地址栏 hash 里：刷新、收藏、分享都能回到同一个筛选。
// 组件不持有第二份筛选状态，避免地址栏和页面显示不一致。
export type BankFilters = {
  q: string;
  difficulty: '' | Difficulty;
  tag: string;
  status: '' | ProblemState;
  page: number;
};

export type HistoryFilters = {
  problem: number | null;
  assignment: number | null;
  verdict: string;
  // 仅教师可用：按学生用户名筛选。
  student: string;
  page: number;
};

export type Route =
  | { view: 'bank'; filters: BankFilters }
  | { view: 'problem'; id: number; assignment: number | null }
  | { view: 'assignments' }
  | { view: 'assignment'; id: number }
  | { view: 'classroom'; id: number }
  | { view: 'submission'; id: string }
  | { view: 'history'; filters: HistoryFilters }
  | { view: 'progress' }
  | { view: 'results'; assignment: number | null }
  | { view: 'classrooms' }
  | { view: 'publish' }
  | { view: 'account' };

export const emptyBank: BankFilters = { q: '', difficulty: '', tag: '', status: '', page: 1 };
export const emptyHistory: HistoryFilters = { problem: null, assignment: null, verdict: '', student: '', page: 1 };

function number(value: string | null): number | null {
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function page(value: string | null): number {
  return number(value) ?? 1;
}

export function parseHash(hash: string): Route {
  const text = hash.replace(/^#/, '') || '/problems';
  const [path, search = ''] = text.split('?');
  const params = new URLSearchParams(search);
  const segments = path.split('/').filter(Boolean);

  if (['assignment', 'classroom', 'submission'].includes(segments[0]) && segments[1]) {
    if (segments[0] === 'submission') return { view: 'submission', id: segments[1] };
    const id = number(segments[1]);
    if (id) return segments[0] === 'assignment' ? { view: 'assignment', id } : { view: 'classroom', id };
  }

  if (segments[0] === 'problems' && segments[1]) {
    return { view: 'problem', id: number(segments[1]) ?? 0, assignment: number(params.get('assignment')) };
  }
  switch (segments[0]) {
    case 'assignments':
      return { view: 'assignments' };
    case 'history':
      return {
        view: 'history',
        filters: {
          problem: number(params.get('problem')),
          assignment: number(params.get('assignment')),
          verdict: params.get('verdict') ?? '',
          student: params.get('student') ?? '',
          page: page(params.get('page')),
        },
      };
    case 'progress':
      return { view: 'progress' };
    case 'results':
      return { view: 'results', assignment: number(params.get('assignment')) };
    case 'classrooms':
      return { view: 'classrooms' };
    case 'publish':
      return { view: 'publish' };
    case 'account':
      return { view: 'account' };
    default:
      break;
  }
  if (segments[0] === 'problems') {
    const difficulty = params.get('difficulty') ?? '';
    const status = params.get('status') ?? '';
    return {
      view: 'bank',
      filters: {
        q: params.get('q') ?? '',
        difficulty: ['easy', 'medium', 'hard'].includes(difficulty) ? (difficulty as Difficulty) : '',
        tag: params.get('tag') ?? '',
        status: ['solved', 'attempted', 'untried'].includes(status) ? (status as ProblemState) : '',
        page: page(params.get('page')),
      },
    };
  }
  return { view: 'bank', filters: emptyBank };
}

export function toHash(route: Route): string {
  const build = (path: string, params: Record<string, string | number | null | undefined>) => {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value === null || value === undefined || value === '' || (key === 'page' && value === 1)) continue;
      search.set(key, String(value));
    }
    const text = search.toString();
    return `#${path}${text ? `?${text}` : ''}`;
  };
  switch (route.view) {
    case 'bank': {
      const { q, difficulty, tag, status, page } = route.filters;
      return build('/problems', { q, difficulty, tag, status, page });
    }
    case 'problem':
      return build(`/problems/${route.id}`, { assignment: route.assignment });
    case 'assignment': return `#/assignment/${route.id}`;
    case 'classroom': return `#/classroom/${route.id}`;
    case 'submission': return `#/submission/${route.id}`;
    case 'history':
      return build('/history', { ...route.filters });
    case 'results':
      return build('/results', { assignment: route.assignment });
    case 'assignments':
    case 'progress':
    case 'classrooms':
    case 'publish':
    case 'account':
      return `#/${route.view}`;
    default:
      return '#/problems';
  }
}

export function navigate(route: Route) {
  const next = toHash(route);
  if (location.hash === next) return;
  location.hash = next;
}

export function navigatePath(path: string) {
  if (location.hash !== `#${path}`) location.hash = path;
}
