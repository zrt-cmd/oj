import { isLanguage, languages, type Language } from './languages';

export default function LanguageSelect({ value, onChange }: {
  value: Language;
  onChange: (language: Language) => void;
}) {
  return <select className="school-language-select" aria-label="编程语言" value={value} onChange={event => {
    if (isLanguage(event.target.value)) onChange(event.target.value);
  }}>
    {Object.entries(languages).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
  </select>;
}
