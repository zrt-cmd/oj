import type { AuthTab } from "./AuthModal";

/** 高校空间路由占位：空间本体按 IA 计划后续交付；当前给显式建设状态，不伪造功能。 */
export default function CampusSpace({ onAuth }: { onAuth: (t: AuthTab) => void }) {
  return (
    <section className="mt-band mt-stub mt-campus">
      <div className="mt-card">
        <iframe className="mt-campus-seal" src="/media/seal/index.html" title="广州理工学院校徽交互动效" />
        <div className="mt-campus-copy">
          <div className="mt-stub-head">
            <h1>高校空间</h1>
            <span className="mt-tag">建设中</span>
          </div>
          <p>
            班级与成员、作业布置、成绩矩阵与 CSV 导出将在这里开放；
            教师与学生按角色看到各自视图，进入需登录。
          </p>
          <div className="cta">
            <a className="mt-btn mt-btn-ghost" href="#/">返回首页</a>
            <button className="mt-btn mt-btn-primary" onClick={() => onAuth("login")}>登录</button>
          </div>
        </div>
      </div>
    </section>
  );
}
