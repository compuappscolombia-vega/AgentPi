import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  FileCode2,
  FolderOpen,
  FolderPlus,
  HardDrive,
  Info,
  Play,
  RefreshCw,
  Square,
  Trash2,
} from 'lucide-react';
import {
  activatePcLocalModel,
  inspectLocalGgufFile,
  isLocalPcHost,
  parseBrowserModelFile,
  scanBrowserDirectoryHandle,
  scanPcLocalModels,
  stopManagedLocalModelServer,
} from '../lib/localModelsClient';
import type {
  ApiConnectorProfile,
  LocalModelEntry,
  LocalModelScanResult,
  PiControlConfig,
} from '../types/pi';

interface LocalModelsReaderCardProps {
  config: PiControlConfig;
  isAuthenticated?: boolean;
  onRequireAuth?: (actionLabel: string) => boolean;
  onUpdateConfig: (patch: Partial<PiControlConfig>) => void;
  onOllamaActivated?: (baseUrl: string) => void;
}

function formatSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
}

function sourceBadgeLabel(source: LocalModelEntry['source']): string {
  switch (source) {
    case 'gguf':
      return 'GGUF';
    case 'safetensors':
      return 'Safetensors';
    case 'ollama-disk':
      return 'Ollama Disco';
    case 'ollama-live':
      return 'Ollama Activo';
    case 'lmstudio-live':
      return 'LM Studio';
    case 'llama-server-live':
      return 'llama-server';
    case 'koboldcpp-live':
      return 'KoboldCpp';
  }
}

export function LocalModelsReaderCard({
  config,
  isAuthenticated,
  onRequireAuth,
  onUpdateConfig,
  onOllamaActivated,
}: LocalModelsReaderCardProps) {
  const [scanning, setScanning] = useState(false);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [stoppingManaged, setStoppingManaged] = useState(false);
  const [scanResult, setScanResult] = useState<
    (LocalModelScanResult & { remotePreviewMode?: boolean }) | null
  >(null);
  const [customDirInput, setCustomDirInput] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const filePickerRef = useRef<HTMLInputElement | null>(null);
  const folderPickerRef = useRef<HTMLInputElement | null>(null);

  const guardAuth = useCallback(
    (label: string) => !onRequireAuth || onRequireAuth(label),
    [onRequireAuth],
  );

  const customDirs = config.localModelScanDirs || [];
  const models: LocalModelEntry[] =
    scanResult?.models && scanResult.models.length > 0
      ? scanResult.models
      : config.discoveredLocalModels || [];

  const mergeBrowserFoundModels = useCallback(
    (found: LocalModelEntry[]) => {
      const existing = (scanResult?.models || config.discoveredLocalModels || []).filter(
        (m) => !found.some((f) => f.id === m.id),
      );
      const merged = [...found, ...existing].slice(0, 60);
      onUpdateConfig({ discoveredLocalModels: merged });
      if (scanResult) {
        setScanResult({ ...scanResult, models: merged });
      }
      return merged;
    },
    [config.discoveredLocalModels, onUpdateConfig, scanResult],
  );

  const runScan = useCallback(
    async (dirsToUse: string[]) => {
      if (isAuthenticated === false) return;
      setScanning(true);
      setError(null);
      try {
        const result = await scanPcLocalModels(dirsToUse);
        if (!result.ok) {
          setError(result.error || 'No se pudo escanear modelos locales.');
          return;
        }
        if (result.error) {
          setError(result.error);
        }
        // Preserve browser-picked entries when running in cloud preview
        const browserEntries = result.remotePreviewMode
          ? (config.discoveredLocalModels || []).filter((m) =>
              m.id.startsWith('browser-'),
            )
          : [];
        const combinedModels = [
          ...result.models,
          ...browserEntries.filter(
            (b) => !result.models.some((rm) => rm.id === b.id),
          ),
        ].slice(0, 60);

        setScanResult({ ...result, models: combinedModels });
        const currentDiscovered = config.discoveredLocalModels || [];
        const sameIds =
          currentDiscovered.length === combinedModels.length &&
          currentDiscovered.every((m, idx) => m.id === combinedModels[idx]?.id);
        if (!sameIds) {
          onUpdateConfig({ discoveredLocalModels: combinedModels });
        }
      } finally {
        setScanning(false);
      }
    },
    [config.discoveredLocalModels, isAuthenticated, onUpdateConfig],
  );

  useEffect(() => {
    if (isAuthenticated !== false && !scanResult && !scanning) {
      void runScan(customDirs);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated]);

  const handleAddCustomDir = async (dirPath: string) => {
    const clean = dirPath.trim();
    if (!clean) return;
    if (customDirs.some((d) => d.toLowerCase() === clean.toLowerCase())) {
      setNotice('Esa ruta ya estaba en tu lista de escaneo.');
      return;
    }
    const nextDirs = [...customDirs, clean].slice(0, 12);
    onUpdateConfig({ localModelScanDirs: nextDirs });
    setCustomDirInput('');
    if (!isLocalPcHost()) {
      setNotice(
        'Ruta guardada para PiAgent PC (.exe). En vista web en la nube usa "Elegir carpeta" o "Abrir .gguf" para leer discos C:/ o D:/.',
      );
      return;
    }
    setNotice('Ruta añadida. Escaneando modelos...');
    await runScan(nextDirs);
  };

  const handleRemoveCustomDir = async (dirPath: string) => {
    const nextDirs = customDirs.filter((d) => d !== dirPath);
    onUpdateConfig({ localModelScanDirs: nextDirs });
    await runScan(nextDirs);
  };

  const handlePickFolder = async () => {
    if (!guardAuth('seleccionar carpeta de modelos locales')) return;
    setError(null);

    const desktopPicker = window.piDesktop?.pickModelFolder;
    if (desktopPicker) {
      const picked = await desktopPicker();
      if (!picked.canceled && picked.path) {
        await handleAddCustomDir(picked.path);
      }
      return;
    }

    const winWithPicker = window as unknown as {
      showDirectoryPicker?: (opts?: {
        mode?: 'read' | 'readwrite';
      }) => Promise<FileSystemDirectoryHandle>;
    };
    if (typeof winWithPicker.showDirectoryPicker === 'function') {
      try {
        setScanning(true);
        setNotice('Leyendo carpeta seleccionada en este PC...');
        const dirHandle = await winWithPicker.showDirectoryPicker({ mode: 'read' });
        const found = await scanBrowserDirectoryHandle(dirHandle);
        if (found.length > 0) {
          mergeBrowserFoundModels(found);
          setNotice(`Se detectaron ${found.length} modelo(s) en "${dirHandle.name}".`);
        } else {
          setNotice(null);
          setError(
            `No se encontraron archivos .gguf ni .safetensors dentro de "${dirHandle.name}".`,
          );
        }
        return;
      } catch (err) {
        setNotice(null);
        // Ignore user cancel
        if ((err as { name?: string })?.name === 'AbortError') return;
      } finally {
        setScanning(false);
      }
    }

    folderPickerRef.current?.click();
  };

  const handlePickModelFile = async () => {
    if (!guardAuth('abrir un modelo local')) return;
    setError(null);

    const desktopPicker = window.piDesktop?.pickModelFile;
    if (desktopPicker) {
      const picked = await desktopPicker();
      if (picked.canceled || !picked.path) return;
      setNotice('Leyendo metadatos binarios GGUF...');
      const inspected = await inspectLocalGgufFile(picked.path);
      if (!inspected.ok || !inspected.model) {
        setNotice(null);
        setError(inspected.error || 'No se pudo leer el archivo .gguf.');
        return;
      }
      mergeBrowserFoundModels([inspected.model]);
      setNotice(`Modelo "${inspected.model.displayName}" leído. Activándolo...`);
      await handleActivateModel(inspected.model);
      return;
    }

    filePickerRef.current?.click();
  };

  const handleBrowserFileInputChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    setScanning(true);
    setError(null);
    setNotice('Analizando archivos seleccionados...');
    try {
      const parsed: LocalModelEntry[] = [];
      for (const file of Array.from(fileList)) {
        const lower = file.name.toLowerCase();
        if (!lower.endsWith('.gguf') && !lower.endsWith('.safetensors')) continue;
        const rel =
          (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
          file.name;
        const entry = await parseBrowserModelFile(file, rel);
        if (entry) parsed.push(entry);
      }
      if (parsed.length > 0) {
        mergeBrowserFoundModels(parsed);
        setNotice(`Se reconocieron ${parsed.length} modelo(s) local(es).`);
      } else {
        setNotice(null);
        setError(
          'No se detectó un archivo .gguf válido o .safetensors (>= 20 MB) en la selección.',
        );
      }
    } finally {
      setScanning(false);
      e.target.value = '';
    }
  };

  const handleActivateModel = async (entry: LocalModelEntry) => {
    if (!guardAuth(`activar el modelo local ${entry.displayName}`)) return;
    setActivatingId(entry.id);
    setError(null);
    setNotice(null);

    try {
      const res = await activatePcLocalModel({
        source: entry.source,
        filePath: entry.filePath,
        modelName: entry.ollamaTag || entry.name,
        liveBaseUrl: entry.liveBaseUrl,
        preferredRunner: 'auto',
      });

      if (!res.ok) {
        setError(res.error || 'No se pudo activar el modelo local.');
        return;
      }

      if (res.provider === 'ollama' && res.model) {
        const existingOllama = config.ollamaDiscoveredModels || [];
        const nextDiscovered = existingOllama.includes(res.model)
          ? existingOllama
          : [res.model, ...existingOllama].slice(0, 60);
        onUpdateConfig({
          aiProvider: 'ollama',
          ollamaConnectionMode: 'auto',
          ollamaUrl: res.baseUrl || 'http://127.0.0.1:11434',
          ollamaModel: res.model,
          ollamaDiscoveredModels: nextDiscovered,
        });
        onOllamaActivated?.(res.baseUrl || 'http://127.0.0.1:11434');
      } else if (res.provider === 'webservice' && res.baseUrl && res.model) {
        const connectorId =
          res.platform === 'lmstudio'
            ? 'local-lmstudio-runner'
            : 'local-gguf-runner';
        const connectorName =
          res.platform === 'lmstudio'
            ? 'LM Studio Local'
            : 'Motor GGUF Local (llama-server)';
        const nextConnector: ApiConnectorProfile = {
          id: connectorId,
          name: connectorName,
          platform: res.platform === 'lmstudio' ? 'lmstudio' : 'openai-compat',
          baseUrl: res.baseUrl,
          model: res.model,
          secretEnvVar: 'NONE',
          discoveredModels: [res.model],
          proxyMode: 'direct',
          proxyUrl: '',
          headers: [],
          createdAt: Date.now(),
        };
        const existingSaved = (config.savedConnectors || []).filter(
          (c) => c.id !== connectorId,
        );
        onUpdateConfig({
          aiProvider: 'webservice',
          savedConnectors: [nextConnector, ...existingSaved],
          activeSavedConnectorId: connectorId,
        });
      }

      setNotice(res.message || `Modelo "${entry.displayName}" listo en el chat.`);
      void runScan(customDirs);
    } finally {
      setActivatingId(null);
    }
  };

  const handleStopManagedServer = async () => {
    setStoppingManaged(true);
    try {
      await stopManagedLocalModelServer();
      setNotice('Servidor llama-server local detenido.');
      await runScan(customDirs);
    } finally {
      setStoppingManaged(false);
    }
  };

  const localHost = isLocalPcHost();

  return (
    <section className="pi-neon-subtle rounded-xl p-4 space-y-3">
      {/* Hidden browser pickers for Web & Cloud Preview fallback */}
      <input
        ref={filePickerRef}
        type="file"
        accept=".gguf,.safetensors"
        className="hidden"
        onChange={(e) => void handleBrowserFileInputChange(e)}
      />
      <input
        ref={folderPickerRef}
        type="file"
        webkitdirectory=""
        multiple
        className="hidden"
        onChange={(e) => void handleBrowserFileInputChange(e)}
      />

      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <HardDrive className="h-4 w-4 text-blue-600 dark:text-cyan-400 shrink-0" />
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Lector de Modelos Locales (.gguf / PC)
            </h3>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
            Detecta modelos en Ollama, LM Studio, llama.cpp o archivos <span className="font-mono">.gguf</span> / <span className="font-mono">.safetensors</span> en unidades C:, D: o carpetas elegidas.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (!guardAuth('escanear modelos locales en el PC')) return;
            void runScan(customDirs);
          }}
          disabled={scanning}
          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`h-3 w-3 ${scanning ? 'animate-spin' : ''}`} />
          <span>{scanning ? 'Escaneando...' : 'Escanear PC'}</span>
        </button>
      </div>

      {!localHost && (
        <div className="flex items-start gap-2 rounded-lg border border-blue-200/80 bg-blue-50/70 px-2.5 py-2 text-[11px] leading-relaxed text-blue-900 dark:border-cyan-900/50 dark:bg-cyan-950/30 dark:text-cyan-200">
          <Info className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          <span>
            Estás en la vista previa web en la nube: usa <strong>Elegir carpeta</strong> o <strong>Abrir .gguf</strong> abajo para leer archivos de tus discos C: / D:, o abre <strong>PiAgent PC (.exe)</strong> para escanear rutas escritas y ejecutar archivos <span className="font-mono">.gguf</span> en 1 clic.
          </span>
        </div>
      )}

      {/* Detected local runtimes summary */}
      {scanResult?.runtimes && scanResult.runtimes.length > 0 && (
        <div className="grid grid-cols-2 gap-1.5">
          {scanResult.runtimes.map((rt) => (
            <div
              key={rt.id}
              className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white/80 px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-950/70"
            >
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-slate-800 dark:text-slate-200 truncate">
                  {rt.label}
                </p>
                <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate">
                  {rt.online
                    ? `${rt.modelsCount} modelo(s)`
                    : rt.executableFound
                      ? 'Instalado'
                      : 'Inactivo'}
                </p>
              </div>
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${
                  rt.online
                    ? 'bg-emerald-500'
                    : rt.executableFound
                      ? 'bg-amber-400'
                      : 'bg-slate-300 dark:bg-slate-700'
                }`}
                title={rt.baseUrl}
              />
            </div>
          ))}
        </div>
      )}

      {/* Managed llama-server notice if active */}
      {scanResult?.managedServer?.running && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-[11px] text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200">
          <div className="min-w-0">
            <p className="font-medium truncate">
              Motor llama-server activo: {scanResult.managedServer.modelName}
            </p>
            <p className="font-mono text-[10px] opacity-80 truncate">
              {scanResult.managedServer.baseUrl}
            </p>
          </div>
          <button
            type="button"
            disabled={stoppingManaged}
            onClick={handleStopManagedServer}
            className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-1 text-[10px] font-medium text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-200 shrink-0"
          >
            <Square className="h-2.5 w-2.5 fill-current" />
            <span>Detener</span>
          </button>
        </div>
      )}

      {/* Folder & File pickers (Desktop & Browser) + Direct Path Input */}
      <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => void handlePickFolder()}
            className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <FolderOpen className="h-3.5 w-3.5 text-blue-600 dark:text-cyan-400" />
            <span>Elegir carpeta</span>
          </button>
          <button
            type="button"
            onClick={() => void handlePickModelFile()}
            className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            <FileCode2 className="h-3.5 w-3.5 text-blue-600 dark:text-cyan-400" />
            <span>Abrir .gguf</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={customDirInput}
            onChange={(e) => setCustomDirInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (!guardAuth('añadir ruta de modelos locales')) return;
                void handleAddCustomDir(customDirInput);
              }
            }}
            placeholder="Ruta directa (ej. D:\ o D:\Modelos\modelo.gguf)"
            className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100"
          />
          <button
            type="button"
            disabled={!customDirInput.trim()}
            onClick={() => {
              if (!guardAuth('añadir ruta de modelos locales')) return;
              void handleAddCustomDir(customDirInput);
            }}
            className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-40 dark:bg-blue-600 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
          >
            <FolderPlus className="h-3 w-3" />
            <span>Añadir</span>
          </button>
        </div>

        {customDirs.length > 0 && (
          <div className="space-y-1">
            {customDirs.map((dir) => (
              <div
                key={dir}
                className="flex items-center justify-between gap-2 rounded bg-white px-2 py-1 text-[10px] font-mono text-slate-600 border border-slate-200/80 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-800"
              >
                <span className="truncate" title={dir}>
                  {dir}
                </span>
                <button
                  type="button"
                  aria-label={`Quitar ruta ${dir}`}
                  onClick={() => void handleRemoveCustomDir(dir)}
                  className="text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 shrink-0"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Show invalid paths explicitly when local scan reports issues */}
      {scanResult?.invalidDirs && scanResult.invalidDirs.length > 0 && (
        <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50/70 px-2.5 py-2 text-[10.5px] text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          {scanResult.invalidDirs.map((inv) => (
            <p key={inv.path} className="truncate" title={`${inv.path}: ${inv.reason}`}>
              <span className="font-mono font-semibold">{inv.path}:</span> {inv.reason}
            </p>
          ))}
        </div>
      )}

      {notice && (
        <p className="flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>{notice}</span>
        </p>
      )}
      {error && (
        <p className="rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-2 text-[11px] leading-relaxed text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
          {error}
        </p>
      )}

      {/* Recognized local models list */}
      {models.length > 0 ? (
        <div className="space-y-1.5 max-h-72 overflow-y-auto pr-0.5">
          {models.map((m, idx) => {
            const isActiveOllama =
              (m.source === 'ollama-live' || m.source === 'ollama-disk') &&
              config.aiProvider === 'ollama' &&
              config.ollamaModel === (m.ollamaTag || m.name);
            const isActiveConnector =
              (m.source === 'lmstudio-live' ||
                m.source === 'llama-server-live' ||
                m.source === 'koboldcpp-live') &&
              config.aiProvider === 'webservice' &&
              (config.savedConnectors || []).some(
                (c) => c.id === config.activeSavedConnectorId && c.model === m.name,
              );
            const isActive = isActiveOllama || isActiveConnector;
            const meta = [
              sourceBadgeLabel(m.source),
              m.architecture,
              m.quantization,
              m.parameterSize,
              formatSize(m.sizeBytes),
            ]
              .filter(Boolean)
              .join(' · ');
            const isLoading = activatingId === m.id;
            const rowKey = `${m.id}:${m.filePath || m.ollamaTag || m.name}:${m.sizeBytes ?? 0}:${idx}`;

            return (
              <div
                key={rowKey}
                className={`rounded-lg border p-2.5 transition-colors ${
                  isActive
                    ? 'border-blue-600 bg-blue-50/70 dark:border-cyan-400 dark:bg-cyan-950/35'
                    : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <Cpu className="h-3 w-3 text-slate-400 shrink-0" />
                      <p className="font-mono text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {m.displayName}
                      </p>
                    </div>
                    <p className="mt-0.5 font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate">
                      {meta}
                    </p>
                    {m.filePath && (
                      <p
                        className="mt-0.5 font-mono text-[10px] text-slate-400 dark:text-slate-500 truncate"
                        title={m.filePath}
                      >
                        {m.filePath}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={() => void handleActivateModel(m)}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                      isActive
                        ? 'bg-emerald-600 text-white'
                        : m.source === 'safetensors'
                          ? 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200'
                          : 'bg-slate-900 text-white hover:bg-slate-800 dark:bg-blue-600 dark:hover:bg-blue-500'
                    } disabled:opacity-50`}
                  >
                    <Play className="h-2.5 w-2.5 fill-current" />
                    <span>
                      {isLoading
                        ? 'Cargando...'
                        : isActive
                          ? 'Activo'
                          : m.source === 'safetensors'
                            ? 'Ver info'
                            : 'Usar modelo'}
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          {scanning
            ? 'Buscando modelos locales (.gguf / .safetensors / Ollama / LM Studio)...'
            : 'No se detectaron modelos todavía. Pulsa "Elegir carpeta" o "Abrir .gguf" para seleccionar cualquier ruta en C: o D:, o abre Ollama / LM Studio en tu PC y pulsa "Escanear PC".'}
        </p>
      )}
    </section>
  );
}
