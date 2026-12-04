import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  createProxyAuthHeader,
  isSensitiveHeaderName,
  validateCorporateProxyUrlClient,
  validateHeaderNameClient,
  validateProxyOnServer,
} from '../lib/proxyValidation';
import type { OllamaProbeResult } from '../lib/ollamaClient';
import type { PiControlConfig, ProxyAuthHeader } from '../types/pi';

interface CorporateProxyAuthCardProps {
  config: PiControlConfig;
  ollamaChecking: boolean;
  ollamaProbe: OllamaProbeResult | null;
  onUpdateConfig: (patch: Partial<PiControlConfig>) => void;
  onTestOllamaWithProxy: (proxyUrlOverride?: string) => void;
  onRequireAuth?: (actionLabel: string) => boolean;
}

const SECRET_ENV_SUGGESTIONS = [
  'PROXY_AUTH_TOKEN',
  'CORPORATE_PROXY_AUTH',
  'ONEAI_API_KEY',
  'WEBSERVICE_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'OLLAMA_API_KEY',
  'HF_TOKEN',
  'FAL_KEY',
  'REPLICATE_API_TOKEN',
  'API_KEY',
] as const;

export function CorporateProxyAuthCard({
  config,
  ollamaChecking,
  ollamaProbe,
  onUpdateConfig,
  onTestOllamaWithProxy,
  onRequireAuth,
}: CorporateProxyAuthCardProps) {
  const [validatingProxy, setValidatingProxy] = useState(false);
  const [serverValidation, setServerValidation] = useState<{
    ok: boolean;
    reachable?: boolean;
    latencyMs?: number;
    activeHeaderNames?: string[];
    unresolvedSecrets?: string[];
    message: string;
  } | null>(null);

  const proxyUrl = config.corporateProxyUrl || '';
  const proxyEnabled = Boolean(config.proxyEnabled);
  const headers = config.proxyAuthHeaders || [];

  const liveUrlValidation = useMemo(
    () => validateCorporateProxyUrlClient(proxyUrl, proxyEnabled),
    [proxyUrl, proxyEnabled],
  );

  const hasInvalidHeader = useMemo(
    () =>
      headers.some(
        (h) => h.enabled && h.name.trim().length > 0 && !validateHeaderNameClient(h.name).valid,
      ),
    [headers],
  );

  const updateHeadersList = (next: ProxyAuthHeader[]) => {
    onUpdateConfig({ proxyAuthHeaders: next });
    setServerValidation(null);
  };

  const handleAddPresetHeader = (
    name: string,
    isSecretRef: boolean,
    secretEnvVar = '',
    secretPrefix = 'Bearer ',
  ) => {
    const nextItem = createProxyAuthHeader({
      name,
      isSecretRef,
      secretEnvVar,
      secretPrefix,
      value: '',
      enabled: true,
    });
    updateHeadersList([...headers, nextItem]);
  };

  const handleUpdateHeader = (id: string, patch: Partial<ProxyAuthHeader>) => {
    updateHeadersList(
      headers.map((h) => (h.id === id ? { ...h, ...patch } : h)),
    );
  };

  const handleRemoveHeader = (id: string) => {
    updateHeadersList(headers.filter((h) => h.id !== id));
  };

  const handleServerValidate = async () => {
    if (onRequireAuth && !onRequireAuth('validar el proxy corporativo y las cabeceras')) {
      return;
    }
    if (liveUrlValidation.status === 'invalid' || hasInvalidHeader) return;
    setValidatingProxy(true);
    try {
      const result = await validateProxyOnServer({
        proxyEnabled,
        proxyUrl: proxyUrl.trim(),
        customHeaders: headers,
      });
      setServerValidation(result);
    } catch (err) {
      setServerValidation({
        ok: false,
        reachable: false,
        message:
          err instanceof Error
            ? err.message
            : 'No se pudo validar el proxy en el servidor.',
      });
    } finally {
      setValidatingProxy(false);
    }
  };

  return (
    <section className="pi-neon-subtle rounded-xl p-4 space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-cyan-400 shrink-0" />
          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
            CORPORATE_PROXY_URL y Cabeceras
          </h3>
        </div>
        <span className="font-mono text-[10px] text-slate-600 dark:text-slate-300 shrink-0 tabular-nums">
          {proxyEnabled ? 'Proxy Activo' : 'Directo'} · {headers.filter((h) => h.enabled).length} cab.
        </span>
      </div>

      <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
        Configura dinámicamente un servidor proxy HTTP/HTTPS (<code className="font-mono">CORPORATE_PROXY_URL</code>) y cabeceras de enrutamiento para conectores que hereden el proxy global.{' '}
        Las claves de cada API (<code className="font-mono">Authorization</code>, <code className="font-mono">x-api-key</code>) no se mezclan entre conectores independientes.
      </p>

      {/* Enable Proxy Switch */}
      <label className="flex items-center justify-between gap-2 cursor-pointer">
        <div>
          <span className="block text-xs font-medium text-slate-700 dark:text-slate-200">
            Enrutar tráfico por CORPORATE_PROXY_URL
          </span>
          <span className="block text-[11px] text-slate-500 dark:text-slate-400">
            Aplica a conectores en modo &quot;Heredar global&quot;, Estudio y MCP
          </span>
        </div>
        <input
          type="checkbox"
          checked={proxyEnabled}
          onChange={(e) => {
            const enabled = e.target.checked;
            onUpdateConfig({ proxyEnabled: enabled });
            setServerValidation(null);
          }}
          className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
        />
      </label>

      {/* Real-time Validated CORPORATE_PROXY_URL Input */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="corporate-proxy-url-input"
            className="text-[11px] font-medium text-slate-600 dark:text-slate-300"
          >
            CORPORATE_PROXY_URL
          </label>
          {proxyUrl.trim() && (
            <button
              type="button"
              onClick={() => {
                onUpdateConfig({ corporateProxyUrl: '', proxyEnabled: false });
                setServerValidation(null);
              }}
              className="text-[10px] font-medium text-slate-500 hover:text-rose-600 dark:text-slate-400"
            >
              Limpiar
            </button>
          )}
        </div>

        <input
          id="corporate-proxy-url-input"
          type="url"
          value={proxyUrl}
          onChange={(e) => {
            onUpdateConfig({ corporateProxyUrl: e.target.value });
            setServerValidation(null);
          }}
          placeholder="http://proxy.empresa.local:8080"
          aria-invalid={liveUrlValidation.status === 'invalid'}
          className={`w-full rounded-md border bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:outline-none dark:bg-slate-950 dark:text-slate-100 ${
            liveUrlValidation.status === 'invalid'
              ? 'border-rose-500 focus:border-rose-600 dark:border-rose-500'
              : liveUrlValidation.status === 'warning'
                ? 'border-amber-400 focus:border-amber-500 dark:border-amber-500'
                : liveUrlValidation.status === 'valid'
                  ? 'border-emerald-500 focus:border-emerald-600 dark:border-emerald-500'
                  : 'border-slate-200 focus:border-blue-600 dark:border-slate-800'
          }`}
        />

        {/* Real-time Validation Banner */}
        <div
          className={`flex items-start gap-1.5 rounded-md px-2 py-1.5 text-[11px] leading-snug ${
            liveUrlValidation.status === 'invalid'
              ? 'bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200'
              : liveUrlValidation.status === 'warning'
                ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
                : liveUrlValidation.status === 'valid'
                  ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-900 dark:text-slate-400'
          }`}
        >
          {liveUrlValidation.status === 'invalid' ? (
            <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
          ) : liveUrlValidation.status === 'warning' ? (
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          ) : (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
          )}
          <span className="min-w-0 flex-1">{liveUrlValidation.message}</span>
        </div>
      </div>

      {/* Dynamic Auth & Custom Headers Builder */}
      <div className="space-y-2 border-t border-slate-200/80 pt-3 dark:border-slate-800">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
            Cabeceras de autenticación y enrutamiento
          </span>
          <button
            type="button"
            onClick={() => handleAddPresetHeader('', false, '', '')}
            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3 w-3" />
            <span>Añadir cabecera</span>
          </button>
        </div>

        {/* Quick Preset Chips */}
        <div className="flex flex-wrap gap-1">
          <button
            type="button"
            onClick={() =>
              handleAddPresetHeader('Authorization', true, 'WEBSERVICE_API_KEY', 'Bearer ')
            }
            className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 hover:border-blue-500 hover:text-blue-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
          >
            + Authorization
          </button>
          <button
            type="button"
            onClick={() =>
              handleAddPresetHeader('Proxy-Authorization', true, 'PROXY_AUTH_TOKEN', 'Bearer ')
            }
            className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 hover:border-blue-500 hover:text-blue-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
          >
            + Proxy-Authorization
          </button>
          <button
            type="button"
            onClick={() =>
              handleAddPresetHeader('x-api-key', true, 'WEBSERVICE_API_KEY', '')
            }
            className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 hover:border-blue-500 hover:text-blue-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
          >
            + x-api-key
          </button>
          <button
            type="button"
            onClick={() => handleAddPresetHeader('X-Tenant-Id', false, '', '')}
            className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 hover:border-blue-500 hover:text-blue-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
          >
            + X-Tenant-Id
          </button>
        </div>

        {/* Dynamic Header Rows */}
        {headers.length === 0 ? (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Sin cabeceras adicionales. Añade cabeceras dinámicas si tu proxy o gateway requiere tokens, llaves o identificadores de tenant.
          </p>
        ) : (
          <div className="space-y-2">
            {headers.map((hdr) => {
              const nameCheck = hdr.name.trim()
                ? validateHeaderNameClient(hdr.name)
                : { valid: true };
              const sensitive = isSensitiveHeaderName(hdr.name);

              return (
                <div
                  key={hdr.id}
                  className="rounded-lg border border-slate-200 bg-slate-50/70 p-2 space-y-1.5 dark:border-slate-800 dark:bg-slate-950/60"
                >
                  <div className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      aria-label={`Activar cabecera ${hdr.name || 'nueva'}`}
                      checked={hdr.enabled}
                      onChange={(e) =>
                        handleUpdateHeader(hdr.id, { enabled: e.target.checked })
                      }
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 shrink-0"
                    />
                    <input
                      type="text"
                      value={hdr.name}
                      onChange={(e) => {
                        const nextName = e.target.value;
                        const autoSecret =
                          isSensitiveHeaderName(nextName) && !hdr.isSecretRef && !hdr.value;
                        handleUpdateHeader(hdr.id, {
                          name: nextName,
                          ...(autoSecret
                            ? {
                                isSecretRef: true,
                                secretEnvVar:
                                  nextName.toLowerCase() === 'proxy-authorization'
                                    ? 'PROXY_AUTH_TOKEN'
                                    : 'WEBSERVICE_API_KEY',
                                secretPrefix:
                                  nextName.toLowerCase() === 'x-api-key' ? '' : 'Bearer ',
                              }
                            : {}),
                        });
                      }}
                      placeholder="Nombre (ej. Proxy-Authorization)"
                      className={`min-w-0 flex-1 rounded border bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus:outline-none dark:bg-slate-900 dark:text-slate-100 ${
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
                      title={
                        hdr.isSecretRef
                          ? 'Leyendo secreto del servidor (Settings > Secrets)'
                          : 'Valor directo'
                      }
                      className={`inline-flex items-center gap-1 rounded border px-1.5 py-1 text-[10px] font-medium whitespace-nowrap shrink-0 ${
                        hdr.isSecretRef
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                          : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                      }`}
                    >
                      <KeyRound className="h-2.5 w-2.5" />
                      <span>{hdr.isSecretRef ? 'Secret' : 'Directo'}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Eliminar cabecera ${hdr.name || 'nueva'}`}
                      onClick={() => handleRemoveHeader(hdr.id)}
                      className="rounded p-1 text-slate-400 hover:text-rose-600 shrink-0"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {!nameCheck.valid && (
                    <p className="text-[10px] text-rose-600 dark:text-rose-400">
                      {nameCheck.error}
                    </p>
                  )}

                  {hdr.isSecretRef ? (
                    <div className="grid grid-cols-5 gap-1.5">
                      <select
                        aria-label="Prefijo del secreto"
                        value={hdr.secretPrefix ?? 'Bearer '}
                        onChange={(e) =>
                          handleUpdateHeader(hdr.id, { secretPrefix: e.target.value })
                        }
                        className="col-span-2 rounded border border-slate-200 bg-white px-1.5 py-1 font-mono text-[10px] text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <option value="Bearer ">Bearer </option>
                        <option value="Basic ">Basic </option>
                        <option value="Key ">Key </option>
                        <option value="Token ">Token </option>
                        <option value="">Sin prefijo</option>
                      </select>
                      <input
                        type="text"
                        list="proxy-secret-env-list"
                        value={hdr.secretEnvVar || ''}
                        onChange={(e) =>
                          handleUpdateHeader(hdr.id, {
                            secretEnvVar: e.target.value.toUpperCase(),
                          })
                        }
                        placeholder="ENV_VAR (Settings > Secrets)"
                        className="col-span-3 rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[10px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <input
                        type={sensitive ? 'password' : 'text'}
                        value={hdr.value}
                        onChange={(e) =>
                          handleUpdateHeader(hdr.id, { value: e.target.value })
                        }
                        placeholder={
                          sensitive
                            ? 'Se recomienda usar modo Secret en Settings > Secrets'
                            : 'Valor de la cabecera (ej. corp-prod)'
                        }
                        className="w-full rounded border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                      {sensitive && (
                        <p className="text-[10px] text-amber-700 dark:text-amber-400">
                          Por seguridad, no sincronizamos credenciales directas en la nube; usa el botón Secret cuando guardes tokens reales.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            <datalist id="proxy-secret-env-list">
              {SECRET_ENV_SUGGESTIONS.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </div>
        )}
      </div>

      {/* Legacy Single Header Fallback (preserved only if already populated) */}
      {(config.webserviceHeaderName || config.webserviceHeaderValue) && (
        <div className="grid grid-cols-2 gap-1.5 border-t border-slate-200/80 pt-2.5 dark:border-slate-800">
          <label className="block">
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              Cabecera adicional rápida
            </span>
            <input
              type="text"
              value={config.webserviceHeaderName || ''}
              onChange={(e) => onUpdateConfig({ webserviceHeaderName: e.target.value })}
              placeholder="X-Tenant-Id"
              className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
            />
          </label>
          <label className="block">
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              Valor
            </span>
            <input
              type="text"
              value={config.webserviceHeaderValue || ''}
              onChange={(e) => onUpdateConfig({ webserviceHeaderValue: e.target.value })}
              placeholder="corp-prod"
              className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-950 dark:text-slate-100"
            />
          </label>
        </div>
      )}

      {/* Action Buttons: Server Validation + Test Ollama */}
      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        <button
          type="button"
          disabled={validatingProxy || liveUrlValidation.status === 'invalid' || hasInvalidHeader}
          onClick={() => void handleServerValidate()}
          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${validatingProxy ? 'animate-spin' : ''}`} />
          <span>{validatingProxy ? 'Validando...' : 'Validar proxy'}</span>
        </button>

        <button
          type="button"
          disabled={ollamaChecking || liveUrlValidation.status === 'invalid'}
          onClick={() => {
            if (onRequireAuth && !onRequireAuth('probar la conexión con Ollama vía proxy')) {
              return;
            }
            onUpdateConfig({ proxyEnabled: true, ollamaProxyMode: 'inherit' });
            onTestOllamaWithProxy(proxyUrl);
          }}
          className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap"
        >
          <span>Probar Ollama</span>
        </button>
      </div>

      {serverValidation && (
        <div
          className={`rounded-md border px-2.5 py-2 text-[11px] space-y-1 ${
            serverValidation.ok
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200'
              : 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200'
          }`}
        >
          <p className="font-medium leading-snug">{serverValidation.message}</p>
          {serverValidation.activeHeaderNames &&
            serverValidation.activeHeaderNames.length > 0 && (
              <p className="font-mono text-[10px] opacity-85">
                Cabeceras activas: {serverValidation.activeHeaderNames.join(' · ')}
              </p>
            )}
        </div>
      )}

      {ollamaProbe && (
        <p
          className={`text-[11px] leading-snug ${
            ollamaProbe.ok
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-amber-700 dark:text-amber-400'
          }`}
        >
          {ollamaProbe.ok
            ? `Ollama vía ${ollamaProbe.proxyActive ? 'Proxy corporativo' : ollamaProbe.via} (${ollamaProbe.latencyMs} ms)`
            : ollamaProbe.error}
        </p>
      )}
    </section>
  );
}
