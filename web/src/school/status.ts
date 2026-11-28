import type { Submission, SubmissionStatus, Verdict } from './api';

// 页面上的结论只有一个来源：服务端的 status 与 verdict。
// 这里把两者映射成中文，任何页面都不许自己拼“通过/失败”的判断。
export type Tone = 'ok' | 'bad' | 'warn' | 'info' | 'muted';

type Result = { text: string; tone: Tone; code: string };

const VERDICTS: Record<Verdict, { text: string; tone: Tone }> = {
  AC: { text: '通过', tone: 'ok' },
  WA: { text: '答案错误', tone: 'bad' },
  TLE: { text: '运行超时', tone: 'bad' },
  MLE: { text: '内存超限', tone: 'bad' },
  RE: { text: '运行错误', tone: 'bad' },
  OLE: { text: '输出超限', tone: 'bad' },
  CE: { text: '编译错误', tone: 'bad' },
};

const STATUS: Record<SubmissionStatus, { text: string; tone: Tone }> = {
  queued: { text: '排队中', tone: 'info' },
  running: { text: '评测中', tone: 'info' },
  succeeded: { text: '评测完成', tone: 'muted' },
  // 服务故障不是学生的答案错误，必须与 WA 视觉上区分开。
  failed: { text: '服务失败', tone: 'warn' },
  cancelled: { text: '已取消', tone: 'muted' },
};

export function isTerminal(status: string): boolean {
  return status === 'succeeded' || status === 'failed' || status === 'cancelled';
}

export function isRunning(status: string): boolean {
  return status === 'queued' || status === 'running';
}

export function verdictCode(verdict: string): Verdict | null {
  return Object.prototype.hasOwnProperty.call(VERDICTS, verdict) ? (verdict as Verdict) : null;
}

/** 一句话结论，用于结果卡片、历史列表和总览计数。 */
export function outcome(submission: Pick<Submission, 'status' | 'verdict'>): Result {
  const { status, verdict } = submission;
  if (status === 'succeeded') {
    const known = verdictCode(verdict);
    if (!known) return { text: '评测完成但没有结论', tone: 'warn', code: '' };
    return { ...VERDICTS[known], code: known };
  }
  const fallback = STATUS[status as SubmissionStatus] ?? { text: '状态未知，请联系教师', tone: 'warn' as Tone };
  return { ...fallback, code: '' };
}

export function isAccepted(submission: Pick<Submission, 'status' | 'verdict'>): boolean {
  return submission.status === 'succeeded' && submission.verdict === 'AC';
}

/** 逐例摘要：只说明第几组通过与否，不含私有输入和期望输出。 */
export function caseSummary(report: Submission['report']): { passed: number; total: number } | null {
  if (!report) return null;
  const entries = Object.values(report.summary ?? {});
  if (!entries.length) return null;
  return entries.reduce(
    (total, entry) => ({ passed: total.passed + entry[0], total: total.total + entry[1] }),
    { passed: 0, total: 0 },
  );
}

export function errorMessages(report: Submission['report']): string[] {
  if (!report) return [];
  return (report.tests ?? []).filter(test => !test.passed && test.message).map(test => test.message);
}

// 教师成绩矩阵的单元：服务端只给状态码，中文由前端统一映射。
const CELLS: Record<string, { text: string; tone: Tone }> = {
  ac: { text: '通过', tone: 'ok' },
  pending: { text: '评测中', tone: 'info' },
  failed: { text: '服务失败', tone: 'warn' },
  cancelled: { text: '已取消', tone: 'muted' },
  ungraded: { text: '历史未评', tone: 'muted' },
  none: { text: '未提交', tone: 'muted' },
};

export function cell(cellStatus: string, verdict: string): Result {
  if (cellStatus === 'wrong') {
    const known = verdictCode(verdict);
    return { text: known ? VERDICTS[known].text : '未通过', tone: 'bad', code: verdict };
  }
  const value = CELLS[cellStatus];
  return value ? { ...value, code: '' } : { text: '状态未知', tone: 'warn', code: '' };
}
