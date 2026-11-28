export const languages = {
  python: 'Python 3', c: 'C', cpp: 'C++', java: 'Java',
  javascript: 'JavaScript (Node.js)', typescript: 'TypeScript',
  go: 'Go', rust: 'Rust', csharp: 'C#', kotlin: 'Kotlin',
} as const;

export type Language = keyof typeof languages;

export function isLanguage(value: string | null): value is Language {
  return value !== null && Object.prototype.hasOwnProperty.call(languages, value);
}

export function languageLabel(value: string): string {
  return isLanguage(value) ? languages[value] : value;
}

export function editorLabel(language: Language) {
  return `${language === 'python' ? 'Python' : languages[language]} 代码`;
}

export function starterFor(language: Language, pythonStarter: string): string {
  const starters: Record<Language, string> = {
    python: pythonStarter,
    c: '#include <stdio.h>\n\nint main(void) {\n    return 0;\n}\n',
    cpp: '#include <iostream>\n\nint main() {\n    return 0;\n}\n',
    java: 'public class Main {\n    public static void main(String[] args) {\n    }\n}\n',
    javascript: 'const input = require("node:fs").readFileSync(0, "utf8");\n',
    typescript: 'import { readFileSync } from "node:fs";\n\nconst input: string = readFileSync(0, "utf8");\n',
    go: 'package main\n\nfunc main() {\n}\n',
    rust: 'fn main() {\n}\n',
    csharp: 'using System;\n\nclass Program {\n    static void Main() {\n    }\n}\n',
    kotlin: 'fun main() {\n}\n',
  };
  return starters[language];
}
