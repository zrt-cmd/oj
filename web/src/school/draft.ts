// 浏览器草稿与“最近一次提交”的键名规则集中在这里：
// 草稿必须按账号 + 题目隔离，换账号不能看到上一个人的代码。
const draftKey = (user: number, problem: number) => `gzist.draft.${user}.${problem}`;
const lastKey = (user: number, problem: number) => `gzist.last.${user}.${problem}`;

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function write(key: string, value: string) {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}

function remove(key: string) {
  try { localStorage.removeItem(key); } catch { /* 忽略 */ }
}

export function loadDraft(user: number, problem: number): string | null {
  return read(draftKey(user, problem));
}

export function saveDraft(user: number, problem: number, code: string) {
  return write(draftKey(user, problem), code);
}

export function clearDraft(user: number, problem: number) {
  remove(draftKey(user, problem));
}

export function loadLastSubmission(user: number, problem: number): string | null {
  return read(lastKey(user, problem));
}

export function saveLastSubmission(user: number, problem: number, id: string) {
  write(lastKey(user, problem), id);
}

export function clearLastSubmission(user: number, problem: number) {
  remove(lastKey(user, problem));
}
