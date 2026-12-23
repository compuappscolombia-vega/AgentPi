import { jsPDF } from 'jspdf';
import { PIAGENT_DISPLAY_VERSION } from './appVersion';

export const PI_ASSETS = {
  logo: '/assets/pi-agent-logo-3d.png',
  wordmarkLogo: '/assets/pi-agent-logo-3d.png',
  classicLogo: '/assets/aistudio/pi_agent_wordmark_logo_1795737318902_2920f775.jpg',
  workspace: '/src/assets/images/pi_workspace_preview_1795728794094.jpg',
  memory: '/src/assets/images/pi_memory_crystal_1795728794112.jpg',
  voice: '/src/assets/images/pi_voice_wave_1795728795383.jpg',
  loginVault: '/src/assets/images/manual_login_vault_1796377138950.jpg',
  webservicesApis: '/src/assets/images/manual_webservices_apis_1796377139258.jpg',
  mcpFrameo: '/src/assets/images/manual_mcp_frameo_1796377140840.jpg',
  desktopIsolation: '/src/assets/images/manual_desktop_isolation_1796377140355.jpg',
};

async function loadImageAsDataUrl(
  url: string,
  preserveAlpha = false,
): Promise<string | null> {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || 800;
    canvas.height = img.naturalHeight || 600;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    if (
      preserveAlpha ||
      /\.png($|\?)/i.test(url) ||
      url.startsWith('data:image/png') ||
      url.startsWith('data:image/svg') ||
      url.startsWith('data:image/webp')
    ) {
      return canvas.toDataURL('image/png');
    }
    return canvas.toDataURL('image/jpeg', 0.9);
  } catch {
    return null;
  }
}

function addPageHeader(doc: jsPDF, pageTitle: string, pageNumber: number) {
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 14, 'F');
  doc.setTextColor(248, 250, 252);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text(
    `${PIAGENT_DISPLAY_VERSION.toUpperCase()}  ·  MANUAL OFICIAL DE USO Y ACTUALIZACIÓN`,
    14,
    9,
  );
  doc.setFont('helvetica', 'normal');
  doc.text(`${pageTitle}  |  Pág. ${pageNumber}`, 196, 9, { align: 'right' });
}

function addPageFooter(doc: jsPDF) {
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `${PIAGENT_DISPLAY_VERSION} · Propiedad de CompuApps SecureDev - CEO Diego Monroy`,
    105,
    291,
    { align: 'center' },
  );
}

function writeParagraph(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight = 5.0,
): number {
  const lines = doc.splitTextToSize(text, maxWidth) as string[];
  doc.text(lines, x, y);
  return y + lines.length * lineHeight;
}

function writeBullet(
  doc: jsPDF,
  bulletText: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight = 4.9,
): number {
  const lines = doc.splitTextToSize(`• ${bulletText}`, maxWidth) as string[];
  doc.text(lines, x, y);
  return y + lines.length * lineHeight + 1.4;
}

export async function generatePiManualPdf(customLogoSrc?: string): Promise<void> {
  const activeLogo = customLogoSrc?.trim() || PI_ASSETS.wordmarkLogo;
  const [
    logoData,
    workspaceData,
    memoryData,
    voiceData,
    loginVaultData,
    webservicesData,
    mcpFrameoData,
    desktopIsolationData,
  ] = await Promise.all([
    loadImageAsDataUrl(activeLogo, true),
    loadImageAsDataUrl(PI_ASSETS.workspace),
    loadImageAsDataUrl(PI_ASSETS.memory),
    loadImageAsDataUrl(PI_ASSETS.voice),
    loadImageAsDataUrl(PI_ASSETS.loginVault),
    loadImageAsDataUrl(PI_ASSETS.webservicesApis),
    loadImageAsDataUrl(PI_ASSETS.mcpFrameo),
    loadImageAsDataUrl(PI_ASSETS.desktopIsolation),
  ]);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  // ==================== PAGE 1: COVER ====================
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 96, 'F');

  if (logoData) {
    const logoFormat = logoData.startsWith('data:image/png') ? 'PNG' : 'JPEG';
    doc.addImage(logoData, logoFormat, 14, 18, 44, 44);
  } else {
    doc.setFillColor(37, 99, 235);
    doc.roundedRect(14, 18, 44, 44, 4, 4, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(28);
    doc.text('π', 36, 46, { align: 'center' });
  }

  doc.setTextColor(248, 250, 252);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(24);
  doc.text(PIAGENT_DISPLAY_VERSION, 68, 34);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(148, 163, 184);
  doc.text('Manual Oficial de Instrucciones, Seguridad, Sala de Juntas y Actualización', 68, 44);
  doc.setFontSize(9.0);
  doc.text(
    'Bóveda Privada · N-APIs · Modelos .GGUF · Sala de Juntas · Estudio Video/Img · Red 3D',
    68,
    53,
  );
  doc.setFontSize(8.5);
  doc.setTextColor(125, 211, 252);
  doc.text('CompuApps SecureDev — CEO Diego Monroy', 68, 62);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('1. Arquitectura Privada por Usuario y Capacidades Actuales', 14, 110);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.6);
  let y = writeParagraph(
    doc,
    'PiAgent es una plataforma agéntica multi-rol de privacidad estricta por cuenta. Puedes explorar todas las vistas libremente, pero al ejecutar tareas, probar conectores o guardar llaves se solicita tu inicio de sesión (local cifrado o Google multi-entorno). Cada cuenta conserva aisladas sus API keys, conectores N-APIs Webservice, modelos locales .gguf, proyectos de Mesa Redonda y servidores MCP sin mezclarse jamás entre usuarios ni perderse al actualizar.',
    14,
    118,
    182,
  );

  y += 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Índice de Contenidos (10 Páginas)', 14, y);
  y += 6;

  const toc = [
    'Página 1 · Arquitectura privada, login multi-entorno y visión general',
    'Página 2 · Nueva interfaz: Logo 3D Panel de Control, columna cerrable y 13 temas neón',
    'Página 3 · Registro, Bóveda cifrada por usuario (DPAPI / AES-256-GCM) y persistencia',
    'Página 4 · N-APIs Webservices independientes, Lector de Modelos Locales .gguf y Ollama',
    'Página 5 · Estudio Multimedia (Imagen, Sticker, GIF, Video MP4) y servidores MCP privados',
    'Página 6 · Guía paso a paso: Conectar Google Flow MCP (gflow-cli) en PiAgent PC (.exe)',
    'Página 7 · Mesa Redonda - Sala de Juntas, Director General PiAgent y Exportación .MD/.JSON',
    'Página 8 · Conversación Multi-Rol (Mesa Grupal), multimodalidad y exportación Markdown',
    'Página 9 · Red Neuronal 3D de Memoria, Aprendizaje configurable y Voces por rol',
    'Página 10 · Cómo actualizar PiAgent sin perder llaves ni datos + Versionado automático',
  ];
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.9);
  for (const item of toc) {
    doc.text(item, 18, y);
    y += 5.1;
  }

  if (workspaceData) {
    doc.addImage(workspaceData, 'JPEG', 14, y + 2, 182, 58);
    doc.setFontSize(8.3);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Figura 1.1 — Consola adaptativa ${PIAGENT_DISPLAY_VERSION} con columna de sesiones colapsable y Panel de Control 3D.`,
      14,
      y + 65,
    );
  }
  addPageFooter(doc);

  // ==================== PAGE 2: INTERFACE ANATOMY & THEMES ====================
  doc.addPage();
  addPageHeader(doc, 'Nueva Interfaz y 13 Temas Neón', 2);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('2. Anatomía Actual de la Interfaz, Logo 3D y Columna Cerrable', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  y = writeParagraph(
    doc,
    'La barra superior incluye iconos homogéneos para cada sección (Conversación, Mesa Redonda, Estudio, Roles, Memoria, Manual y Perfil), acceso directo a Sesiones y el Panel de Control con diseño Responsive Absoluto para teléfonos, tablets y escritorio. Desde Panel de Control → Tema e Iconos puedes alternar entre el estilo «3D Metálico» (engranaje e iconos biselados) y «Clásico Plano», o activar «Modo fluido» para PCs con pocos recursos.',
    14,
    33,
    182,
  );

  const diagY = y + 4;
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, diagY, 182, 94, 2, 2, 'FD');

  doc.setFillColor(15, 23, 42);
  doc.rect(14, diagY, 182, 10, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(7.3);
  doc.text(
    'Logo Pi 3D  |  Conversación · Mesa Redonda · Estudio · Roles · Memoria · Manual · Perfil  |  [Logo 3D Panel]',
    17,
    diagY + 6.5,
  );

  doc.setFillColor(241, 245, 249);
  doc.rect(14, diagY + 10, 42, 84, 'FD');
  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'bold');
  doc.text('Sesiones [Cerrar]', 17, diagY + 17);
  doc.setFont('helvetica', 'normal');
  doc.text('- Botón Cerrar columna', 17, diagY + 24);
  doc.text('- Rol y sesión activa', 17, diagY + 30);
  doc.text('- Exportar chat (.md)', 17, diagY + 36);
  doc.text('- Selector compacto temas', 17, diagY + 42);
  doc.text('- Perfil y memoria local', 17, diagY + 48);

  doc.setFillColor(255, 255, 255);
  doc.rect(56, diagY + 10, 90, 84, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(37, 99, 235);
  doc.text('[Sesiones] | Roles (1/5 - 5/5) | Mesa grupal', 58, diagY + 17);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(59, diagY + 22, 84, 18, 1.5, 1.5, 'D');
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'normal');
  doc.text('+ Nueva sesión | Con rol... | Selector Tema', 61, diagY + 29);
  doc.text('Mensajes con adjuntos IMG/PDF/CSV/TXT', 61, diagY + 36);
  doc.roundedRect(59, diagY + 44, 84, 21, 1.5, 1.5, 'D');
  doc.text('Respuesta Pi + Latencia (ms) + Modelo + Voz', 61, diagY + 52);
  doc.text('+ Copiar código / Descargar / Memoria', 61, diagY + 58);
  doc.setFillColor(241, 245, 249);
  doc.roundedRect(59, diagY + 69, 84, 19, 1.5, 1.5, 'FD');
  doc.text('Compositor: Adjuntar · Voz · Web · Estudio', 61, diagY + 76);
  doc.text('Reapertura de columna en 1 clic si se cierra', 61, diagY + 83);

  doc.setFillColor(248, 250, 252);
  doc.rect(146, diagY + 10, 50, 84, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('Panel de Control 3D', 148, diagY + 17);
  doc.setFont('helvetica', 'normal');
  doc.text('Ajustes | Ollama | Proxy | Llaves', 148, diagY + 24);
  doc.text('• Lector local .gguf / PC', 148, diagY + 32);
  doc.text('• N-APIs aisladas (sin mezcla)', 148, diagY + 38);
  doc.text('• Aprendizaje: Agresivo/Sel.', 148, diagY + 44);
  doc.text('• Gráfico latencia (ms)', 148, diagY + 50);
  doc.text('• Voces y logo 3D custom', 148, diagY + 56);
  doc.text('• Abierto en cualquier vista', 148, diagY + 62);

  y = diagY + 103;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('13 Temas Visuales con Borde Gradient Neón Palpitante y Estilo de Botones', 14, y);
  y += 6;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.1);
  const themesList = [
    'Temas Claros y Mate: Claro, Plata Mate (opaco gris-plateado), Papel Cálido, Bosque Sereno, Ártico Nord, Titanio Ejecutivo (biselado 3D), Cristal Esmeralda.',
    'Temas Oscuros y Neón Vivo: Oscuro, Menta Neón, Aurora Nocturna, Crepúsculo Amatista, Obsidiana Filo (filo recto), Cobalto Técnico (táctil pro).',
    'Todos los temas están unificados en una lista desplegable compacta con swatches de color y estilo de botón persistente.',
  ];
  for (const t of themesList) {
    y = writeBullet(doc, t, 14, y, 182, 4.7);
  }
  addPageFooter(doc);

  // ==================== PAGE 3: LOGIN GATE & PRIVATE USER VAULTS ====================
  doc.addPage();
  addPageHeader(doc, 'Login y Bóveda Privada', 3);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('3. Login Multi-Entorno, Bóveda Cifrada y Persistencia Garantizada', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.6);
  y = writeParagraph(
    doc,
    'PiAgent opera en navegador web, red local y app de escritorio Windows (.exe). El inicio de sesión con Google funciona en todos los entornos (con respaldo local automático si Firestore no está autorizado en un dominio local), y cada cuenta cuenta con su propia bóveda privada e independiente.',
    14,
    33,
    182,
  );

  if (loginVaultData) {
    doc.addImage(loginVaultData, 'JPEG', 14, y + 3, 182, 84);
    y += 92;
  } else {
    y += 6;
  }

  const vaultSteps = [
    'Paso 1 — Cuenta privada aislada: Regístrate con usuario/contraseña (PBKDF2-SHA-256) o Google. Cada cuenta tiene sesiones, roles, recuerdos, proyectos y conectores propios.',
    'Paso 2 — Bóveda de Llaves (Panel de Control -> Llaves): Registra tus llaves (GEMINI_API_KEY, GROQ_API_KEY, OPENAI_API_KEY, FRAMEO_API_KEY, etc.). Se cifran con AES-256-GCM y DPAPI nativo de Windows.',
    'Paso 3 — Persistencia Blindada: Las actualizaciones de PiAgent adoptan automáticamente vault.master.bin / vault.key y fusionan conectores por ID sin borrar ni sobrescribir llaves previas.',
  ];
  for (const step of vaultSteps) {
    y = writeBullet(doc, step, 14, y, 182);
  }
  addPageFooter(doc);

  // ==================== PAGE 4: WEBSERVICES N-APIS & LOCAL MODEL READER ====================
  doc.addPage();
  addPageHeader(doc, 'N-APIs, .GGUF, Ollama y Proxy', 4);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('4. N-APIs Webservice, Lector Local (.gguf) y Ollama', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  y = writeParagraph(
    doc,
    'Configura múltiples APIs externas en Panel de Control → Proxy & Webservices (OpenAI, Groq, Anthropic, xAI, DeepSeek, Mistral, OpenRouter, LM Studio, Itera u otros endpoints REST) y guárdalas individualmente con su nombre en el selector. Además, en la pestaña Ollama dispones del Lector de Modelos Locales para ejecutar modelos descargados en tu PC.',
    14,
    33,
    182,
  );

  if (webservicesData) {
    doc.addImage(webservicesData, 'JPEG', 14, y + 3, 182, 80);
    y += 88;
  } else {
    y += 6;
  }

  const apiSteps = [
    'N-APIs independientes: Pulsa «Guardar nuevo conector» para registrar cada API con su propia URL, modelo, cabeceras, proxy y variable de llave sin mezclarse con las demás.',
    'Lector de Modelos Locales (.gguf / PC): Escanea automáticamente Descargas, Ollama, LM Studio, HuggingFace, GPT4All, Jan o rutas personalizadas en Disco C:/D: (usando el selector nativo en .exe o ruta local) y activa modelos con llama-server u Ollama en 1 clic.',
    'Selector automático de modelos: Al elegir Groq, Ollama o cualquier conector Webservice, PiAgent lista sus modelos disponibles y mantiene separadas las configuraciones de cada proveedor.',
  ];
  for (const step of apiSteps) {
    y = writeBullet(doc, step, 14, y, 182);
  }
  addPageFooter(doc);

  // ==================== PAGE 5: STUDIO & PRIVATE MCP SERVERS ====================
  doc.addPage();
  addPageHeader(doc, 'Estudio Multimedia y MCP Privados', 5);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('5. Estudio (Imagen, Sticker, GIF, Video) y Servidores MCP', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  y = writeParagraph(
    doc,
    'La pestaña Estudio permite generar Imágenes, Stickers PNG con recorte automático, GIFs animados y Videos MP4 mediante Pollinations, Gradio Spaces (FLUX.1 Schnell para imagen, LTX-Video y Wan 2.1 para video real), Frameo AI, OpenAI-Compatible o el puente local estudio-bridge.mjs. PiAgent verifica automáticamente si el motor elegido soporta generación de video antes de habilitar el botón.',
    14,
    33,
    182,
  );

  if (mcpFrameoData) {
    doc.addImage(mcpFrameoData, 'JPEG', 14, y + 3, 182, 80);
    y += 88;
  } else {
    y += 6;
  }

  const mcpItems = [
    'Autoconfiguración Multi-Servidor y Latencia en Vivo: Registra y valida varios servidores MCP simultáneamente desde plantillas o URLs, midiendo latencia (ms) en tiempo real y con monitor automático cada 8 segundos.',
    'Invocación @MCP en Conversación y Mesa Redonda: Escribe @Alias (ej. @Frameo, @Manto, @GoogleFlow) en cualquier chat para autocompletar y ejecutar directamente herramientas del servidor MCP elegido.',
    'Estudio Gráfico MCP sin JSON + Validación Video: Detecta endpoints de Imagen/Video, verifica compatibilidad real y descarga cualquier resultado JSON o multimedia a la galería.',
  ];
  for (const item of mcpItems) {
    y = writeBullet(doc, item, 14, y, 182);
  }
  addPageFooter(doc);

  // ==================== PAGE 6: GOOGLE FLOW MCP (gflow-cli) EN PC ====================
  doc.addPage();
  addPageHeader(doc, 'Google Flow MCP en PC (.exe)', 6);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('6. Guía Paso a Paso: Conectar Google Flow MCP (gflow-cli) en PC', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  y = writeParagraph(
    doc,
    'Google Flow (Google Labs) opera mediante la sesión autenticada de tu navegador Chrome a través de ffroliva/gflow-cli. La versión de escritorio PiAgent PC (.exe) detecta automáticamente gflow y uvx instalados en tu perfil de Windows para ejecutarlos vía Stdio o HTTP local.',
    14,
    33,
    182,
  );

  y += 4;
  const gflowSteps: Array<{ title: string; body: string; cmd?: string }> = [
    {
      title: 'Paso 1 · Instalar el gestor uv en Windows 10/11',
      body: 'Abre Windows PowerShell y ejecuta este comando para instalar uv:',
      cmd: 'powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"',
    },
    {
      title: 'Paso 2 · Instalar gflow-cli',
      body: 'Cierra y vuelve a abrir PowerShell para actualizar tu PATH e instala gflow-cli:',
      cmd: 'uv tool install --from git+https://github.com/ffroliva/gflow-cli gflow-cli',
    },
    {
      title: 'Paso 3 · Iniciar sesión en Chrome y verificar',
      body: 'Vincula tu cuenta de Google Flow en Chrome y confirma el estado activo:',
      cmd: 'gflow auth login --browser chrome    (y luego: gflow auth status)',
    },
    {
      title: 'Paso 4A · Conectar en PiAgent PC por Stdio (Recomendado en .exe)',
      body: 'Abre Estudio -> Servidores MCP -> Registrar Servidor MCP y pulsa «Rellenar Stdio (gflow mcp run)».',
    },
    {
      title: 'Paso 4B · Alternativa HTTP Local (gflow serve)',
      body: 'Ejecuta «gflow serve --host 127.0.0.1 --port 8000» en PowerShell y conecta http://127.0.0.1:8000/mcp (Streamable HTTP).',
    },
    {
      title: 'Paso 5 · Probar, Guardar y Descargar Respuestas',
      body: 'Pulsa «Probar conexión» para listar las herramientas de Flow, guarda el servidor en tu cuenta privada y descarga resultados .json.',
    },
  ];

  for (const step of gflowSteps) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(step.title, 14, y);
    y += 4.8;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.1);
    doc.setTextColor(51, 65, 85);
    y = writeParagraph(doc, step.body, 14, y, 182, 4.5);

    if (step.cmd) {
      doc.setFillColor(15, 23, 42);
      doc.roundedRect(14, y + 0.5, 182, 8.2, 1.5, 1.5, 'F');
      doc.setTextColor(226, 232, 240);
      doc.setFont('courier', 'bold');
      doc.setFontSize(8.2);
      doc.text(step.cmd, 17, y + 5.8);
      y += 12;
    } else {
      y += 2.2;
    }
  }
  addPageFooter(doc);

  // ==================== PAGE 7: MESA REDONDA - SALA DE JUNTAS ====================
  doc.addPage();
  addPageHeader(doc, 'Mesa Redonda - Sala de Juntas', 7);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('7. Mesa Redonda - Sala de Juntas y Director General PiAgent', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  y = writeParagraph(
    doc,
    'Ubicada junto a Conversación, la Sala de Juntas reúne al usuario con múltiples especialistas (Desarrollador Full-Stack, Estratega Comercial, Pentester, Ing. de Prompts y roles propios) bajo el liderazgo del Super Rol Director General PiAgent para planificar proyectos, debatir entregas y consolidar resultados.',
    14,
    33,
    182,
  );

  y += 4;
  const boardroomFeatures = [
    'Gestión completa de proyectos: Crea proyectos en estado «Por realizar», «En curso» o «Ejecutado», define objetivos y selecciona el equipo participante.',
    'Super Rol Director General PiAgent: Actívalo en 1 clic como tu mano derecha ejecutiva para auditar tareas, detectar riesgos, aprobar entregables (VºBº Director) y emitir veredictos consolidados.',
    'Chat multimodal de junta: Adjunta, arrastra o pega imágenes, fotos, PDF, TXT y CSV; crea imágenes, stickers, GIFs o videos MP4 directamente dentro de la reunión; investiga en Internet en vivo (o modo Auto-Web) y dicta por voz.',
    'Código descargable y voces por agente: Todo bloque de código entregado por los roles incluye botones de Copiar y Descargar archivo, y cada agente habla con su propia voz natural realista.',
    'Exportación e Importación completa (.PDF, .MD y .JSON): Desde la cabecera de la Sala de Juntas o desde Perfil -> Respaldo, exporta en PDF corporativo, Markdown o JSON, e importa actas de Mesa Redonda.',
    'Entregables autónomos PDF y .ZIP: Cada intervención de un especialista o del Director incluye descarga directa en PDF («Descargar PDF») y empaquetado automático de proyectos actualizados en .ZIP (incluyendo DOCUMENTACION_PIAGENT.pdf opcional).',
  ];
  for (const feat of boardroomFeatures) {
    y = writeBullet(doc, feat, 14, y, 182, 5.0);
  }

  y += 4;
  doc.setFillColor(241, 245, 249);
  doc.roundedRect(14, y, 182, 30, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('Flujo recomendado en Sala de Juntas', 18, y + 8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.1);
  writeParagraph(
    doc,
    '1) Crea el proyecto y asigna tareas por rol · 2) Activa al Director General PiAgent · 3) Debate con el equipo adjuntando documentos o investigando en la web · 4) Pulsa «Supervisión del Director» para auditar avances · 5) Exporta el resumen ejecutivo y acta en .MD o .JSON.',
    18,
    y + 14.5,
    174,
    4.8,
  );
  addPageFooter(doc);

  // ==================== PAGE 8: MULTI-ROLE CHAT, MULTIMODAL & MARKDOWN ====================
  doc.addPage();
  addPageHeader(doc, 'Chat Multi-Rol y Exportación', 8);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('8. Conversación Multi-Rol (Mesa Grupal), PDF y Proyectos .ZIP', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.6);
  y = writeParagraph(
    doc,
    'Cada sesión en Conversación admite hasta 5 roles independientes. Puedes trabajar en carriles aislados («Solo rol activo» / «Toda la sesión») o activar el modo «Mesa grupal» cuando hay 2 o más roles seleccionados para que las IAs debatan entre ellas y contigo sobre el tema actual en rondas interactivas.',
    14,
    33,
    182,
  );

  y += 5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.text('9. Proyectos .ZIP Autónomos, Documentación PDF y Reportes', 14, y);
  y += 6.5;

  const multimodalItems = [
    'Crear nueva sesión desde el chat: Pulsa «+ Nueva sesión» o elige un rol en «Con rol...» directamente en la barra superior de Conversación (sin depender de botones extra en el encabezado global).',
    'Imágenes, PDF, TXT, CSV y Proyectos .ZIP: Adjunta o arrastra un archivo .zip (hasta 20 MB) en Conversación o Sala de Juntas. PiAgent analiza su árbol de archivos y código fuente, preserva los binarios originales y entrega un .zip actualizado con tus cambios.',
    'Documentación PDF Autónoma: Cualquier respuesta técnica o estratégica incluye el botón «Descargar PDF» para entregar manuales, especificaciones o reportes listos para distribución; además puedes generar el paquete «ZIP + Docs PDF» con DOCUMENTACION_PIAGENT.pdf incluido.',
    'Reporte Corporativo PDF y Exportación de Chat (.pdf / .md): Desde Manual o desde el panel izquierdo de Historial, genera un Reporte Corporativo consolidado con todas las memorias y métricas de desempeño por rol, o exporta cualquier chat en .PDF o .MD.',
  ];
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.3);
  for (const item of multimodalItems) {
    y = writeBullet(doc, item, 14, y, 182, 4.7);
  }
  addPageFooter(doc);

  // ==================== PAGE 9: 3D MEMORY NETWORK & NATURAL VOICES ====================
  doc.addPage();
  addPageHeader(doc, 'Red Neuronal 3D y Voces Naturales', 9);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('10. Red Neuronal 3D de Memoria y Aprendizaje Configurable', 14, 25);

  if (memoryData) {
    doc.addImage(memoryData, 'JPEG', 14, 31, 82, 60);
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.4);
  writeParagraph(
    doc,
    'La vista Memoria incluye ahora un grafo interactivo en Red Neuronal & Telaraña 3D (Three.js) donde el núcleo central conecta categorías, ganglios de roles y neuronas de recuerdos con impulsos sinápticos animados, rotación 3D, zoom y tarjeta de inspección.',
    102,
    34,
    94,
  );
  writeParagraph(
    doc,
    'Desde el Panel de Control puedes elegir el nivel de extracción automática: Aprendizaje agresivo, Aprendizaje selectivo o Desactivado, y seleccionar qué tipos de mensajes analizar.',
    102,
    70,
    94,
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('11. Voces Naturales Independientes por Rol', 14, 108);

  if (voiceData) {
    doc.addImage(voiceData, 'JPEG', 114, 114, 82, 60);
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.4);
  y = writeParagraph(
    doc,
    'Cada rol cuenta con su propia voz natural realista diferenciada (Charon, Fenrir, Puck, Kore, Zephyr y respaldos neuronales del sistema/OpenAI), editable desde la pestaña Roles para distinguir fácilmente quién habla en la Sala de Juntas o Mesa grupal.',
    14,
    117,
    94,
  );
  writeParagraph(
    doc,
    'Pulsa el micrófono para dictado continuo en Español, Inglés, Francés, Portugués, Alemán, Italiano o Japonés con transcripción automática en servidor (/api/pi/transcribe) cuando el navegador no soporta dictado nativo, escribiendo en tiempo real en el cuadro de texto.',
    14,
    y + 4,
    94,
  );
  addPageFooter(doc);

  // ==================== PAGE 10: PROPER SYSTEM UPDATE & AUTO-VERSIONING ====================
  doc.addPage();
  addPageHeader(doc, 'Cómo Actualizar PiAgent y Versionado', 10);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('12. Cómo Actualizar PiAgent Correctamente (Sin Perder Llaves ni Datos)', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.4);
  y = writeParagraph(
    doc,
    `La versión de PiAgent (actualmente ${PIAGENT_DISPLAY_VERSION}) se mantiene sincronizada y persistida de forma estricta entre archivos del proyecto, disco local y navegador sin revertirse a versiones anteriores (para incrementar al publicar una release usa npm run version:bump). Sigue siempre uno de estos tres procedimientos seguros para actualizar sin perder tus API keys, conectores, sesiones ni memoria:`,
    14,
    33,
    182,
  );

  if (desktopIsolationData) {
    doc.addImage(desktopIsolationData, 'JPEG', 14, y + 2, 182, 60);
    y += 67;
  } else {
    y += 4;
  }

  const updateMethods = [
    'Método 1 · Actualización integrada en App Windows (.exe): Abre Perfil -> Actualizaciones, pulsa «Buscar actualizaciones» y luego «Descargar y reiniciar». Tus secretos cifrados en %APPDATA%\\PiAgent (vault.master.bin / vault.key) permanecen intactos.',
    'Método 2 · Instalar nuevo .EXE encima de la versión actual: Ejecuta directamente el nuevo PiAgent Setup X.Y.Z.exe sin desinstalar manualmente ni borrar tu carpeta de datos. Al iniciar, PiAgent adopta tu bóveda, sesiones y APIs previas.',
    'Método 3 · Compilar y actualizar desde código fuente: (1) Opcionalmente descarga respaldo desde Perfil -> Exportar respaldo (.json). (2) Ejecuta «git pull» conservando .env.local. (3) Haz doble clic en «CREAR-INSTALADOR-EXE.bat» (o ejecuta npm run desktop:pack:win). El script actualiza la versión automáticamente y genera el nuevo .exe en release\\.',
  ];
  for (const m of updateMethods) {
    y = writeBullet(doc, m, 14, y, 182, 4.7);
  }

  y += 2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.text('13. Referencia Rápida de Comandos y Atajos', 14, y);
  y += 6;

  const commands = [
    ['@Alias <orden>', 'Invoca y ejecuta herramientas de un servidor MCP desde el chat o junta.'],
    ['/rol <nombre>', 'Asigna o crea al vuelo un rol independiente en la sesión (máx. 5).'],
    ['/memoria <dato>', 'Guarda inmediatamente un dato o preferencia fija en memoria.'],
    ['CREAR-INSTALADOR-EXE.bat', 'Incrementa la versión de PiAgent, compila y crea el nuevo .exe.'],
  ];

  doc.setFontSize(8.9);
  for (const [cmd, desc] of commands) {
    doc.setFillColor(241, 245, 249);
    doc.rect(14, y - 4, 182, 8.8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.text(cmd, 17, y + 1.4);
    doc.setFont('helvetica', 'normal');
    doc.text(desc, 68, y + 1.4);
    y += 10;
  }

  addPageFooter(doc);
  doc.save(`Manual_${PIAGENT_DISPLAY_VERSION.replace(/\s+/g, '_')}.pdf`);
}
