import { javascript } from '@codemirror/lang-javascript';
import CodeMirror from '@uiw/react-codemirror';

export default function CodeEditor({ path, value, onChange }: { path: string; value: string; onChange: (text: string) => void }) {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const language = /\.[cm]?[jt]sx?$/.test(path) ? [javascript({ jsx: true, typescript: /tsx?$/.test(path) })] : [];
  return (
    <CodeMirror
      className="min-h-0 flex-1 overflow-auto rounded-lg border border-border text-xs"
      theme={dark ? 'dark' : 'light'}
      extensions={language}
      value={value}
      onChange={onChange}
    />
  );
}
