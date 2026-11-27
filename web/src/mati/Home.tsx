import { Fragment, useEffect, useRef, useState } from "react";
import CampusServices from "./CampusServices";
import HeroArtwork from "./HeroArtwork";

const SLIDE_DURATIONS_MS = [20_000, 5_000];

/** 公开首页：课堂横幅、价值带、题库预览、论文学习带与页脚。 */
export default function Home() {
  const copy = useRef<HTMLDivElement>(null);
  const [slide, setSlide] = useState(0); // 每次进入首页必从第一帧开始（不持久化）
  const [resetTick, setResetTick] = useState(0);

  // 每张按实际可见时间计时；手动选帧后重新计时。
  useEffect(() => {
    const hero = copy.current?.closest(".mt-hero");
    if (!hero) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let visible = false;
    let remaining = SLIDE_DURATIONS_MS[slide];
    let started = 0;
    let timer: number | undefined;
    function syncTimer() {
      if (visible && !document.hidden && !motion.matches) {
        if (timer !== undefined) return;
        started = performance.now();
        timer = window.setTimeout(() => setSlide((slide + 1) % SLIDE_DURATIONS_MS.length), remaining);
      } else if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
        remaining = Math.max(0, remaining - (performance.now() - started));
      }
    }
    const io = new IntersectionObserver((entries) => {
      visible = entries[entries.length - 1].isIntersecting;
      syncTimer();
    });
    io.observe(hero);
    document.addEventListener("visibilitychange", syncTimer);
    motion.addEventListener("change", syncTimer);
    return () => {
      window.clearTimeout(timer);
      io.disconnect();
      document.removeEventListener("visibilitychange", syncTimer);
      motion.removeEventListener("change", syncTimer);
    };
  }, [slide, resetTick]);

  const choose = (index: number) => { setSlide(index); setResetTick(t => t + 1); };

  // 滚入视口即重播入场；滞回阈值（≥35% 播、≤15% 复位）防边界抖动反复重播
  useEffect(() => {
    const el = copy.current;
    const hero = el?.closest(".mt-hero");
    if (!el || !hero) return;
    const io = new IntersectionObserver((entries) => {
      // 同帧可能跨多个 threshold 产生多条 entry，按序应用，末条为准
      for (const entry of entries) {
        if (entry.intersectionRatio >= 0.35) hero.classList.add("in");
        else if (entry.intersectionRatio <= 0.15) hero.classList.remove("in");
      }
    }, { threshold: [0.15, 0.35] });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <>
      <section className="mt-hero" aria-label="首页轮播" aria-roledescription="轮播">
        <div className="copy" ref={copy}>
          {/* key=slide 强制换帧重建文案节点，CSS 渐入每轮重播（否则 React 复用节点不动画） */}
          <Fragment key={slide}>
          {slide === 0 ? (
            <>
              <h1 className="agent">
                <span className="line"><span className="line-in">知环教育智能体</span></span>
              </h1>
              <p className="mt-pipes">
                <span>与高校共创</span>
                <span>从课堂学习到校园生活</span>
              </p>
            </>
          ) : (
            <>
              <h1 className="oneline">
                <span className="line"><span className="line-in">知行一面，学无止境。</span></span>
              </h1>
              <p className="mt-pipes">
                <span>跟班学习</span>
                <span>自主练习</span>
                <span>回看提交记录</span>
              </p>
            </>
          )}
          <div className="cta">
            <a className="mt-btn mt-btn-solid" href="#/campus">高校空间</a>
            <a className="mt-btn mt-btn-pill" href="#/code">云码空间</a>
          </div>
          </Fragment>
        </div>
        <figure hidden={slide !== 0} className="mt-seal-slide">
          <iframe src="/media/zhihuan/index.html" title="知环蓝银薄片交互动效" />
        </figure>
        {slide === 1 && <HeroArtwork />}
        <span className="sr-only" aria-live="polite">当前画面：{slide === 0 ? "知环教育智能体" : "机房课堂"}</span>
        <div className="mt-slide-select" role="group" aria-label="选择轮播画面">
          {["知环智能体", "机房课堂"].map((label, index) => (
            <button key={label} type="button" aria-label={label}
              aria-pressed={slide === index} onClick={() => choose(index)} />
          ))}
        </div>
      </section>

      <CampusServices />

      <section className="mt-band" id="preview">
        <div className="mt-card mt-papers">
          <div><h2>在线题库</h2><p>登录后浏览编程题目、公开样例及个人练习记录。</p></div>
          <a className="mt-btn mt-btn-solid" href="#/code">进入云码空间</a>
        </div>
      </section>

      <section className="mt-band" id="papers">
        <div className="mt-card mt-papers">
          <div>
            <h2>论文学习区</h2>
            <p>58 篇论文 · 78 个练习模块（PaperLeet 开源快照）。本机学习记录，不计入正式成绩。</p>
          </div>
          <span className="mt-tag">即将开放</span>
        </div>
      </section>

      <footer className="mt-footer">
        <span>© 2026 广州理工学院 · 知环校园 AI 服务平台</span>
        <span>基于 MIT 许可的 PaperLeet 离线快照构建 · 来源见 docs/UPSTREAM.md</span>
      </footer>
    </>
  );
}
