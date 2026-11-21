import { BookOpen, CalendarDays, Check, Code2, FileText, ListChecks, MessagesSquare, Quote, Sparkles } from "lucide-react";

export type SceneId = "code" | "tutor" | "interview" | "research" | "forum" | "life";

const illustrated = {
  tutor: { image: "/brand/hero-clay.webp", alt: "课堂里老师和学生一起查看二叉树练习，桌边是知环助手。",
    notes: [["学生提问", "为什么遍历时少了一个节点？"], ["知环提示", "试着沿左子树，把访问顺序写下来。"], ["学生验证", "补上右子树，再用三个节点走一遍。"]] },
  code: { image: "/media/code-practice.webp", alt: "学生在编辑器里编写程序，桌上的白色知环机器人亮着青蓝色双眼，张开双臂。",
    notes: [["读题", "读入两个整数，输出它们的和。"], ["写代码", "将输入转为整数，再计算总和。"], ["运行样例", "输入 3 和 5，预期输出 8。"]] },
};

const screens = {
  interview: { icon: ListChecks, name: "面经笔记", notes: [["经验摘录", "先从一段真实经历入手。"], ["常见追问", "为什么选择缓存，而不是扩容？"], ["准备清单", "说明约束、比较方案、验证结果。"]] },
  research: { icon: BookOpen, name: "论文精读", notes: [["原文选段", "关注实验中唯一改变的条件。"], ["术语批注", "消融实验逐项去掉模块，比较效果。"], ["实验对照", "两组使用相同数据，指标相差 4 个百分点。"]] },
  forum: { icon: MessagesSquare, name: "校园讨论", notes: [["讨论主题", "今晚想用实验室，需要先预约吗？"], ["讨论摘要", "不同楼栋安排不同，先确认开放时间。"], ["核实信息", "从原帖回到学院发布的开放通知。"]] },
  life: { icon: CalendarDays, name: "随身课表", notes: [["周三日程", "下午有一节实验课和一次社团碰面。"], ["时间冲突", "15:00 的碰面和实验课重叠了。"], ["调期建议", "16:00 碰面，课后留出 25 分钟。"]] },
};

function ScreenContent({ id, step }: { id: keyof typeof screens; step: number }) {
  switch (id) {
    case "interview":
      return <><h4>后端开发 · 项目经历</h4><blockquote><Quote size={18} />面试官顺着我的项目，问起了缓存方案。</blockquote>
        <div className="svc-checks"><span className={step >= 1 ? "marked" : ""}><Check />梳理方案取舍</span><span className={step === 2 ? "marked" : ""}><Check />补充验证结果</span></div></>;
    case "research":
      return <><h4>消融实验</h4><p>保持训练条件一致，<mark>移除检索模块</mark>，观察模型准确率的变化。</p>
        <div className={'svc-bars ' + (step === 2 ? 'emphasized' : '')}><div>完整模型<i style={{ width: "68%" }} />86%</div><div>移除模块<i style={{ width: "65%" }} />82%</div></div></>;
    case "forum":
      return <><h4>实验室的晚间开放时间</h4><div className="svc-post"><span>林</span><p>我们在一号楼，晚上要提前预约。</p></div>
        <div className="svc-post"><span>陈</span><p>二号楼的安排有更新，学院发了通知。</p></div>
        <div className={'svc-source ' + (step === 2 ? 'marked' : '')}><FileText size={15} />学院实验室开放通知</div></>;
    case "life":
      return <><h4>星期三</h4><div className="svc-agenda"><div><time>14:00</time><b>程序设计实验<small>至 15:35 · 实验楼</small></b></div>
        <div className={step === 1 ? "conflict" : ""}><time>{step === 2 ? "16:00" : "15:00"}</time><b>社团碰面<small>{["学生活动中心", "与实验课重叠", "建议时段"][step]}</small></b></div></div></>;
  }
}

export default function ServiceScene({ id, step }: { id: SceneId; step: number }) {
  if (id === "code" || id === "tutor") {
    const { image, alt, notes } = illustrated[id];
    return <div className={`svc-scene svc-illustration svc-${id}`}>
      <img src={image} alt={alt} loading="lazy" decoding="async" />
      <div className="svc-photo-note" key={step}>
        {id === "code" ? <Code2 /> : <Sparkles />}<div><small>{notes[step][0]}</small><strong>{notes[step][1]}</strong></div>
      </div>
    </div>;
  }
  const { name, icon: Icon, notes } = screens[id];
  return <div className={`svc-scene svc-interface svc-${id}`}>
    <div className="svc-composition">
      <div className="svc-window"><header><Icon size={18} />{name}</header><div className="svc-document"><ScreenContent id={id} step={step} /></div></div>
      <div className="svc-annotation" key={step}><Sparkles size={19} /><div><small>{notes[step][0]}</small><strong>{notes[step][1]}</strong></div></div>
    </div>
  </div>;
}
