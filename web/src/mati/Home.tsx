import { useEffect, useRef, useState } from "react";
import { DIFF_LABEL, PUBLIC_PROBLEMS } from "./mock";
import type { AuthTab } from "./AuthModal";
import HeroArtwork from "./HeroArtwork";

/** 公开首页：课堂横幅、价值带、题库预览、论文学习带与页脚。 */
export default function Home({ onAuth }: { onAuth: (t: AuthTab) => void }) {
  const copy = useRef<HTMLDivElement>(null);
  const [slide, setSlide] = useState(0);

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
          {slide === 0 ? (
            <>
              <h1 className="agent">
                <span className="line"><span className="line-in">知环教育智能体</span></span>
              </h1>
              <p className="mt-pipes">
                <span>用 AI 解决教育问题</span>
                <span>与高校协作</span>
                <span>让高校更高效</span>
              </p>
            </>
          ) : (
            <>
              <h1>
                <span className="line"><span className="line-in">拾级而上，</span></span>
                <span className="line"><span className="line-in">码到自成。</span></span>
              </h1>
              <p className="sub">
                广州理工的程序设计教学平台：真实隔离判题、AI 助教引导、班级作业与成绩，
                在一个平台里完成。先看看题库，再决定要不要开始。
              </p>
            </>
          )}
          <div className="cta">
            <a className="mt-btn mt-btn-primary" href="#preview">浏览题库</a>
            <button className="mt-btn mt-btn-ghost" onClick={() => onAuth("login")}>登录开始练习</button>
          </div>
          <div className="note">无需注册即可预览题库与论文学习区；运行与提交需登录。</div>
        </div>
        <figure hidden={slide !== 0} className="mt-seal-slide">
          <iframe src="/media/seal/index.html" title="广州理工学院校徽动效" />
        </figure>
        {slide === 1 && <HeroArtwork />}
        <span className="sr-only" aria-live="polite">当前画面：{slide === 0 ? "知环教育智能体" : "机房课堂"}</span>
        <div className="mt-slide-select" role="group" aria-label="选择轮播画面">
          {["知环智能体", "机房课堂"].map((label, index) => (
            <button key={label} type="button" aria-label={label}
              aria-pressed={slide === index} onClick={() => setSlide(index)} />
          ))}
        </div>
      </section>

      <section className="mt-band" id="about">
        <div className="mt-values">
          <div>
            <h3>真实隔离判题</h3>
            <p>代码在独立沙箱执行，六种结论可复核；服务失败会明确告知，绝不冒充答案错误。</p>
          </div>
          <div>
            <h3>AI 助教<span className="mt-tag">本期未启用</span></h3>
            <p>启发式引导而非直接给答案：定位认知难点，标注依据，陪你自己走下一步。</p>
          </div>
          <div>
            <h3>班级与作业成绩</h3>
            <p>教师建班布置多题作业，成绩矩阵一键导出 CSV；学生只看自己的进度与提交。</p>
          </div>
        </div>
      </section>

      <section className="mt-band" id="preview">
        <div className="mt-sec-h">
          <h2>题库预览</h2>
          <span className="sub">无需登录 · 仅公开题面与样例</span>
        </div>
        <div className="mt-card">
          <table>
            <thead>
              <tr><th style={{ width: 80 }}>题号</th><th>题目</th><th style={{ width: 90 }}>难度</th><th style={{ width: 160 }}>标签</th><th style={{ width: 110 }}>公开样例</th></tr>
            </thead>
            <tbody>
              {PUBLIC_PROBLEMS.map((p) => (
                <tr key={p.id}>
                  <td className="num">{p.display_code}</td>
                  <td>{p.title}</td>
                  <td className="mt-diff">{DIFF_LABEL[p.difficulty]}</td>
                  <td>{p.tags.map((t) => <span className="mt-chip" key={t}>{t}</span>)}</td>
                  <td className="num">{p.sample_count} 组</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-foot-note">
            私有测试与参考解不对外公开。
            <button className="mt-linklike" style={{ marginLeft: 8 }} onClick={() => onAuth("login")}>登录后运行与提交</button>
          </div>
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
        <span>© 2026 广州理工学院 · 码梯编程教学平台</span>
        <span>基于 MIT 许可的 PaperLeet 离线快照构建 · 来源见 docs/UPSTREAM.md</span>
      </footer>
    </>
  );
}
