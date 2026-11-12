import type { Difficulty } from './api';

const DIFFICULTY: Record<Difficulty, string> = { easy: '简单', medium: '中等', hard: '困难' };

export function difficultyLabel(value: string): string {
  return DIFFICULTY[value as Difficulty] ?? value;
}

export function dateTime(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN', { hour12: false });
}

export function date(iso: string | null): string {
  if (!iso) return '—';
  const value = new Date(iso);
  return Number.isNaN(value.getTime()) ? '—' : value.toLocaleDateString('zh-CN');
}

// 沙箱没有上报资源数据时服务端给 null：显示“不可用”，不能显示 0 或 NaN。
export function duration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '不可用';
  if (!Number.isFinite(ms) || ms <= 0) return '0 ms';
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

export function memory(kb: number | null | undefined): string {
  if (kb === null || kb === undefined) return '不可用';
  if (!Number.isFinite(kb) || kb <= 0) return '0 KB';
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.round(kb)} KB`;
}

export function bytes(count: number): string {
  return count >= 1024 ? `${(count / 1024).toFixed(1)} KB` : `${count} B`;
}

// 截止时间只剩不到一天时给出醒目提示，避免学生误判。
export function dueState(iso: string | null): { text: string; overdue: boolean; soon: boolean } {
  if (!iso) return { text: '不限时', overdue: false, soon: false };
  const due = new Date(iso).getTime();
  if (Number.isNaN(due)) return { text: '不限时', overdue: false, soon: false };
  const left = due - Date.now();
  if (left <= 0) return { text: `已于 ${dateTime(iso)} 截止`, overdue: true, soon: false };
  const hours = left / 3_600_000;
  if (hours < 24) return { text: `${dateTime(iso)} 截止（不足 24 小时）`, overdue: false, soon: true };
  return { text: `${dateTime(iso)} 截止`, overdue: false, soon: false };
}
