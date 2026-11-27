import { useEffect, useRef, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import ServiceScene, { type SceneId } from "./ServiceScene";
import "./home-services.css";

interface Service {
  id: SceneId;
  name: string;
  title: string;
  description: string;
  status: string;
  link?: { text: string; href: string };
}

const services: Service[] = [
  { id: "code", name: "代码", title: "写下解法，用样例验证想法", description: "在云码空间选一道题，用 Python 写下解法。把实际输出和样例放在一起比较，再回看提交记录，看看哪次修改解决了问题。",
    status: "登录后可在线练习", link: { text: "进入云码空间", href: "#/code" } },
  { id: "tutor", name: "助教", title: "陪学生走过卡住的那一步", description: "和高校教师一起，把课堂里反复遇到的难点做成提问线索。学生遇到错题时，可以沿着提示再试一次。",
    status: "教学空间已开放 · AI 辅导规划中", link: { text: "进入高校空间", href: "#/campus" } },
  { id: "interview", name: "面试", title: "从真实面经里，找到下一道追问", description: "把同学分享的面试经历按岗位整理，提取反复出现的追问。准备面试时，可以对照自己的项目逐项梳理。",
    status: "面经服务规划中" },
  { id: "research", name: "学术", title: "带着问题，读懂一段论文", description: "在原文旁解释术语、对照实验条件。读到陌生结论时，可以顺着批注找到支撑它的那组数据。",
    status: "论文助手规划中", link: { text: "查看论文学习区", href: "#papers" } },
  { id: "forum", name: "论坛", title: "从一串讨论里，找到有用的回答", description: "把散落在回帖里的经验整理在一起，保留不同意见和出处，让同学能核实信息，也能继续友善地交流。",
    status: "校园论坛规划中" },
  { id: "life", name: "生活", title: "让课表和社团日程排得开", description: "把课程、约定和活动放进同一张时间表。遇到撞期时，先看可用时段，再决定怎样安排。",
    status: "日程助手规划中" },
];

function ServiceCase({ service }: { service: Service }) {
  const [paused, setPaused] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    const pref = matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => setPaused(pref.matches);
    pref.addEventListener("change", change);
    return () => pref.removeEventListener("change", change);
  }, []);
  const [step, setStep] = useState(0);
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = host.current;
    if (!element || paused || !("IntersectionObserver" in window)) return;
    let visible = false;
    let timer: number | undefined;
    function schedule() {
      window.clearInterval(timer);
      if (visible && !document.hidden) timer = window.setInterval(() => setStep(n => (n + 1) % 3), 4200);
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.intersectionRatio >= 0.4;
      schedule();
    }, { threshold: 0.4 });
    observer.observe(element);
    document.addEventListener("visibilitychange", schedule);
    return () => { observer.disconnect(); window.clearInterval(timer); document.removeEventListener("visibilitychange", schedule); };
  }, [paused]);
  return <article className="svc-case" aria-labelledby={`svc-${service.id}`}>
    <div className="svc-description">
      <h3 id={`svc-${service.id}`}>AI + {service.name}</h3>
      <p className="svc-subtitle">{service.title}</p>
      <p>{service.description}</p>
      <small>{service.status}</small>
      {service.link && <a href={service.link.href}>{service.link.text}<ArrowUpRight size={16} aria-hidden="true" /></a>}
    </div>
    <div className="svc-player" ref={host} role="group" aria-label={service.name + "场景演示"}>
      <ServiceScene id={service.id} step={step} />
    </div>
  </article>;
}

export default function CampusServices() {
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = list.current;
    if (!container || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        entry.target.classList.toggle("svc-revealed", entry.isIntersecting);
      }
    });
    container.classList.add("svc-observed");
    container.querySelectorAll(".svc-case").forEach(row => observer.observe(row));
    return () => { observer.disconnect(); container.classList.remove("svc-observed"); };
  }, []);

  return <section id="about" className="mt-services" aria-labelledby="services-heading">
    <div className="mt-services-inner">
      <h2 id="services-heading">知环智能体，塑造AI校园</h2>
      <div className="svc-cases" ref={list}>
        {services.map(service => <ServiceCase key={service.id} service={service} />)}
      </div>
    </div>
  </section>;
}
