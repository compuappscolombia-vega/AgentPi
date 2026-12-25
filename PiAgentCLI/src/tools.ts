import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import type net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import {
  describeProviderSwitchOptions,
  type AuthenticatedCliSession,
} from './vaultBridge.ts';
import {
  discoverModelsForActiveSession,
  getActiveEndpointDescriptor,
  listAllWebservices,
} from './modelManager.ts';
import type {
  AiProvider,
  ApiConnectorProfile,
  ConnectorProxyMode,
  MemoryCategory,
  WebservicePlatform,
} from './types.ts';

export interface CliToolDefinition {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface CliToolContext {
  cwd: string;
  session: AuthenticatedCliSession;
  proxyUrl: string | null;
  proxyAuthHeader?: string;
  onToolEvent?: (label: string) => void;
}

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'dist-desktop',
  'release',
  '.next',
  '.nuxt',
  '.cache',
  'coverage',
  '__pycache__',
]);

function resolveSafePath(cwd: string, targetPath: string): string {
  const raw = (targetPath || '.').trim();
  return path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(cwd, raw);
}

function isLikelyBinary(buf: Buffer): boolean {
  const len = Math.min(buf.length, 2048);
  for (let i = 0; i < len; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

export function isMediaCreationRequest(userText: string): boolean {
  const text = (userText || '').trim().toLowerCase();
  if (!text) return false;

  const codingIntent =
    /\b(código|codigo|archivo|componente|script|función|funcion|clase|módulo|modulo|api|endpoint|bug|error|tsx|typescript|javascript|python|html|css|react|compila|verifica|edita|refactoriza|programa|app|web|sitio|página|pagina|servidor|server)\b/i.test(
      text,
    );

  const directMediaVerb =
    /\b(crea|crear|genera|generar|dibuja|dibujar|haz|hazme|diseña|diseñar|renderiza|renderizar|produce|producir|create|generate|draw|make|render)\b/i;
  const mediaNoun =
    /\b(una imagen|un imagen|imágenes|imagenes|foto|fotografía|fotografia|ilustración|ilustracion|retrato|sticker|stickers|gif|gifs|animación|animacion|un video|una video|videos|vídeo|vídeos|clip de video|an image|a picture|a photo|a video|an animation)\b/i;

  if (directMediaVerb.test(text) && mediaNoun.test(text)) {
    if (
      codingIntent &&
      /\b(componente|subir|cargar|galería|galeria|viewer|visor|upload|input|html|css|react|archivo|endpoint|ruta|script|sitio|web)\b/i.test(
        text,
      )
    ) {
      return false;
    }
    return true;
  }

  return false;
}

export async function outboundHttpRequest(
  targetUrl: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    proxyUrl?: string | null;
    proxyAuthHeader?: string;
    timeoutMs?: number;
  } = {},
): Promise<{ ok: boolean; status: number; text: string; headers: Record<string, string> }> {
  const timeoutMs = options.timeoutMs ?? 25000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const proxyUrl = options.proxyUrl?.trim();
    if (!proxyUrl) {
      const res = await fetch(targetUrl, {
        method: options.method || 'GET',
        headers: options.headers,
        body: options.body,
        signal: controller.signal,
      });
      const text = await res.text();
      const hdrs: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        hdrs[k.toLowerCase()] = v;
      });
      return { ok: res.ok, status: res.status, text, headers: hdrs };
    }

    const parsedTarget = new URL(targetUrl);
    const parsedProxy = new URL(proxyUrl);
    const proxyPort =
      Number(parsedProxy.port) || (parsedProxy.protocol === 'https:' ? 443 : 80);
    const targetPort =
      Number(parsedTarget.port) || (parsedTarget.protocol === 'https:' ? 443 : 80);

    const incoming: http.IncomingMessage = await (async () => {
      if (parsedTarget.protocol === 'http:') {
        return new Promise<http.IncomingMessage>((resolve, reject) => {
          const client = parsedProxy.protocol === 'https:' ? https : http;
          const req = client.request(
            {
              host: parsedProxy.hostname,
              port: proxyPort,
              method: options.method || 'GET',
              path: targetUrl,
              headers: {
                ...(options.headers || {}),
                ...(options.proxyAuthHeader
                  ? { 'Proxy-Authorization': options.proxyAuthHeader }
                  : {}),
                Host: parsedTarget.host,
              },
            },
            resolve,
          );
          controller.signal.addEventListener(
            'abort',
            () => req.destroy(new Error('Timeout')),
            { once: true },
          );
          req.on('error', reject);
          if (options.body) req.write(options.body);
          req.end();
        });
      }

      const tunnelSocket = await new Promise<net.Socket>((resolve, reject) => {
        const client = parsedProxy.protocol === 'https:' ? https : http;
        const connectReq = client.request({
          host: parsedProxy.hostname,
          port: proxyPort,
          method: 'CONNECT',
          path: `${parsedTarget.hostname}:${targetPort}`,
          headers: {
            Host: `${parsedTarget.hostname}:${targetPort}`,
            ...(options.proxyAuthHeader
              ? { 'Proxy-Authorization': options.proxyAuthHeader }
              : {}),
          },
        });
        controller.signal.addEventListener(
          'abort',
          () => connectReq.destroy(new Error('Timeout')),
          { once: true },
        );
        connectReq.on('connect', (connectRes, socket) => {
          if (connectRes.statusCode !== 200) {
            socket.destroy();
            reject(new Error(`Proxy CONNECT rechazado (${connectRes.statusCode})`));
            return;
          }
          resolve(socket);
        });
        connectReq.on('error', reject);
        connectReq.end();
      });

      return new Promise<http.IncomingMessage>((resolve, reject) => {
        const req = https.request(
          {
            hostname: parsedTarget.hostname,
            port: targetPort,
            path: `${parsedTarget.pathname}${parsedTarget.search}`,
            method: options.method || 'GET',
            headers: {
              ...(options.headers || {}),
              Host: parsedTarget.host,
            },
            createConnection: () =>
              tls.connect({
                socket: tunnelSocket,
                servername: parsedTarget.hostname,
              }),
          },
          resolve,
        );
        controller.signal.addEventListener(
          'abort',
          () => req.destroy(new Error('Timeout')),
          { once: true },
        );
        req.on('error', (err) => {
          tunnelSocket.destroy();
          reject(err);
        });
        if (options.body) req.write(options.body);
        req.end();
      });
    })();

    const chunks: Buffer[] = [];
    for await (const chunk of incoming) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const text = Buffer.concat(chunks).toString('utf8');
    const status = incoming.statusCode || 500;
    const hdrs: Record<string, string> = {};
    for (const [k, v] of Object.entries(incoming.headers)) {
      if (typeof v === 'string') hdrs[k.toLowerCase()] = v;
      else if (Array.isArray(v)) hdrs[k.toLowerCase()] = v.join(', ');
    }
    return {
      ok: status >= 200 && status < 300,
      status,
      text,
      headers: hdrs,
    };
  } finally {
    clearTimeout(timer);
  }
}

export const CLI_TOOL_DEFINITIONS: CliToolDefinition[] = [
  {
    name: 'read_file',
    description:
      'Lee el contenido de un archivo de texto con números de línea. Úsalo antes de editar archivos existentes.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Ruta relativa o absoluta del archivo.' },
        start_line: { type: 'integer', description: 'Línea inicial (1-indexada, opcional).' },
        end_line: { type: 'integer', description: 'Línea final (1-indexada, opcional).' },
      },
      required: ['path'],
    },
  },
  {
    name: 'write_file',
    description:
      'Crea un archivo nuevo o sobrescribe un archivo completo (crea carpetas padre automáticamente).',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Ruta del archivo a crear o sobrescribir.' },
        content: { type: 'string', description: 'Contenido completo del archivo.' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'edit_file',
    description:
      'Edita quirúrgicamente un archivo reemplazando un bloque exacto de texto por otro nuevo.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Ruta del archivo a editar.' },
        old_text: { type: 'string', description: 'Texto exacto actual (con indentación exacta).' },
        new_text: { type: 'string', description: 'Nuevo texto de reemplazo.' },
        replace_all: {
          type: 'boolean',
          description: 'Si es true, reemplaza todas las ocurrencias exactas.',
        },
      },
      required: ['path', 'old_text', 'new_text'],
    },
  },
  {
    name: 'delete_file',
    description: 'Elimina un archivo del proyecto.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Ruta del archivo a eliminar.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'list_dir',
    description: 'Lista archivos y subcarpetas de un directorio.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Ruta del directorio (por defecto ".").' },
      },
    },
  },
  {
    name: 'find_files',
    description:
      'Busca archivos en el proyecto por nombre o fragmento de ruta (ignora node_modules, .git, dist).',
    parameters: {
      type: 'object',
      properties: {
        pattern: {
          type: 'string',
          description: 'Subcadena o patrón simple (ej. ".ts", "package.json", "auth").',
        },
        dir: { type: 'string', description: 'Directorio base (opcional, por defecto ".").' },
      },
      required: ['pattern'],
    },
  },
  {
    name: 'search_text',
    description:
      'Busca texto o expresiones regulares dentro de los archivos del proyecto con archivo y número de línea.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Texto o regex a buscar.' },
        dir: { type: 'string', description: 'Directorio base (opcional).' },
        regex: { type: 'boolean', description: 'Interpretar query como expresión regular.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'run_command',
    description:
      'Ejecuta comandos de terminal (compilar, crear sitios web/apps, pruebas, linters, git, scripts, instalar paquetes, automatizaciones).',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Comando completo de shell a ejecutar.' },
        cwd: { type: 'string', description: 'Directorio de trabajo (opcional).' },
        timeout_ms: { type: 'integer', description: 'Timeout en milisegundos (máx 120000).' },
      },
      required: ['command'],
    },
  },
  {
    name: 'web_search',
    description: 'Busca información actualizada o documentación en la web.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Consulta de búsqueda.' },
      },
      required: ['query'],
    },
  },
  {
    name: 'web_fetch',
    description: 'Descarga y extrae el texto legible de una URL HTTP/HTTPS.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'URL completa (http:// o https://).' },
      },
      required: ['url'],
    },
  },
  {
    name: 'save_memory',
    description:
      'Guarda un aprendizaje, preferencia o dato importante en la memoria a largo plazo de PiAgent.',
    parameters: {
      type: 'object',
      properties: {
        content: { type: 'string', description: 'Dato conciso a recordar.' },
        category: {
          type: 'string',
          description: 'preferencias | conocimiento | proyectos | adaptacion | tecnico',
        },
      },
      required: ['content'],
    },
  },
  {
    name: 'list_roles',
    description: 'Lista todos los roles especialistas disponibles en la cuenta del usuario.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'switch_role',
    description: 'Cambia el rol especialista activo de PiAgent según la petición del usuario.',
    parameters: {
      type: 'object',
      properties: {
        role_name_or_id: {
          type: 'string',
          description: 'Nombre o ID del rol deseado (ej. Arquitecto de Software, universal).',
        },
      },
      required: ['role_name_or_id'],
    },
  },
  {
    name: 'list_vault_connectors',
    description:
      'Lista qué credenciales (enmascaradas) y proveedores están configurados en la bóveda del sistema.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'switch_provider',
    description:
      'Cambia y guarda el proveedor o webservice activo (gemini, oneai, webservice, ollama) y opcionalmente su modelo.',
    parameters: {
      type: 'object',
      properties: {
        provider: {
          type: 'string',
          description: 'gemini | oneai | webservice | ollama',
        },
        connector_name_or_platform: {
          type: 'string',
          description: 'Opcional: nombre o ID de conector guardado o plataforma (openai-compat, anthropic, lmstudio, openwebui, custom-rest).',
        },
        model: {
          type: 'string',
          description: 'Opcional: ID del modelo a activar.',
        },
      },
      required: ['provider'],
    },
  },
  {
    name: 'list_available_models',
    description:
      'Consulta en vivo los modelos disponibles en el endpoint/proveedor activo (o caché si está offline).',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'switch_model',
    description:
      'Cambia y guarda el modelo activo en el proveedor o webservice actual.',
    parameters: {
      type: 'object',
      properties: {
        model: {
          type: 'string',
          description: 'ID exacto del modelo a utilizar.',
        },
      },
      required: ['model'],
    },
  },
  {
    name: 'add_webservice',
    description:
      'Registra y opcionalmente activa un nuevo webservice/conector de IA en workspace.json.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Nombre visible del conector.' },
        platform: {
          type: 'string',
          description: 'openai-compat | anthropic | oneai | lmstudio | openwebui | custom-rest',
        },
        base_url: { type: 'string', description: 'URL base HTTP/HTTPS del endpoint.' },
        model: { type: 'string', description: 'ID del modelo inicial.' },
        secret_env_var: {
          type: 'string',
          description: 'Variable de bóveda (ej. OPENAI_API_KEY, GROQ_API_KEY o NONE).',
        },
        custom_path: { type: 'string', description: 'Ruta personalizada opcional.' },
        proxy_mode: { type: 'string', description: 'inherit | direct | custom' },
        proxy_url: { type: 'string', description: 'URL de proxy si proxy_mode=custom.' },
        activate: { type: 'boolean', description: 'Si es true, lo activa de inmediato (por defecto true).' },
      },
      required: ['name', 'platform', 'base_url', 'model'],
    },
  },
  {
    name: 'update_webservice',
    description: 'Actualiza un webservice personalizado guardado por ID o nombre.',
    parameters: {
      type: 'object',
      properties: {
        id_or_name: { type: 'string', description: 'ID o nombre del webservice guardado.' },
        name: { type: 'string' },
        base_url: { type: 'string' },
        model: { type: 'string' },
        secret_env_var: { type: 'string' },
        custom_path: { type: 'string' },
        proxy_mode: { type: 'string' },
        proxy_url: { type: 'string' },
      },
      required: ['id_or_name'],
    },
  },
  {
    name: 'delete_webservice',
    description: 'Elimina un webservice personalizado guardado por ID o nombre.',
    parameters: {
      type: 'object',
      properties: {
        id_or_name: { type: 'string', description: 'ID o nombre del webservice a eliminar.' },
      },
      required: ['id_or_name'],
    },
  },
  {
    name: 'save_vault_secret',
    description: 'Guarda o actualiza una API key cifrada en secrets.vault.enc.',
    parameters: {
      type: 'object',
      properties: {
        env_name: { type: 'string', description: 'Nombre de variable en mayúsculas (ej. OPENAI_API_KEY).' },
        value: { type: 'string', description: 'Valor secreto a cifrar y guardar.' },
      },
      required: ['env_name', 'value'],
    },
  },
  {
    name: 'configure_proxy',
    description: 'Activa, desactiva o actualiza la configuración global de proxy de red.',
    parameters: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean', description: 'true para activar, false para desactivar.' },
        proxy_url: { type: 'string', description: 'URL HTTP/HTTPS del proxy.' },
      },
      required: ['enabled'],
    },
  },
];

function walkFiles(rootDir: string, maxFiles = 2500): string[] {
  const results: string[] = [];
  const stack = [rootDir];

  while (stack.length > 0 && results.length < maxFiles) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const ent of entries) {
      if (results.length >= maxFiles) break;
      if (IGNORED_DIRS.has(ent.name)) continue;
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
      } else if (ent.isFile()) {
        results.push(full);
      }
    }
  }
  return results;
}

export async function executeCliTool(
  name: string,
  args: Record<string, unknown>,
  ctx: CliToolContext,
): Promise<Record<string, unknown>> {
  const notify = (label: string) => {
    ctx.onToolEvent?.(label);
  };

  try {
    switch (name) {
      case 'read_file': {
        const target = resolveSafePath(ctx.cwd, String(args.path || ''));
        notify(`Leyendo ${path.relative(ctx.cwd, target) || target}`);
        if (!fs.existsSync(target)) {
          return { ok: false, error: `No existe el archivo: ${target}` };
        }
        const stat = fs.statSync(target);
        if (!stat.isFile()) {
          return { ok: false, error: `La ruta no es un archivo: ${target}` };
        }
        if (stat.size > 4 * 1024 * 1024) {
          return { ok: false, error: `Archivo demasiado grande (${stat.size} bytes).` };
        }
        const buf = fs.readFileSync(target);
        if (isLikelyBinary(buf)) {
          return {
            ok: false,
            error: `Archivo binario (${stat.size} bytes). No es texto legible.`,
          };
        }
        const lines = buf.toString('utf8').split(/\r?\n/);
        const start = Math.max(1, Number(args.start_line) || 1);
        const end = Math.min(lines.length, Number(args.end_line) || start + 399);
        const slice = lines.slice(start - 1, end);
        const numbered = slice.map((line, i) => `${start + i}: ${line}`).join('\n');
        return {
          ok: true,
          path: target,
          totalLines: lines.length,
          showingLines: `${start}-${Math.min(end, lines.length)}`,
          content: numbered.slice(0, 48000),
          truncated: end < lines.length || numbered.length > 48000,
        };
      }

      case 'write_file': {
        const target = resolveSafePath(ctx.cwd, String(args.path || ''));
        const content = String(args.content ?? '');
        const existed = fs.existsSync(target);
        notify(`${existed ? 'Escribiendo' : 'Creando'} ${path.relative(ctx.cwd, target) || target}`);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, content, 'utf8');
        const lineCount = content.split(/\r?\n/).length;
        return {
          ok: true,
          path: target,
          action: existed ? 'updated' : 'created',
          lines: lineCount,
          bytes: Buffer.byteLength(content, 'utf8'),
        };
      }

      case 'edit_file': {
        const target = resolveSafePath(ctx.cwd, String(args.path || ''));
        const oldText = String(args.old_text ?? '');
        const newText = String(args.new_text ?? '');
        const replaceAll = Boolean(args.replace_all);
        notify(`Editando ${path.relative(ctx.cwd, target) || target}`);
        if (!fs.existsSync(target)) {
          return { ok: false, error: `No existe el archivo: ${target}` };
        }
        if (!oldText) {
          return { ok: false, error: 'old_text no puede estar vacío.' };
        }
        const original = fs.readFileSync(target, 'utf8');
        const occurrences = original.split(oldText).length - 1;
        if (occurrences === 0) {
          return {
            ok: false,
            error:
              'No se encontró el bloque exacto old_text en el archivo. Léelo primero con read_file para verificar la indentación.',
          };
        }
        if (occurrences > 1 && !replaceAll) {
          return {
            ok: false,
            error: `Se encontraron ${occurrences} coincidencias para old_text. Incluye más contexto o pasa replace_all=true.`,
          };
        }
        const updated = replaceAll
          ? original.split(oldText).join(newText)
          : original.replace(oldText, newText);
        fs.writeFileSync(target, updated, 'utf8');
        return {
          ok: true,
          path: target,
          replacements: replaceAll ? occurrences : 1,
          removedLines: oldText.split(/\r?\n/).length,
          addedLines: newText.split(/\r?\n/).length,
        };
      }

      case 'delete_file': {
        const target = resolveSafePath(ctx.cwd, String(args.path || ''));
        notify(`Eliminando ${path.relative(ctx.cwd, target) || target}`);
        if (!fs.existsSync(target)) {
          return { ok: false, error: `No existe: ${target}` };
        }
        const stat = fs.statSync(target);
        if (!stat.isFile()) {
          return { ok: false, error: 'Solo se permite eliminar archivos individuales.' };
        }
        fs.unlinkSync(target);
        return { ok: true, deleted: target };
      }

      case 'list_dir': {
        const target = resolveSafePath(ctx.cwd, String(args.path || '.'));
        notify(`Listando ${path.relative(ctx.cwd, target) || '.'}`);
        if (!fs.existsSync(target)) {
          return { ok: false, error: `No existe el directorio: ${target}` };
        }
        const entries = fs.readdirSync(target, { withFileTypes: true });
        const items = entries
          .filter((e) => e.name !== 'node_modules' && e.name !== '.git')
          .slice(0, 200)
          .map((e) => {
            const full = path.join(target, e.name);
            let size = 0;
            try {
              if (e.isFile()) size = fs.statSync(full).size;
            } catch {
              // ignore
            }
            return {
              name: e.name,
              type: e.isDirectory() ? 'dir' : 'file',
              ...(e.isFile() ? { sizeBytes: size } : {}),
            };
          });
        return { ok: true, path: target, count: items.length, items };
      }

      case 'find_files': {
        const base = resolveSafePath(ctx.cwd, String(args.dir || '.'));
        const pattern = String(args.pattern || '').trim().toLowerCase();
        notify(`Buscando archivos "${pattern}"`);
        const all = walkFiles(base);
        const matches = all
          .map((full) => path.relative(ctx.cwd, full))
          .filter((rel) => !pattern || rel.toLowerCase().includes(pattern))
          .slice(0, 120);
        return { ok: true, count: matches.length, files: matches };
      }

      case 'search_text': {
        const base = resolveSafePath(ctx.cwd, String(args.dir || '.'));
        const query = String(args.query || '');
        const isRegex = Boolean(args.regex);
        notify(`Buscando "${query.slice(0, 40)}"`);
        if (!query) return { ok: false, error: 'query vacía.' };

        let matcher: RegExp;
        try {
          matcher = isRegex
            ? new RegExp(query, 'i')
            : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        } catch (err) {
          return {
            ok: false,
            error: `Regex inválida: ${err instanceof Error ? err.message : String(err)}`,
          };
        }

        const files = walkFiles(base, 1500);
        const hits: Array<{ file: string; line: number; text: string }> = [];
        for (const full of files) {
          if (hits.length >= 80) break;
          try {
            const stat = fs.statSync(full);
            if (stat.size > 512 * 1024) continue;
            const buf = fs.readFileSync(full);
            if (isLikelyBinary(buf)) continue;
            const lines = buf.toString('utf8').split(/\r?\n/);
            for (let i = 0; i < lines.length; i++) {
              if (matcher.test(lines[i])) {
                hits.push({
                  file: path.relative(ctx.cwd, full),
                  line: i + 1,
                  text: lines[i].trim().slice(0, 220),
                });
                if (hits.length >= 80) break;
              }
            }
          } catch {
            // ignore unreadable file
          }
        }
        return { ok: true, count: hits.length, matches: hits };
      }

      case 'run_command': {
        const cmd = String(args.command || '').trim();
        const runCwd = resolveSafePath(ctx.cwd, String(args.cwd || '.'));
        const timeoutMs = Math.min(120000, Math.max(2000, Number(args.timeout_ms) || 45000));
        if (!cmd) return { ok: false, error: 'Comando vacío.' };

        notify(`Ejecutando: ${cmd.slice(0, 72)}`);

        return await new Promise<Record<string, unknown>>((resolve) => {
          const MAX_BUFFER_BYTES = 24 * 1024;
          const EXIT_DRAIN_MS = 200;
          const KILL_GRACE_MS = 400;

          const createRollingByteBuffer = (maxBytes: number) => {
            const chunks: Buffer[] = [];
            let retainedBytes = 0;
            let truncated = false;
            return {
              push(raw: Buffer | string) {
                const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'utf8');
                if (buf.byteLength === 0) return;
                if (buf.byteLength >= maxBytes) {
                  chunks.length = 0;
                  chunks.push(buf.subarray(buf.byteLength - maxBytes));
                  retainedBytes = maxBytes;
                  truncated = true;
                  return;
                }
                chunks.push(buf);
                retainedBytes += buf.byteLength;
                while (retainedBytes > maxBytes && chunks.length > 0) {
                  const overflow = retainedBytes - maxBytes;
                  const head = chunks[0];
                  if (head.byteLength <= overflow) {
                    chunks.shift();
                    retainedBytes -= head.byteLength;
                  } else {
                    chunks[0] = head.subarray(overflow);
                    retainedBytes -= overflow;
                  }
                  truncated = true;
                }
              },
              toText() {
                if (chunks.length === 0) return '';
                const text = Buffer.concat(chunks, retainedBytes).toString('utf8').trim();
                return truncated ? `...[salida previa truncada]\n${text}` : text;
              },
            };
          };

          const terminateChild = (proc: ReturnType<typeof spawn>, force: boolean) => {
            const pid = proc.pid;
            try {
              if (!proc.killed) {
                proc.kill(force ? 'SIGKILL' : 'SIGTERM');
              }
            } catch {
              // ignore already exited child
            }
            if (force && process.platform === 'win32' && typeof pid === 'number' && pid > 0) {
              try {
                execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {});
              } catch {
                // ignore missing taskkill
              }
            }
          };

          let child: ReturnType<typeof spawn>;
          try {
            child = spawn(cmd, {
              cwd: runCwd,
              shell: true,
              env: process.env,
              stdio: ['ignore', 'pipe', 'pipe'],
              windowsHide: true,
            });
          } catch (err) {
            resolve({
              ok: false,
              exitCode: -1,
              error: err instanceof Error ? err.message : String(err),
              stdout: '',
              stderr: '',
            });
            return;
          }

          const stdoutBuf = createRollingByteBuffer(MAX_BUFFER_BYTES);
          const stderrBuf = createRollingByteBuffer(MAX_BUFFER_BYTES);
          let finished = false;
          let childExited = false;
          let drainTimer: ReturnType<typeof setTimeout> | null = null;
          let killTimer: ReturnType<typeof setTimeout> | null = null;

          const clearTimers = () => {
            clearTimeout(timer);
            if (drainTimer) {
              clearTimeout(drainTimer);
              drainTimer = null;
            }
          };

          const clearKillTimer = () => {
            if (killTimer) {
              clearTimeout(killTimer);
              killTimer = null;
            }
          };

          const finish = (payload: Record<string, unknown>) => {
            if (finished) return;
            finished = true;
            clearTimers();
            child.stdout?.removeAllListeners('data');
            child.stderr?.removeAllListeners('data');
            try {
              child.stdout?.destroy();
            } catch {
              // ignore
            }
            try {
              child.stderr?.destroy();
            } catch {
              // ignore
            }
            resolve(payload);
          };

          // Always drain both streams via events and swallow pipe errors to prevent deadlocks/crashes.
          child.stdout?.on('error', () => {});
          child.stderr?.on('error', () => {});
          child.stdout?.on('data', (d: Buffer) => {
            stdoutBuf.push(d);
          });
          child.stderr?.on('data', (d: Buffer) => {
            stderrBuf.push(d);
          });

          const timer = setTimeout(() => {
            if (finished) return;
            terminateChild(child, false);
            if (!childExited) {
              killTimer = setTimeout(() => {
                killTimer = null;
                if (!childExited) {
                  terminateChild(child, true);
                }
              }, KILL_GRACE_MS);
              killTimer.unref?.();
            }
            finish({
              ok: false,
              timedOut: true,
              exitCode: -1,
              stdout: stdoutBuf.toText(),
              stderr: `${stderrBuf.toText()}\n[Tiempo límite excedido (${timeoutMs} ms)]`.trim(),
            });
          }, timeoutMs);

          child.on('error', (err) => {
            childExited = true;
            clearKillTimer();
            finish({
              ok: false,
              exitCode: -1,
              error: err.message,
              stdout: stdoutBuf.toText(),
              stderr: stderrBuf.toText(),
            });
          });

          child.on('exit', (code, signal) => {
            childExited = true;
            clearKillTimer();
            if (finished) return;
            // Do not hang forever if a detached grandchild inherits stdout/stderr descriptors.
            drainTimer = setTimeout(() => {
              finish({
                ok: code === 0 && !signal,
                exitCode: code ?? -1,
                stdout: stdoutBuf.toText(),
                stderr: stderrBuf.toText(),
              });
            }, EXIT_DRAIN_MS);
          });

          child.on('close', (code, signal) => {
            childExited = true;
            clearKillTimer();
            finish({
              ok: code === 0 && !signal,
              exitCode: code ?? -1,
              stdout: stdoutBuf.toText(),
              stderr: stderrBuf.toText(),
            });
          });
        });
      }

      case 'web_search': {
        const query = String(args.query || '').trim();
        if (!query) return { ok: false, error: 'Consulta vacía.' };
        notify(`Buscando en web: ${query.slice(0, 50)}`);
        const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
        const res = await outboundHttpRequest(url, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36',
          },
          proxyUrl: ctx.proxyUrl,
          proxyAuthHeader: ctx.proxyAuthHeader,
        });
        if (!res.ok) {
          return { ok: false, error: `Búsqueda web respondió HTTP ${res.status}` };
        }
        const results: Array<{ title: string; url: string; snippet: string }> = [];
        const linkRe =
          /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
        const snipRe =
          /<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
        const decodeHtmlEntities = (s: string): string =>
          s
            .replace(/&amp;/g, '&')
            .replace(/&quot;/g, '"')
            .replace(/&#x27;|&#39;|&apos;/g, "'")
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&nbsp;/g, ' ');
        const links: Array<{ url: string; title: string }> = [];
        let m: RegExpExecArray | null;
        while ((m = linkRe.exec(res.text)) !== null && links.length < 8) {
          let href = decodeHtmlEntities(m[1]);
          const uddg = href.match(/[?&]uddg=([^&]+)/);
          if (uddg?.[1]) href = decodeURIComponent(uddg[1]);
          const title = decodeHtmlEntities(
            m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
          );
          links.push({ url: href, title });
        }
        const snippets: string[] = [];
        while ((m = snipRe.exec(res.text)) !== null && snippets.length < 8) {
          snippets.push(
            decodeHtmlEntities(
              m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
            ),
          );
        }
        for (let i = 0; i < links.length; i++) {
          results.push({
            title: links[i].title,
            url: links[i].url,
            snippet: snippets[i] || '',
          });
        }
        return { ok: true, count: results.length, results };
      }

      case 'web_fetch': {
        const rawUrl = String(args.url || '').trim();
        let parsed: URL;
        try {
          parsed = new URL(rawUrl);
        } catch {
          return { ok: false, error: 'URL inválida.' };
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return { ok: false, error: 'Solo se admiten URLs http:// o https://.' };
        }
        notify(`Consultando ${parsed.hostname}`);
        const res = await outboundHttpRequest(parsed.toString(), {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0.0.0 Safari/537.36',
          },
          proxyUrl: ctx.proxyUrl,
          proxyAuthHeader: ctx.proxyAuthHeader,
        });
        const cleanText = res.text
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 18000);
        return {
          ok: res.ok,
          status: res.status,
          url: parsed.toString(),
          text: cleanText,
        };
      }

      case 'save_memory': {
        const content = String(args.content || '').trim();
        const rawCat = String(args.category || 'conocimiento').trim();
        const validCats = new Set([
          'preferencias',
          'conocimiento',
          'proyectos',
          'adaptacion',
          'tecnico',
        ]);
        const cat = (
          validCats.has(rawCat) ? rawCat : 'conocimiento'
        ) as MemoryCategory;
        notify('Guardando memoria en bóveda');
        const saved = ctx.session.saveMemoryToVault(content, cat);
        return { ok: saved, saved, category: cat, content };
      }

      case 'list_roles': {
        return {
          ok: true,
          activeRoleId: ctx.session.activeRole.id,
          roles: ctx.session.roles.map((r) => ({
            id: r.id,
            title: r.title,
            domain: r.domain,
          })),
        };
      }

      case 'switch_role': {
        const q = String(args.role_name_or_id || '').trim().toLowerCase();
        const found = ctx.session.roles.find(
          (r) =>
            r.id.toLowerCase() === q ||
            r.title.toLowerCase().includes(q) ||
            r.domain.toLowerCase().includes(q),
        );
        if (!found) {
          return {
            ok: false,
            availableRoles: ctx.session.roles.map((r) => `${r.title} (${r.id})`),
          };
        }
        ctx.session.updateActiveRoleInSession(found);
        notify(`Rol cambiado a ${found.title}`);
        return { ok: true, activeRole: found.title, domain: found.domain };
      }

      case 'list_vault_connectors': {
        const activeDesc = getActiveEndpointDescriptor(ctx.session);
        return {
          ok: true,
          activeProvider: ctx.session.config.aiProvider || 'gemini',
          activeModel: activeDesc.model,
          activeBaseUrl: activeDesc.baseUrl,
          activeSavedConnectorId: ctx.session.config.activeSavedConnectorId || '',
          proxyEnabled: Boolean(ctx.session.config.proxyEnabled),
          corporateProxyUrl: ctx.session.config.corporateProxyUrl || '',
          providers: describeProviderSwitchOptions(ctx.session),
          webservices: listAllWebservices(ctx.session).map((w) => ({
            id: w.id,
            label: w.label,
            provider: w.provider,
            platform: w.platform,
            baseUrl: w.baseUrl,
            model: w.model,
            secretEnvVar: w.secretEnvVar,
            hasKey: w.hasKey,
            active: w.active,
            proxyMode: w.proxyMode,
          })),
          configuredSecrets: ctx.session.secretsStatus
            .filter((s) => s.configured)
            .map((s) => ({ name: s.name, preview: s.maskedPreview })),
        };
      }

      case 'switch_provider': {
        const rawProv = String(args.provider || '').trim().toLowerCase();
        const valid = new Set(['gemini', 'oneai', 'webservice', 'ollama']);
        if (!valid.has(rawProv)) {
          return { ok: false, error: 'Proveedor inválido. Usa gemini, oneai, webservice u ollama.' };
        }
        const patch: {
          aiProvider: AiProvider;
          activeSavedConnectorId?: string;
          webservicePlatform?: WebservicePlatform;
          webserviceUrl?: string;
          webserviceModel?: string;
          webserviceSecretEnvVar?: string;
          webserviceCustomPath?: string;
        } = {
          aiProvider: rawProv as AiProvider,
        };
        const sub = String(args.connector_name_or_platform || '').trim().toLowerCase();
        if (sub && rawProv === 'webservice') {
          const saved = (ctx.session.config.savedConnectors || []).find(
            (c) =>
              c.id.toLowerCase() === sub ||
              c.name.toLowerCase().includes(sub) ||
              c.platform.toLowerCase() === sub,
          );
          if (saved) {
            patch.activeSavedConnectorId = saved.id;
            patch.webservicePlatform = saved.platform;
            patch.webserviceUrl = saved.baseUrl;
            patch.webserviceModel = saved.model;
            patch.webserviceSecretEnvVar = saved.secretEnvVar;
            patch.webserviceCustomPath = saved.customPath || '';
          } else if (
            sub === 'anthropic' ||
            sub === 'openai-compat' ||
            sub === 'lmstudio' ||
            sub === 'openwebui' ||
            sub === 'custom-rest'
          ) {
            patch.activeSavedConnectorId = '';
            patch.webservicePlatform = sub;
          }
        } else if (rawProv !== 'webservice') {
          patch.activeSavedConnectorId = '';
        }
        ctx.session.updateActiveProviderInSession(patch);
        const requestedModel = String(args.model || '').trim();
        if (requestedModel) {
          ctx.session.setActiveModelInSession(requestedModel);
        }
        const after = getActiveEndpointDescriptor(ctx.session);
        notify(`Proveedor cambiado a ${after.label} (${after.model})`);
        return {
          ok: true,
          activeProvider: rawProv,
          label: after.label,
          activeModel: after.model,
          baseUrl: after.baseUrl,
        };
      }

      case 'list_available_models': {
        notify('Consultando modelos disponibles en el endpoint');
        const res = await discoverModelsForActiveSession(ctx.session);
        return {
          ok: res.ok,
          source: res.source,
          endpoint: res.endpoint,
          count: res.models.length,
          models: res.models,
          ...(res.error ? { error: res.error } : {}),
        };
      }

      case 'switch_model': {
        const model = String(args.model || '').trim();
        if (!model) return { ok: false, error: 'Debes indicar el ID del modelo.' };
        const saved = ctx.session.setActiveModelInSession(model);
        notify(`Modelo cambiado a ${model}`);
        return { ok: saved, activeModel: model };
      }

      case 'add_webservice': {
        const name = String(args.name || '').trim();
        const rawPlat = String(args.platform || '').trim().toLowerCase();
        const validPlats = new Set<WebservicePlatform>([
          'openai-compat',
          'anthropic',
          'oneai',
          'lmstudio',
          'openwebui',
          'custom-rest',
        ]);
        if (!name) return { ok: false, error: 'name es obligatorio.' };
        if (!validPlats.has(rawPlat as WebservicePlatform)) {
          return { ok: false, error: 'platform inválida.' };
        }
        const baseUrl = String(args.base_url || '').trim().replace(/\/+$/, '');
        if (!/^https?:\/\//i.test(baseUrl)) {
          return { ok: false, error: 'base_url debe comenzar con http:// o https://.' };
        }
        const model = String(args.model || '').trim();
        if (!model) return { ok: false, error: 'model es obligatorio.' };
        const proxyModeRaw = String(args.proxy_mode || 'inherit').trim().toLowerCase();
        const proxyMode: ConnectorProxyMode =
          proxyModeRaw === 'direct' || proxyModeRaw === 'custom' ? proxyModeRaw : 'inherit';
        const activate = args.activate !== false;
        const connector: ApiConnectorProfile = {
          id: `conn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name,
          platform: rawPlat as WebservicePlatform,
          baseUrl,
          model,
          secretEnvVar: String(args.secret_env_var || 'WEBSERVICE_API_KEY').trim().toUpperCase(),
          customPath: String(args.custom_path || '').trim(),
          proxyMode,
          proxyUrl: String(args.proxy_url || '').trim(),
          headers: [],
          createdAt: Date.now(),
        };
        const saved = ctx.session.upsertSavedConnector(connector, activate);
        notify(`Webservice "${name}" guardado${activate ? ' y activado' : ''}`);
        return { ok: saved, connector: { id: connector.id, name, platform: rawPlat, baseUrl, model, activated: activate } };
      }

      case 'update_webservice': {
        const q = String(args.id_or_name || '').trim().toLowerCase();
        const existing = (ctx.session.config.savedConnectors || []).find(
          (c) => c.id.toLowerCase() === q || c.name.toLowerCase() === q,
        );
        if (!existing) {
          return { ok: false, error: 'No se encontró el webservice guardado.' };
        }
        const updated: ApiConnectorProfile = {
          ...existing,
          ...(args.name ? { name: String(args.name).trim() } : {}),
          ...(args.base_url ? { baseUrl: String(args.base_url).trim().replace(/\/+$/, '') } : {}),
          ...(args.model ? { model: String(args.model).trim() } : {}),
          ...(args.secret_env_var
            ? { secretEnvVar: String(args.secret_env_var).trim().toUpperCase() }
            : {}),
          ...(args.custom_path !== undefined ? { customPath: String(args.custom_path).trim() } : {}),
          ...(args.proxy_mode === 'direct' || args.proxy_mode === 'custom' || args.proxy_mode === 'inherit'
            ? { proxyMode: args.proxy_mode }
            : {}),
          ...(args.proxy_url !== undefined ? { proxyUrl: String(args.proxy_url).trim() } : {}),
        };
        const activate = ctx.session.config.activeSavedConnectorId === existing.id;
        ctx.session.upsertSavedConnector(updated, activate);
        notify(`Webservice "${updated.name}" actualizado`);
        return { ok: true, connector: updated };
      }

      case 'delete_webservice': {
        const res = ctx.session.deleteSavedConnector(String(args.id_or_name || ''));
        if (res.ok) notify(`Webservice "${res.removedName}" eliminado`);
        return res;
      }

      case 'save_vault_secret': {
        const res = ctx.session.saveSecretToVault(
          String(args.env_name || ''),
          String(args.value || ''),
        );
        if (res.ok) notify(`Credencial ${res.name} guardada cifrada`);
        return res;
      }

      case 'configure_proxy': {
        const enabled = Boolean(args.enabled);
        const proxyUrl = String(args.proxy_url || '').trim();
        if (enabled && proxyUrl && !/^https?:\/\//i.test(proxyUrl)) {
          return { ok: false, error: 'proxy_url debe iniciar con http:// o https://.' };
        }
        ctx.session.updateActiveProviderInSession({
          proxyEnabled: enabled,
          ...(proxyUrl ? { corporateProxyUrl: proxyUrl } : {}),
        });
        notify(enabled ? `Proxy global activado (${proxyUrl || 'actual'})` : 'Proxy global desactivado');
        return {
          ok: true,
          proxyEnabled: enabled,
          corporateProxyUrl: ctx.session.config.corporateProxyUrl || '',
        };
      }

      default:
        return { ok: false, error: `Herramienta desconocida: ${name}` };
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
