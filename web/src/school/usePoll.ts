import { useEffect, useRef } from 'react';

/**
 * 轮询终态任务。
 * - 只在 active 时轮询，任务结束后由调用方把 active 置 false，自动停止；
 * - 页面在后台时暂停请求，回到前台立即补一次；
 * - 单次请求失败不终止轮询，由调用方决定要不要展示错误。
 */
export function usePolling(active: boolean, tick: () => Promise<void>, intervalMs = 1200) {
  const ref = useRef(tick);
  ref.current = tick;
  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let timer = 0;
    const schedule = (ms: number) => { timer = window.setTimeout(run, ms); };
    async function run() {
      if (stopped) return;
      if (document.hidden) { schedule(intervalMs); return; }
      try { await ref.current(); } catch { /* 交给调用方在 tick 内处理 */ }
      if (!stopped) schedule(intervalMs);
    }
    const onVisible = () => { if (!document.hidden && !stopped) { window.clearTimeout(timer); void run(); } };
    document.addEventListener('visibilitychange', onVisible);
    schedule(intervalMs);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [active, intervalMs]);
}
