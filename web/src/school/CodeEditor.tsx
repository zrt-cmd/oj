import { python } from '@codemirror/lang-python';
import { cpp } from '@codemirror/lang-cpp';
import { java } from '@codemirror/lang-java';
import { javascript } from '@codemirror/lang-javascript';
import { rust } from '@codemirror/lang-rust';
import { csharp, kotlin } from '@codemirror/legacy-modes/mode/clike';
import { go } from '@codemirror/legacy-modes/mode/go';
import { indentUnit, StreamLanguage } from '@codemirror/language';
import { EditorView } from '@codemirror/view';
import CodeMirror from '@uiw/react-codemirror';
import { editorLabel, type Language } from './languages';

type Props = {
  value: string;
  onChange: (next: string) => void;
  readOnly?: boolean;
  label?: string;
  height?: string;
  language?: Language;
};

const syntax = {
  python: python(), c: cpp(), cpp: cpp(), java: java(), javascript: javascript(),
  typescript: javascript({ typescript: true }), go: StreamLanguage.define(go), rust: rust(),
  csharp: StreamLanguage.define(csharp), kotlin: StreamLanguage.define(kotlin),
};

// 关闭自动补全弹窗，避免考试环境下弹出的候选框打断输入。
export default function CodeEditor({ value, onChange, readOnly = false, language = 'python', label = editorLabel(language), height = 'min(40dvh, 340px)' }: Props) {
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
      syntax[language],
      indentUnit.of('    '),
      EditorView.lineWrapping,
      // aria-label 落在可编辑内容上，屏幕阅读器和浏览器验收才能定位到编辑器。
      EditorView.contentAttributes.of({ 'aria-label': label, 'aria-multiline': 'true', spellcheck: 'false' }),
    ]}
  />;
}
