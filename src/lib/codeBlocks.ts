export type MessageSegment =
  | {
      type: 'markdown';
      content: string;
    }
  | {
      type: 'code';
      language: string;
      displayLanguage: string;
      filename: string;
      extension: string;
      code: string;
      isStreamingOpen?: boolean;
    };

interface LanguageSpec {
  id: string;
  label: string;
  ext: string;
}

const LANGUAGE_MAP: Record<string, LanguageSpec> = {
  py: { id: 'python', label: 'Python', ext: 'py' },
  python: { id: 'python', label: 'Python', ext: 'py' },
  python3: { id: 'python', label: 'Python', ext: 'py' },
  ts: { id: 'typescript', label: 'TypeScript', ext: 'ts' },
  typescript: { id: 'typescript', label: 'TypeScript', ext: 'ts' },
  tsx: { id: 'tsx', label: 'TSX', ext: 'tsx' },
  js: { id: 'javascript', label: 'JavaScript', ext: 'js' },
  javascript: { id: 'javascript', label: 'JavaScript', ext: 'js' },
  jsx: { id: 'jsx', label: 'JSX', ext: 'jsx' },
  mjs: { id: 'javascript', label: 'JavaScript', ext: 'mjs' },
  cjs: { id: 'javascript', label: 'JavaScript', ext: 'cjs' },
  json: { id: 'json', label: 'JSON', ext: 'json' },
  jsonc: { id: 'json', label: 'JSON', ext: 'json' },
  html: { id: 'html', label: 'HTML', ext: 'html' },
  htm: { id: 'html', label: 'HTML', ext: 'html' },
  xml: { id: 'xml', label: 'XML', ext: 'xml' },
  svg: { id: 'svg', label: 'SVG', ext: 'svg' },
  css: { id: 'css', label: 'CSS', ext: 'css' },
  scss: { id: 'scss', label: 'SCSS', ext: 'scss' },
  sql: { id: 'sql', label: 'SQL', ext: 'sql' },
  postgres: { id: 'sql', label: 'SQL', ext: 'sql' },
  postgresql: { id: 'sql', label: 'SQL', ext: 'sql' },
  mysql: { id: 'sql', label: 'SQL', ext: 'sql' },
  sqlite: { id: 'sql', label: 'SQL', ext: 'sql' },
  sh: { id: 'bash', label: 'Shell / Bash', ext: 'sh' },
  bash: { id: 'bash', label: 'Bash', ext: 'sh' },
  zsh: { id: 'bash', label: 'Zsh', ext: 'sh' },
  shell: { id: 'bash', label: 'Shell', ext: 'sh' },
  powershell: { id: 'powershell', label: 'PowerShell', ext: 'ps1' },
  ps1: { id: 'powershell', label: 'PowerShell', ext: 'ps1' },
  bat: { id: 'batch', label: 'Batch', ext: 'bat' },
  cmd: { id: 'batch', label: 'Batch', ext: 'bat' },
  yaml: { id: 'yaml', label: 'YAML', ext: 'yml' },
  yml: { id: 'yaml', label: 'YAML', ext: 'yml' },
  toml: { id: 'toml', label: 'TOML', ext: 'toml' },
  ini: { id: 'ini', label: 'INI', ext: 'ini' },
  env: { id: 'dotenv', label: '.env', ext: 'env' },
  md: { id: 'markdown', label: 'Markdown', ext: 'md' },
  markdown: { id: 'markdown', label: 'Markdown', ext: 'md' },
  csv: { id: 'csv', label: 'CSV', ext: 'csv' },
  go: { id: 'go', label: 'Go', ext: 'go' },
  golang: { id: 'go', label: 'Go', ext: 'go' },
  rs: { id: 'rust', label: 'Rust', ext: 'rs' },
  rust: { id: 'rust', label: 'Rust', ext: 'rs' },
  java: { id: 'java', label: 'Java', ext: 'java' },
  kt: { id: 'kotlin', label: 'Kotlin', ext: 'kt' },
  kotlin: { id: 'kotlin', label: 'Kotlin', ext: 'kt' },
  swift: { id: 'swift', label: 'Swift', ext: 'swift' },
  c: { id: 'c', label: 'C', ext: 'c' },
  cpp: { id: 'cpp', label: 'C++', ext: 'cpp' },
  'c++': { id: 'cpp', label: 'C++', ext: 'cpp' },
  cs: { id: 'csharp', label: 'C#', ext: 'cs' },
  csharp: { id: 'csharp', label: 'C#', ext: 'cs' },
  php: { id: 'php', label: 'PHP', ext: 'php' },
  rb: { id: 'ruby', label: 'Ruby', ext: 'rb' },
  ruby: { id: 'ruby', label: 'Ruby', ext: 'rb' },
  r: { id: 'r', label: 'R', ext: 'r' },
  dart: { id: 'dart', label: 'Dart', ext: 'dart' },
  lua: { id: 'lua', label: 'Lua', ext: 'lua' },
  dockerfile: { id: 'dockerfile', label: 'Dockerfile', ext: 'dockerfile' },
  docker: { id: 'dockerfile', label: 'Dockerfile', ext: 'dockerfile' },
  graphql: { id: 'graphql', label: 'GraphQL', ext: 'graphql' },
  regex: { id: 'regex', label: 'Regex', ext: 'txt' },
  diff: { id: 'diff', label: 'Diff', ext: 'diff' },
  txt: { id: 'text', label: 'Texto', ext: 'txt' },
  text: { id: 'text', label: 'Código', ext: 'txt' },
  plaintext: { id: 'text', label: 'Código', ext: 'txt' },
};

const EXT_TO_LANGUAGE: Record<string, string> = {
  py: 'python',
  ts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  jsx: 'jsx',
  mjs: 'javascript',
  cjs: 'javascript',
  json: 'json',
  html: 'html',
  htm: 'html',
  xml: 'xml',
  svg: 'svg',
  css: 'css',
  scss: 'scss',
  sql: 'sql',
  sh: 'bash',
  bash: 'bash',
  zsh: 'zsh',
  ps1: 'powershell',
  bat: 'bat',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  ini: 'ini',
  env: 'env',
  md: 'markdown',
  csv: 'csv',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  swift: 'swift',
  c: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  h: 'c',
  hpp: 'cpp',
  cs: 'csharp',
  php: 'php',
  rb: 'ruby',
  r: 'r',
  dart: 'dart',
  lua: 'lua',
  graphql: 'graphql',
  txt: 'txt',
};

const KNOWN_EXTENSIONS = new Set(Object.keys(EXT_TO_LANGUAGE));

function resolveLanguageSpec(rawLang: string | undefined, filename?: string, code?: string): LanguageSpec {
  const cleaned = (rawLang || '').trim().toLowerCase();
  if (cleaned && LANGUAGE_MAP[cleaned]) {
    return LANGUAGE_MAP[cleaned];
  }

  if (filename) {
    const lowerFile = filename.toLowerCase();
    if (lowerFile === 'dockerfile') {
      return LANGUAGE_MAP.dockerfile;
    }
    const dotIdx = lowerFile.lastIndexOf('.');
    if (dotIdx > 0 && dotIdx < lowerFile.length - 1) {
      const ext = lowerFile.slice(dotIdx + 1);
      const mappedLang = EXT_TO_LANGUAGE[ext];
      if (mappedLang && LANGUAGE_MAP[mappedLang]) {
        return LANGUAGE_MAP[mappedLang];
      }
    }
  }

  if (code) {
    const inferred = inferLanguageFromCode(code);
    if (inferred && LANGUAGE_MAP[inferred]) {
      return LANGUAGE_MAP[inferred];
    }
  }

  if (cleaned) {
    return {
      id: cleaned,
      label: cleaned.toUpperCase(),
      ext: KNOWN_EXTENSIONS.has(cleaned) ? cleaned : 'txt',
    };
  }

  return { id: 'code', label: 'Código', ext: 'txt' };
}

function inferLanguageFromCode(code: string): string {
  const sample = code.slice(0, 1500);
  const lines = sample.split('\n').map((l) => l.trim()).filter(Boolean);
  const first = lines[0] || '';

  if (/^#!.*\bpython/i.test(first)) return 'python';
  if (/^#!.*\b(bash|sh|zsh)\b/i.test(first)) return 'bash';
  if (/^\s*<!DOCTYPE\s+html/i.test(sample) || /<\/(html|body|div|script|head)>/i.test(sample)) {
    return 'html';
  }
  if (/^\s*\{[\s\S]*":\s*[\s\S]*\}\s*$/m.test(sample) && !/\b(function|const|let|def|import)\b/.test(sample)) {
    return 'json';
  }
  if (/^\s*(SELECT\b[\s\S]+\bFROM\b|INSERT\s+INTO\b|CREATE\s+TABLE\b|UPDATE\s+\w+\s+SET\b|DELETE\s+FROM\b)/im.test(sample)) {
    return 'sql';
  }
  if (
    /^\s*(from\s+[a-zA-Z0-9_.]+\s+import\s+|def\s+[a-zA-Z_][a-zA-Z0-9_]*\s*\(|if\s+__name__\s*==\s*['"]__main__['"]|elif\s+)/m.test(
      sample,
    ) ||
    (/^\s*import\s+[a-zA-Z_][a-zA-Z0-9_.]*(\s+as\s+[a-zA-Z_][a-zA-Z0-9_]*)?\s*$/m.test(sample) &&
      !/;\s*$/m.test(sample))
  ) {
    return 'python';
  }
  if (
    /\b(interface\s+[A-Z][a-zA-Z0-9_]*|type\s+[A-Z][a-zA-Z0-9_]*\s*=|:\s*(string|number|boolean|Promise<))\b/.test(
      sample,
    )
  ) {
    return /\breturn\s+<[A-Za-z]/.test(sample) ? 'tsx' : 'typescript';
  }
  if (
    /^\s*(import\s+.*from\s+['"]|export\s+(default\s+)?(function|const|class)|const\s+\w+\s*=|let\s+\w+\s*=|function\s+\w+\s*\()/m.test(
      sample,
    )
  ) {
    return /\breturn\s+<[A-Za-z]/.test(sample) ? 'jsx' : 'javascript';
  }
  if (/^\s*package\s+[a-z_][a-z0-9_]*\s*$/m.test(sample) && /\bfunc\s+/.test(sample)) {
    return 'go';
  }
  if (/\bfn\s+[a-z_][a-z0-9_]*\s*\(/.test(sample) && /\blet\s+(mut\s+)?\w+/.test(sample)) {
    return 'rust';
  }
  if (/^\s*(curl\s+|npm\s+|pnpm\s+|yarn\s+|pip\s+|python3?\s+|git\s+|docker\s+|cd\s+|mkdir\s+|export\s+[A-Z_]+=)/m.test(sample)) {
    return 'bash';
  }
  if (/^\s*<\?php/i.test(sample)) return 'php';
  if (/^\s*[.#a-zA-Z][a-zA-Z0-9_.,:\s>-]*\{\s*$/m.test(sample) && /:\s*[^;]+;/.test(sample)) {
    return 'css';
  }
  return '';
}

function sanitizeFilename(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^[`'"]+|[`'"]+$/g, '')
    .split(/[\\/]/)
    .pop() || '';
  return cleaned.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function extractFilenameFromCandidateText(text: string): string | undefined {
  if (!text) return undefined;
  const normalized = text.trim();
  if (!normalized) return undefined;

  // Match patterns like `auto_gen_doc.py`, Archivo: script.ts, Estructura del Script: auto_gen_doc.py, file="foo.js", typescript:src/utils.ts
  const regex = /(?:^|[\s:`"'(=/\\])([a-zA-Z0-9_-][a-zA-Z0-9._-]{0,60}\.([a-zA-Z0-9]{1,10}))(?=$|[\s`"'():,;!?])/g;
  let lastMatch: string | undefined;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(normalized)) !== null) {
    const ext = match[2].toLowerCase();
    if (KNOWN_EXTENSIONS.has(ext)) {
      lastMatch = sanitizeFilename(match[1]);
    }
  }
  return lastMatch;
}

function extractFilenameFromCodeHeader(code: string): string | undefined {
  const firstLines = code.split('\n').slice(0, 3);
  for (const line of firstLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^(#|\/\/|\/\*|--)\s*(archivo|file|filename|ruta|path|script)?[:\s]*/i.test(trimmed)) {
      const candidate = extractFilenameFromCandidateText(trimmed);
      if (candidate) return candidate;
    }
  }
  return undefined;
}

function buildDownloadFilename(
  explicitFilename: string | undefined,
  spec: LanguageSpec,
  codeIndex: number,
): string {
  if (explicitFilename) {
    return explicitFilename;
  }
  if (spec.ext === 'dockerfile') {
    return 'Dockerfile';
  }
  const suffix = codeIndex > 1 ? `_${codeIndex}` : '';
  return `codigo_pi${suffix}.${spec.ext}`;
}

function parseFenceMeta(infoString: string): { lang: string; filename?: string } {
  const trimmed = infoString.trim();
  if (!trimmed) return { lang: '' };

  // Support `python:auto_gen_doc.py`
  const colonMatch = trimmed.match(/^([a-zA-Z0-9_+-]+):([^\s]+)$/);
  if (colonMatch) {
    return {
      lang: colonMatch[1],
      filename: extractFilenameFromCandidateText(colonMatch[2]),
    };
  }

  const tokens = trimmed.split(/\s+/);
  const first = tokens[0] || '';
  const fileFromRest = extractFilenameFromCandidateText(trimmed);
  if (fileFromRest && first === fileFromRest) {
    const dotIdx = first.lastIndexOf('.');
    const ext = dotIdx > 0 ? first.slice(dotIdx + 1).toLowerCase() : '';
    return {
      lang: EXT_TO_LANGUAGE[ext] || ext,
      filename: fileFromRest,
    };
  }

  return {
    lang: first.replace(/[{},]/g, ''),
    filename: fileFromRest,
  };
}

function looksLikeMarkdownProseOrList(trimmed: string): boolean {
  if (!trimmed) return false;
  // Markdown headings (note: `# comment` inside python stays indented or has lowercase/code words; markdown headings usually have `## `, `### `, or `# Title` in Spanish prose)
  if (/^#{2,6}\s+/.test(trimmed)) return true;
  // Bullet lists or numbered lists
  if (/^([-*+]|\d+[.)])\s+/.test(trimmed)) return true;
  // Blockquote
  if (/^>\s+/.test(trimmed)) return true;
  // Markdown table row
  if (/^\|.*\|$/.test(trimmed)) return true;
  return false;
}

function scoreRawCodeLine(line: string, inCodeBlock: boolean): number {
  const trimmed = line.trim();
  if (!trimmed) return 0;
  if (looksLikeMarkdownProseOrList(trimmed)) return -3;

  // High-confidence programming starters
  if (/^#!\/(usr\/bin|bin)\//.test(trimmed)) return 5;
  if (/^from\s+[a-zA-Z_][a-zA-Z0-9_.]*\s+import\s+/.test(trimmed)) return 4;
  if (
    /^import\s+([a-zA-Z_][a-zA-Z0-9_.]*(\s+as\s+\w+)?|\{[^}]+\}\s+from\s+['"][^'"]+['"]|\*\s+as\s+\w+\s+from\s+['"][^'"]+['"])/.test(
      trimmed,
    )
  ) {
    return 4;
  }
  if (
    /^(export\s+(default\s+)?)?(async\s+)?(def|function|class|interface|type|enum|struct|impl|package)\s+[a-zA-Z_][a-zA-Z0-9_<]*[\s(:{=]/.test(
      trimmed,
    )
  ) {
    return 4;
  }
  if (/^(const|let|var)\s+[a-zA-Z_$][a-zA-Z0-9_$]*\s*[:=]/.test(trimmed)) return 4;
  if (/^(if\s+__name__\s*==|elif\s+.*:|else\s*:|try\s*:|except\b.*:|finally\s*:)/.test(trimmed)) {
    return 4;
  }
  if (
    /^(SELECT\s+.+\s+FROM|INSERT\s+INTO\s+\w+|UPDATE\s+\w+\s+SET|DELETE\s+FROM\s+\w+|CREATE\s+(TABLE|VIEW|INDEX|DATABASE)|ALTER\s+TABLE)\b/i.test(
      trimmed,
    )
  ) {
    return 4;
  }
  if (/^<!DOCTYPE\s+html/i.test(trimmed) || /^<\/?(html|head|body|script|style|div|form|section)\b[^>]*>$/i.test(trimmed)) {
    return 4;
  }

  // Medium-confidence code signals
  if (/^(return|raise|throw|await|yield|break|continue)\b/.test(trimmed) && !/[.!?]$/.test(trimmed)) {
    return 2;
  }
  if (/^(if|for|while|switch|catch)\s*\(.*\)\s*\{?$/.test(trimmed)) return 3;
  if (/^(if|for|while|with)\s+.+:\s*$/.test(trimmed) && !/[áéíóúñ¿¡]/i.test(trimmed.split('#')[0])) {
    return 3;
  }
  if (/^[a-zA-Z_][a-zA-Z0-9_.]*\s*=\s*[^=]/.test(trimmed) && !/\s(es|son|para|que|con|las|los)\s/i.test(trimmed)) {
    return 3;
  }
  if (/^[a-zA-Z_][a-zA-Z0-9_.]*\([^)]*\)\s*[;{]?$/.test(trimmed)) return 3;
  if (/^[a-zA-Z_][a-zA-Z0-9_.]*\.[a-zA-Z_][a-zA-Z0-9_]*\(/.test(trimmed)) return 3;
  if (/^@[a-zA-Z_][a-zA-Z0-9_.]*(\(|$)/.test(trimmed)) return 3;
  if (/^[}\]);]+$/.test(trimmed)) return 3;

  // Context-dependent code lines (inside an already-detected code block)
  if (inCodeBlock) {
    if (/^( {2,}|\t+)\S/.test(line)) return 2;
    if (/^(#|\/\/|\/\*|\*|--\s)/.test(trimmed)) return 2;
    if (/[{}();=<>[\]]/.test(trimmed) && !/[¿¡]/.test(trimmed)) return 1;
    // Sentence in prose (starts capitalized Spanish prose ending in `.` or `,` with multiple plain words and no code symbols)
    if (
      /^[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+(?:\s+[a-záéíóúñ,]+){3,}[.:]?$/.test(trimmed) &&
      !/[=(){}[\];_]/.test(trimmed)
    ) {
      return -3;
    }
  }

  return 0;
}

function splitUnfencedCodeInMarkdown(
  markdownText: string,
  codeCounterStart: number,
): { segments: MessageSegment[]; nextCounter: number } {
  const lines = markdownText.split('\n');
  const segments: MessageSegment[] = [];
  let proseBuffer: string[] = [];
  let codeCounter = codeCounterStart;

  const flushProse = () => {
    const joined = proseBuffer.join('\n').trim();
    if (joined) {
      segments.push({ type: 'markdown', content: joined });
    }
    proseBuffer = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const startScore = scoreRawCodeLine(line, false);

    if (startScore >= 3) {
      // Collect candidate code run
      let j = i + 1;
      let totalScore = startScore;
      let nonEmptyCodeLines = 1;
      let lastCodeLineIdx = i;

      while (j < lines.length) {
        const candidate = lines[j];
        const trimmed = candidate.trim();

        if (!trimmed) {
          // Look ahead across up to 2 blank lines to keep functions/imports grouped together
          let lookahead = j + 1;
          while (lookahead < lines.length && !lines[lookahead].trim() && lookahead - j <= 2) {
            lookahead++;
          }
          if (lookahead < lines.length && scoreRawCodeLine(lines[lookahead], true) > 0) {
            j++;
            continue;
          }
          break;
        }

        const lineScore = scoreRawCodeLine(candidate, true);
        if (lineScore > 0) {
          totalScore += lineScore;
          nonEmptyCodeLines++;
          lastCodeLineIdx = j;
          j++;
        } else {
          break;
        }
      }

      if (nonEmptyCodeLines >= 2 && totalScore >= 6) {
        const rawCode = lines.slice(i, lastCodeLineIdx + 1).join('\n').replace(/\s+$/, '');
        // Check preceding prose lines for filename cue (e.g. "Estructura del Script: auto_gen_doc.py")
        const prevProseTail = proseBuffer.slice(-2).join('\n');
        const inferredFilename =
          extractFilenameFromCandidateText(prevProseTail) ||
          extractFilenameFromCodeHeader(rawCode);

        flushProse();
        codeCounter += 1;
        const spec = resolveLanguageSpec(undefined, inferredFilename, rawCode);
        const filename = buildDownloadFilename(inferredFilename, spec, codeCounter);

        segments.push({
          type: 'code',
          language: spec.id,
          displayLanguage: spec.label,
          filename,
          extension: spec.ext,
          code: rawCode,
        });

        i = lastCodeLineIdx + 1;
        continue;
      }
    }

    proseBuffer.push(line);
    i++;
  }

  flushProse();
  return { segments, nextCounter: codeCounter };
}

export function parseMessageSegments(
  content: string,
  options?: { isStreaming?: boolean },
): MessageSegment[] {
  if (!content) return [];

  const normalized = content.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  const rawSegments: Array<
    | { type: 'markdown'; content: string }
    | {
        type: 'fenced';
        lang: string;
        filename?: string;
        code: string;
        isStreamingOpen?: boolean;
      }
  > = [];

  let markdownLines: string[] = [];
  let inFence = false;
  let fenceChar = '`';
  let fenceLen = 3;
  let fenceMeta = '';
  let codeLines: string[] = [];

  const flushMarkdown = () => {
    const text = markdownLines.join('\n').trim();
    if (text) {
      rawSegments.push({ type: 'markdown', content: text });
    }
    markdownLines = [];
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    if (!inFence) {
      const openMatch = line.match(/^[ \t]{0,3}(`{3,}|~{3,})([^\n]*)$/);
      if (openMatch) {
        flushMarkdown();
        inFence = true;
        fenceChar = openMatch[1][0];
        fenceLen = openMatch[1].length;
        fenceMeta = openMatch[2] || '';
        codeLines = [];
        continue;
      }
      markdownLines.push(line);
    } else {
      const closeRegex = new RegExp(`^[ \\t]{0,3}${fenceChar}{${fenceLen},}[ \\t]*$`);
      if (closeRegex.test(line)) {
        const meta = parseFenceMeta(fenceMeta);
        rawSegments.push({
          type: 'fenced',
          lang: meta.lang,
          filename: meta.filename,
          code: codeLines.join('\n').replace(/\s+$/, ''),
        });
        inFence = false;
        fenceMeta = '';
        codeLines = [];
        continue;
      }
      codeLines.push(line);
    }
  }

  if (inFence) {
    const meta = parseFenceMeta(fenceMeta);
    rawSegments.push({
      type: 'fenced',
      lang: meta.lang,
      filename: meta.filename,
      code: codeLines.join('\n').replace(/\s+$/, ''),
      isStreamingOpen: Boolean(options?.isStreaming),
    });
  } else {
    flushMarkdown();
  }

  // Second pass: resolve fenced metadata + split any unfenced programming code blocks
  const finalSegments: MessageSegment[] = [];
  let codeCounter = 0;

  for (let idx = 0; idx < rawSegments.length; idx++) {
    const seg = rawSegments[idx];
    if (seg.type === 'markdown') {
      const { segments: subSegments, nextCounter } = splitUnfencedCodeInMarkdown(
        seg.content,
        codeCounter,
      );
      codeCounter = nextCounter;
      finalSegments.push(...subSegments);
    } else {
      if (!seg.code && !seg.isStreamingOpen) {
        continue;
      }
      codeCounter += 1;
      // Check preceding markdown segment tail for a filename hint
      const prevSeg = finalSegments[finalSegments.length - 1];
      const prevTail =
        prevSeg && prevSeg.type === 'markdown'
          ? prevSeg.content.split('\n').slice(-2).join('\n')
          : '';
      const inferredFilename =
        seg.filename ||
        extractFilenameFromCodeHeader(seg.code) ||
        extractFilenameFromCandidateText(prevTail);

      const spec = resolveLanguageSpec(seg.lang, inferredFilename, seg.code);
      const filename = buildDownloadFilename(inferredFilename, spec, codeCounter);

      finalSegments.push({
        type: 'code',
        language: spec.id,
        displayLanguage: spec.label,
        filename,
        extension: spec.ext,
        code: seg.code,
        isStreamingOpen: seg.isStreamingOpen,
      });
    }
  }

  return finalSegments;
}
