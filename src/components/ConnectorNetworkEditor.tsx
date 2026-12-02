import { useMemo } from 'react';
import { KeyRound, Plus, Shield, X } from 'lucide-react';
import {
  createProxyAuthHeader,
  isSensitiveHeaderName,
  validateCorporateProxyUrlClient,
  validateHeaderNameClient,
} from '../lib/proxyValidation';
import type { ConnectorProxyMode, ProxyAuthHeader } from '../types/pi';

interface ConnectorNetworkEditorProps {
  title?: string;
  proxyMode: ConnectorProxyMode;
  proxyUrl: string;
  headers: ProxyAuthHeader[];
  globalProxyEnabled?: boolean;
  globalProxyUrl?: string;
  secretEnvSuggestions?: readonly string[];
  defaultSecretEnv?: string;
  onChange: (patch: {
    proxyMode?: ConnectorProxyMode;
    proxyUrl?: string;
    headers?: ProxyAuthHeader[];
  }) => void;
}

const DEFAULT_SECRET_ENVS = [
  'ONEAI_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'GEMINI_API_KEY',
  'WEBSERVICE_API_KEY',
  'OLLAMA_API_KEY',
  'PROXY_AUTH_TOKEN',
  'API_KEY',
] as const;

export function ConnectorNetworkEditor({
  title = 'Red y cabeceras aisladas (solo esta conexión)',
  proxyMode,
  proxyUrl,
  headers,
  globalProxyEnabled = false,
  globalProxyUrl = '',
  secretEnvSuggestions = DEFAULT_SECRET_ENVS,
  defaultSecretEnv = 'WEBSERVICE_API_KEY',
  onChange,
}: ConnectorNetworkEditorProps) {
  const customProxyValidation = useMemo(
    () =>
      validateCorporateProxyUrlClient(proxyUrl, proxyMode === 'custom'),
    [proxyMode, proxyUrl],
  );

  const handleAddHeader = (
    name: string,
    isSecretRef: boolean,
    secretEnvVar = '',
    secretPrefix = 'Bearer ',
  ) => {
    const item = createProxyAuthHeader({
      name,
      isSecretRef,
      secretEnvVar,
      secretPrefix,
      value: '',
      enabled: true,
    });
    onChange({ headers: [...headers, item] });
  };

  const handleUpdateHeader = (id: string, patch: Partial<ProxyAuthHeader>) => {
    onChange({
      headers: headers.map((h) => (h.id === id ? { ...h, ...patch } : h)),
    });
  };

  const handleRemoveHeader = (id: string) => {
    onChange({ headers: headers.filter((h) => h.id !== id) });
  };

  const datalistId = `conn-sec-env-${defaultSecretEnv.toLowerCase()}`;

  return (
    <div className="rounded-lg border border-slate-200/80 bg-slate-50/70 p-2.5 space-y-2 dark:border-slate-800 dark:bg-slate-950/60">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 truncate">
          <Shield className="h-3 w-3 text-blue-600 dark:text-cyan-400 shrink-0" />
          <span className="truncate">{title}</span>
        </span>
        <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
          {headers.filter((h) => h.enabled !== false).length} cab.
        </span>
      </div>

      {/* Per-connector proxy routing mode */}
      <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 p-0.5 dark:bg-slate-900">
        {(
          [
            { id: 'inherit', label: 'Heredar global' },
            { id: 'direct', label: 'Directo' },
            { id: 'custom', label: 'Proxy propio' },
          ] as Array<{ id: ConnectorProxyMode; label: string }>
        ).map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange({ proxyMode: opt.id })}
            className={`rounded px-1.5 py-1 text-[10px] font-medium transition-colors whitespace-nowrap ${
              proxyMode === opt.id
                ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {proxyMode === 'inherit' && (
        <p className="text-[10px] text-slate-500 dark:text-slate-400">
          {globalProxyEnabled
            ? `Usa proxy global (${globalProxyUrl || 'CORPORATE_PROXY_URL'}) sin heredar tokens de otras APIs.`
            : 'Proxy global desactivado; realiza conexión directa sin mezclar cabeceras globales.'}
        </p>
      )}

      {proxyMode === 'direct' && (
        <p className="text-[10px] text-slate-500 dark:text-slate-400">
          Conexión directa aislada: ignora CORPORATE_PROXY_URL y las cabeceras globales.
        </p>
      )}

      {proxyMode === 'custom' && (
        <div className="space-y-1">
          <input
            type="url"
            value={proxyUrl}
            onChange={(e) => onChange({ proxyUrl: e.target.value })}
            placeholder="http://proxy-especifico.local:8080"
            className={`w-full rounded border bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus:outline-none dark:bg-slate-900 dark:text-slate-100 ${
              customProxyValidation.status === 'invalid'
                ? 'border-rose-500'
                : 'border-slate-200 focus:border-blue-600 dark:border-slate-700'
            }`}
          />
          {customProxyValidation.status === 'invalid' && (
            <p className="text-[10px] text-rose-600 dark:text-rose-400">
              {customProxyValidation.message}
            </p>
          )}
        </div>
      )}

      {/* Per-connector headers */}
      <div className="space-y-1.5 pt-1 border-t border-slate-200/70 dark:border-slate-800/80">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-medium text-slate-600 dark:text-slate-300">
            Cabeceras propias del conector
          </span>
          <button
            type="button"
            onClick={() => handleAddHeader('', false, '', '')}
            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
          >
            <Plus className="h-2.5 w-2.5" />
            <span>Cabecera</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            onClick={() =>
              handleAddHeader('Authorization', true, defaultSecretEnv, 'Bearer ')
            }
            className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-700 hover:border-blue-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
          >
            + Authorization
          </button>
          <button
            type="button"
            onClick={() =>
              handleAddHeader('x-api-key', true, defaultSecretEnv, '')
            }
            className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-700 hover:border-blue-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
          >
            + x-api-key
          </button>
          <button
            type="button"
            onClick={() => handleAddHeader('HTTP-Referer', false, '', '')}
            className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-700 hover:border-blue-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
          >
            + HTTP-Referer
          </button>
        </div>

        {headers.length > 0 && (
          <div className="space-y-1.5">
            {headers.map((hdr) => {
              const nameCheck = hdr.name.trim()
                ? validateHeaderNameClient(hdr.name)
                : { valid: true };
              const sensitive = isSensitiveHeaderName(hdr.name);
              return (
                <div
                  key={hdr.id}
                  className="rounded border border-slate-200 bg-white p-1.5 space-y-1 dark:border-slate-800 dark:bg-slate-900"
                >
                  <div className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      aria-label={`Activar cabecera ${hdr.name || 'conector'}`}
                      checked={hdr.enabled !== false}
                      onChange={(e) =>
                        handleUpdateHeader(hdr.id, { enabled: e.target.checked })
                      }
                      className="h-3 w-3 rounded border-slate-300 text-blue-600 shrink-0"
                    />
                    <input
                      type="text"
                      value={hdr.name}
                      onChange={(e) =>
                        handleUpdateHeader(hdr.id, { name: e.target.value })
                      }
                      placeholder="Nombre (ej. anthropic-beta)"
                      className={`min-w-0 flex-1 rounded border bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-900 focus:outline-none dark:bg-slate-950 dark:text-slate-100 ${
                        !nameCheck.valid
                          ? 'border-rose-500'
                          : 'border-slate-200 focus:border-blue-600 dark:border-slate-700'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        handleUpdateHeader(hdr.id, { isSecretRef: !hdr.isSecretRef })
                      }
                      className={`inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap shrink-0 ${
                        hdr.isSecretRef
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                          : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300'
                      }`}
                    >
                      <KeyRound className="h-2.5 w-2.5" />
                      <span>{hdr.isSecretRef ? 'Secret' : 'Valor'}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Eliminar cabecera ${hdr.name || 'conector'}`}
                      onClick={() => handleRemoveHeader(hdr.id)}
                      className="rounded p-0.5 text-slate-400 hover:text-rose-600 shrink-0"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                  {hdr.isSecretRef ? (
                    <div className="grid grid-cols-5 gap-1">
                      <select
                        aria-label="Prefijo del secreto de cabecera"
                        value={hdr.secretPrefix ?? 'Bearer '}
                        onChange={(e) =>
                          handleUpdateHeader(hdr.id, { secretPrefix: e.target.value })
                        }
                        className="col-span-2 rounded border border-slate-200 bg-slate-50 px-1 py-0.5 font-mono text-[10px] text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                      >
                        <option value="Bearer ">Bearer </option>
                        <option value="Basic ">Basic </option>
                        <option value="Key ">Key </option>
                        <option value="">Sin prefijo</option>
                      </select>
                      <input
                        type="text"
                        list={datalistId}
                        value={hdr.secretEnvVar || ''}
                        onChange={(e) =>
                          handleUpdateHeader(hdr.id, {
                            secretEnvVar: e.target.value
                              .toUpperCase()
                              .replace(/[^A-Z0-9_]/g, ''),
                          })
                        }
                        placeholder={defaultSecretEnv}
                        className="col-span-3 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                      />
                    </div>
                  ) : (
                    <input
                      type={sensitive ? 'password' : 'text'}
                      value={hdr.value}
                      onChange={(e) =>
                        handleUpdateHeader(hdr.id, { value: e.target.value })
                      }
                      placeholder={
                        sensitive ? 'Mejor usa modo Secret' : 'Valor de la cabecera'
                      }
                      className="w-full rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
                    />
                  )}
                </div>
              );
            })}
            <datalist id={datalistId}>
              {secretEnvSuggestions.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </div>
        )}
      </div>
    </div>
  );
}
