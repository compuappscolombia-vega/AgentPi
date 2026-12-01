import Prism from 'prismjs';
import 'prismjs/components/prism-markup';
import 'prismjs/components/prism-css';
import 'prismjs/components/prism-clike';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-jsx';
import 'prismjs/components/prism-tsx';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-bash';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-sql';
import 'prismjs/components/prism-yaml';
import 'prismjs/components/prism-c';
import 'prismjs/components/prism-cpp';
import 'prismjs/components/prism-csharp';
import 'prismjs/components/prism-java';
import 'prismjs/components/prism-go';
import 'prismjs/components/prism-rust';
import 'prismjs/components/prism-markup-templating';
import 'prismjs/components/prism-php';
import 'prismjs/components/prism-markdown';
import 'prismjs/components/prism-docker';
import 'prismjs/components/prism-toml';
import 'prismjs/components/prism-diff';

export interface HighlightSpan {
  text: string;
  className?: string;
}

const LANGUAGE_ALIASES: Record<string, string> = {
  py: 'python',
  python: 'python',
  python3: 'python',
  ts: 'typescript',
  typescript: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  javascript: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  shell: 'bash',
  shellscript: 'bash',
  console: 'bash',
  terminal: 'bash',
  json: 'json',
  jsonc: 'json',
  sql: 'sql',
  postgresql: 'sql',
  postgres: 'sql',
  mysql: 'sql',
  sqlite: 'sql',
  yml: 'yaml',
  yaml: 'yaml',
  css: 'css',
  scss: 'css',
  html: 'markup',
  xml: 'markup',
  svg: 'markup',
  markup: 'markup',
  c: 'c',
  cpp: 'cpp',
  'c++': 'cpp',
  cc: 'cpp',
  cs: 'csharp',
  csharp: 'csharp',
  'c#': 'csharp',
  java: 'java',
  go: 'go',
  golang: 'go',
  rs: 'rust',
  rust: 'rust',
  php: 'php',
  md: 'markdown',
  markdown: 'markdown',
  dockerfile: 'docker',
  docker: 'docker',
  toml: 'toml',
  diff: 'diff',
};

export function resolvePrismLanguage(rawLanguage?: string): string | null {
  const normalized = (rawLanguage || '')
    .trim()
    .toLowerCase()
    .replace(/^language-/, '');
  if (!normalized) return null;
  const mapped = LANGUAGE_ALIASES[normalized] || normalized;
  return Prism.languages[mapped] ? mapped : null;
}

function pushTokenToLines(
  token: string | Prism.Token,
  inheritedClass: string | undefined,
  lines: HighlightSpan[][],
): void {
  if (typeof token === 'string') {
    const parts = token.split('\n');
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) {
        lines.push([]);
      }
      if (parts[i].length > 0) {
        lines[lines.length - 1].push({
          text: parts[i],
          className: inheritedClass,
        });
      }
    }
    return;
  }

  const aliasList = Array.isArray(token.alias)
    ? token.alias
    : token.alias
      ? [token.alias]
      : [];
  const tokenClass = ['token', token.type, ...aliasList]
    .filter(Boolean)
    .join(' ');
  const combinedClass = inheritedClass
    ? `${inheritedClass} ${tokenClass}`
    : tokenClass;

  const content = token.content;
  if (typeof content === 'string') {
    pushTokenToLines(content, combinedClass, lines);
  } else if (Array.isArray(content)) {
    for (const child of content) {
      pushTokenToLines(child, combinedClass, lines);
    }
  } else if (content) {
    pushTokenToLines(content, combinedClass, lines);
  }
}

export function highlightCodeToLines(
  code: string,
  languageHint?: string,
): HighlightSpan[][] {
  const source = code || '';
  const prismLang = resolvePrismLanguage(languageHint);
  if (!prismLang) {
    return source.split('\n').map((line) => (line ? [{ text: line }] : []));
  }

  try {
    const grammar = Prism.languages[prismLang];
    const tokens = Prism.tokenize(source, grammar);
    const lines: HighlightSpan[][] = [[]];
    for (const token of tokens) {
      pushTokenToLines(token, undefined, lines);
    }
    return lines;
  } catch {
    return source.split('\n').map((line) => (line ? [{ text: line }] : []));
  }
}
