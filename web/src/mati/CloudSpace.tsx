import { useRef, useState } from "react";
import HeroArtwork from "./HeroArtwork";

export type Attachment = { kind: "代码" | "报错"; text: string };

export default function CloudSpace({ authenticated, onLogin, onAttach }: {
  authenticated: boolean;
  onLogin: () => void;
  onAttach: (item: Attachment) => void;
}) {
  const editor = useRef<HTMLTextAreaElement>(null);
  const [notice, setNotice] = useState("");
  const error = "IndexError: list index out of range";
  function attachSelection() {
    const node = editor.current;
    const text = node?.value.slice(node.selectionStart, node.selectionEnd);
    if (!text?.trim()) { setNotice("先在编辑框里选中要讨论的代码。"); return; }
    onAttach({ kind: "代码", text });
    setNotice("");
  }
  if (!authenticated) return (
    <section className="mt-band mt-stub mt-campus">
      <div className="mt-card mt-cloud-entry">
        <HeroArtwork />
        <div className="mt-campus-copy">
          <div className="mt-stub-head"><h1>云码空间</h1><span className="mt-tag">需登录</span></div>
          <p>在这里编写 Python 代码，练习分析程序报错。请使用学校账号登录后进入。</p>
          <div className="cta">
            <a className="mt-btn mt-btn-ghost" href="#/">返回首页</a>
            <button className="mt-btn mt-btn-primary" onClick={onLogin}>登录</button>
          </div>
        </div>
      </div>
    </section>
  );
  return <section className="mt-band mt-stub"><div className="mt-card">
    <div className="mt-stub-head"><h1>云码空间</h1><span className="mt-tag">示例练习</span></div>
    <div className="mt-cloud-exercise">
      <h2>第一位同学的成绩</h2><p>阅读这段 Python 代码，看看列表索引出了什么问题。</p>
      <textarea className="zh-code" ref={editor} aria-label="示例代码" spellCheck={false}
        defaultValue={'scores = [82, 91, 76]\nprint(scores[3])'} />
      <p>原始示例报错　<code>{error}</code></p>
      <div className="cta"><button className="mt-btn mt-btn-ghost" onClick={attachSelection}>附上选中代码</button>
        <button className="mt-btn mt-btn-ghost" onClick={() => onAttach({ kind: "报错", text: error })}>附上示例报错</button>
        <a className="mt-btn mt-btn-ghost" href="#/">返回首页</a></div>
      <div role="status">{notice}</div>
    </div>
  </div></section>;
}
