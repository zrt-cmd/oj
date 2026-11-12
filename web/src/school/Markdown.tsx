import Markdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';

// 题面由教师录入，属于受信度较低的内容：
// 不启用 rehype-raw，HTML 一律按文本处理；链接只允许 http(s)、站内路径和锚点。
function safeHref(href: string | undefined): string {
  if (!href) return '#';
  if (/^(https?:)?\/\//i.test(href) || href.startsWith('/') || href.startsWith('#')) return href;
  return '#';
}

export default function StatementMarkdown({ text, className }: { text: string; className?: string }) {
  return <div className={`school-md${className ? ` ${className}` : ''}`}>
    <Markdown
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[rehypeKatex]}
      components={{
        a: ({ href, children }) => (
          <a href={safeHref(href)} target="_blank" rel="noreferrer noopener">{children}</a>
        ),
      }}
    >
      {text || ''}
    </Markdown>
  </div>;
}
