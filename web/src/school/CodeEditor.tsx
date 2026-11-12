import { python } from '@codemirror/lang-python';
import { indentUnit } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import CodeMirror from '@uiw/react-codemirror';

type Props = {
  value: string;
  onChange: (next: string) => void;
  readOnly?: boolean;
  label?: string;
  height?: string;
};

// Python 编辑器：语法高亮、四空格缩进、自动补全括号。
// 关闭自动补全弹窗，避免考试环境下弹出的候选框打断输入。
export default function CodeEditor({ value, onChange, readOnly = false, label = 'Python 代码', height = 'min(40dvh, 340px)' }: Props) {
  return <CodeMirror
    value={value}
    height={height}
    theme="light"
    readOnly={readOnly}
    editable={!readOnly}
    className="school-editor"
    onChange={onChange}
    basicSetup={{
      lineNumbers: true,
      foldGutter: false,
      highlightActiveLine: true,
      highlightActiveLineGutter: true,
      bracketMatching: true,
      closeBrackets: true,
      autocompletion: false,
      tabSize: 4,
    }}
    extensions={[
      python(),
      indentUnit.of('    '),
      EditorView.lineWrapping,
      // aria-label 落在可编辑内容上，屏幕阅读器和浏览器验收才能定位到编辑器。
      EditorView.contentAttributes.of({ 'aria-label': label, 'aria-multiline': 'true', spellcheck: 'false' }),
    ]}
  />;
}
