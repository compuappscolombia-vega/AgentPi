import { jsPDF } from 'jspdf';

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
  doc.setFontSize(9);
  doc.text('PI AGENT  ·  MANUAL OFICIAL DE USO Y ARQUITECTURA', 14, 9);
  doc.setFont('helvetica', 'normal');
  doc.text(`${pageTitle}  |  Pág. ${pageNumber}`, 196, 9, { align: 'right' });
}

function writeParagraph(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight = 5.1,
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
  lineHeight = 5.0,
): number {
  const lines = doc.splitTextToSize(`• ${bulletText}`, maxWidth) as string[];
  doc.text(lines, x, y);
  return y + lines.length * lineHeight + 1.5;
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
  doc.rect(0, 0, 210, 98, 'F');

  if (logoData) {
    const logoFormat = logoData.startsWith('data:image/png') ? 'PNG' : 'JPEG';
    doc.addImage(logoData, logoFormat, 14, 20, 44, 44);
  } else {
    doc.setFillColor(37, 99, 235);
    doc.roundedRect(14, 20, 44, 44, 4, 4, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(28);
    doc.text('π', 36, 48, { align: 'center' });
  }

  doc.setTextColor(248, 250, 252);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(25);
  doc.text('Pi Agent', 68, 35);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11.5);
  doc.setTextColor(148, 163, 184);
  doc.text('Manual Oficial de Instrucciones, Seguridad y Parametrización', 68, 45);
  doc.setFontSize(9.2);
  doc.text(
    'Login + Bóvedas Privadas · N-APIs Webservices · Frameo & MCP · Multi-Rol · App Windows (.exe)',
    68,
    55,
  );

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('1. Arquitectura Privada por Usuario y Capacidades', 14, 112);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.8);
  let y = writeParagraph(
    doc,
    'Pi Agent es una plataforma agéntica multi-rol diseñada para operar con privacidad estricta por cuenta. Cualquier visitante puede explorar las vistas, temas y este manual, pero al intentar ejecutar tareas, probar conectores o guardar llaves el sistema redirige automáticamente al inicio de sesión. Cada cuenta nueva inicia limpia y parametriza sus propias API keys, N conectores Webservice, Ollama y servidores MCP (como Frameo o gflow-cli) sin compartir ni heredar credenciales de otros usuarios.',
    14,
    120,
    182,
  );

  y += 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Índice de Contenidos', 14, y);
  y += 6.5;

  const toc = [
    'Página 1 · Arquitectura privada, login obligatorio y visión general de Pi Agent',
    'Página 2 · Anatomía de la interfaz, 9 temas neón (incl. Plata Mate) y logo personalizable',
    'Página 3 · Registro, Bóveda cifrada por usuario (PC DPAPI / AES-256-GCM) y arranque limpio',
    'Página 4 · N-APIs Webservices independientes, Groq, Ollama Local y Proxy Corporativo',
    'Página 5 · Frameo y Servidores MCP privados (OAuth, formularios en español y exportar JSON)',
    'Página 6 · Guía paso a paso: Conectar Google Flow MCP (gflow-cli) en PiAgent PC (.exe)',
    'Página 7 · Carriles Multi-Rol aislados (máx. 5), multimodalidad y exportación Markdown',
    'Página 8 · Memoria de auto-aprendizaje por categorías y voz multilingüe',
    'Página 9 · App de Escritorio Windows (.bat / .exe), respaldo de perfil y comandos',
  ];
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.1);
  for (const item of toc) {
    doc.text(item, 18, y);
    y += 5.4;
  }

  if (workspaceData) {
    doc.addImage(workspaceData, 'JPEG', 14, y + 3, 182, 64);
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Figura 1.1 — Consola adaptativa de Pi Agent con paneles modulares y bordes neón según tema activo.',
      14,
      y + 72,
    );
  }

  // ==================== PAGE 2: INTERFACE ANATOMY & NEON THEMES ====================
  doc.addPage();
  addPageHeader(doc, 'Interfaz y 9 Temas Neón', 2);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('2. Anatomía de la Interfaz, Bordes Neón y 9 Temas', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.8);
  y = writeParagraph(
    doc,
    'La interfaz adapta su color de acento, retícula de lienzo y cabecera según el rol activo, mientras que las tarjetas y botones principales aplican bordes gradient neón con efecto de palpitación suave coherente con los 9 temas visuales disponibles (incluido el tema claro mate Plata Mate).',
    14,
    33,
    182,
  );

  // Vector UI Schematic Diagram
  const diagY = y + 4;
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, diagY, 182, 94, 2, 2, 'FD');

  doc.setFillColor(15, 23, 42);
  doc.rect(14, diagY, 182, 10, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(7.5);
  doc.text(
    'Logo Pi  |  Conversación · Roles · Memoria · Manual · Estudio · Perfil  |  [Nueva sesión]',
    18,
    diagY + 6.5,
  );

  doc.setFillColor(241, 245, 249);
  doc.rect(14, diagY + 10, 40, 84, 'FD');
  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'bold');
  doc.text('Barra Lateral', 17, diagY + 17);
  doc.setFont('helvetica', 'normal');
  doc.text('- Rol y sesión activa', 17, diagY + 24);
  doc.text('- Exportar chat (.md)', 17, diagY + 30);
  doc.text('- Historial aislado', 17, diagY + 36);
  doc.text('- Selector 9 Temas', 17, diagY + 42);
  doc.text('- Acceso a Perfil', 17, diagY + 48);

  doc.setFillColor(255, 255, 255);
  doc.rect(54, diagY + 10, 92, 84, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(37, 99, 235);
  doc.text('Roles (1/5 - 5/5) | Solo rol / Toda sesión', 57, diagY + 17);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(58, diagY + 23, 84, 17, 1.5, 1.5, 'D');
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'normal');
  doc.text('Mensaje + Adjuntos (IMG/PDF/CSV/TXT)', 60, diagY + 30);
  doc.text('+ Selector rápido de Motor / Modelo', 60, diagY + 36);
  doc.roundedRect(58, diagY + 44, 84, 21, 1.5, 1.5, 'D');
  doc.text('Respuesta Pi + Latencia (ms) + Modelo', 60, diagY + 52);
  doc.text('+ Voz / Guardar en memoria', 60, diagY + 58);
  doc.setFillColor(241, 245, 249);
  doc.roundedRect(58, diagY + 70, 84, 18, 1.5, 1.5, 'FD');
  doc.text('Compositor: Adjuntar · Voz · Web · Enviar', 60, diagY + 77);
  doc.text('Exige sesión iniciada para ejecutar', 60, diagY + 83);

  doc.setFillColor(248, 250, 252);
  doc.rect(146, diagY + 10, 50, 84, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('Panel de Control', 149, diagY + 17);
  doc.setFont('helvetica', 'normal');
  doc.text('Control | Ollama | Proxy | Llaves', 149, diagY + 24);
  doc.text('• Bóveda privada por usuario', 149, diagY + 32);
  doc.text('• N-APIs aisladas (sin mezcla)', 149, diagY + 38);
  doc.text('• Sonda Ollama /api/tags', 149, diagY + 44);
  doc.text('• Gráfico latencia (ms)', 149, diagY + 50);
  doc.text('• Voz, idioma y logotipo', 149, diagY + 56);
  doc.text('• Widgets reordenables', 149, diagY + 62);

  y = diagY + 103;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('9 Temas Visuales con Borde Gradient Neón Palpitante', 14, y);
  y += 6.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.2);
  const themesList = [
    'Claro (Cyan) · Oscuro (Azul/Cian Eléctrico) · Plata Mate (Degradado opaco blanco-gris rata-plateado sin brillo excesivo).',
    'Papel Cálido (Ámbar Neón) · Bosque Sereno (Esmeralda) · Ártico Nord (Zafiro Glacial) · Menta Neón (Turquesa).',
    'Aurora Violeta (Púrpura/Fucsia) · Sakura Neón (Rosa/Coral). Logotipo PNG/SVG/JPG personalizable desde Panel de Control.',
  ];
  for (const t of themesList) {
    y = writeBullet(doc, t, 14, y, 182, 4.7);
  }

  // ==================== PAGE 3: LOGIN GATE & PRIVATE USER VAULTS ====================
  doc.addPage();
  addPageHeader(doc, 'Login y Bóveda Privada', 3);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('3. Registro, Login Obligatorio y Bóveda Cifrada por Usuario', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.7);
  y = writeParagraph(
    doc,
    'Pi Agent separa completamente la navegación de la ejecución: sin iniciar sesión puedes recorrer todas las pantallas, cambiar temas y consultar el manual, pero al intentar enviar mensajes, dictar por voz, probar webservices, generar media o ejecutar herramientas MCP, el sistema muestra un aviso y te redirige automáticamente a Perfil.',
    14,
    33,
    182,
  );

  if (loginVaultData) {
    doc.addImage(loginVaultData, 'JPEG', 14, y + 3, 182, 86);
    y += 94;
  } else {
    y += 6;
  }

  const vaultSteps = [
    'Paso 1 — Crea tu cuenta (Local PBKDF2-SHA-256 o Google Cloud): Cada cuenta nueva recibe un identificador aislado (user_<id>) con sesiones, roles, memoria, conectores y MCP vacíos desde cero.',
    'Paso 2 — Abre Panel de Control -> Bóveda de Llaves: Registra tus API keys privadas (GEMINI_API_KEY, GROQ_API_KEY, OPENAI_API_KEY, FRAMEO_API_KEY, etc.). Se cifran con AES-256-GCM en navegador o mediante la bóveda nativa del sistema (DPAPI/Keychain) en escritorio.',
    'Paso 3 — Privacidad estricta: Ninguna llave, token OAuth de MCP ni conector configurado por un usuario se guarda en Firestore ni se expone a otras cuentas o invitados.',
  ];
  for (const step of vaultSteps) {
    y = writeBullet(doc, step, 14, y, 182);
  }

  // ==================== PAGE 4: WEBSERVICES N-APIS, GROQ, OLLAMA & PROXY ====================
  doc.addPage();
  addPageHeader(doc, 'N-APIs, Ollama y Proxy', 4);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('4. Parametrización N-APIs, Groq, Ollama Local y Proxy', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.7);
  y = writeParagraph(
    doc,
    'En la pestaña Proxy & Webservices del Panel de Control puedes parametrizar tantas APIs externas como necesites (OpenAI, Groq, Anthropic, xAI, DeepSeek, Mistral, OpenRouter, LM Studio, OpenWebUI, OneAI o endpoints REST propios). Cada conector guardado conserva su propia URL, modelo, variable de secreto, proxy y cabeceras HTTP sin sobrescribir jamás a los demás.',
    14,
    33,
    182,
  );

  if (webservicesData) {
    doc.addImage(webservicesData, 'JPEG', 14, y + 3, 182, 84);
    y += 92;
  } else {
    y += 6;
  }

  const apiSteps = [
    'Botón «+ Guardar como nuevo conector»: Guarda cada API parametrizada como perfil independiente y cámbiala desde el selector superior del chat sin perder tus configuraciones anteriores.',
    'Selector automático para Groq y OpenAI-Compat: Cuando configuras GROQ_API_KEY o seleccionas Groq en el chat o Panel, Pi consulta el endpoint de modelos y los muestra inmediatamente en el desplegable.',
    'Ollama Local y Proxy Corporativo: Sondea http://localhost:11434/api/tags en tiempo real con indicador de estado y soporta proxies HTTP/HTTPS por conector y cabeceras Bearer personalizadas.',
  ];
  for (const step of apiSteps) {
    y = writeBullet(doc, step, 14, y, 182);
  }

  // ==================== PAGE 5: STUDIO, FRAMEO & PRIVATE MCP SERVERS ====================
  doc.addPage();
  addPageHeader(doc, 'Frameo y Servidores MCP Privados', 5);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('5. Estudio Multimedia, Frameo, gflow-cli y MCP Privados', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.7);
  y = writeParagraph(
    doc,
    'La pestaña Estudio integra generación de imágenes, stickers PNG con recorte, GIFs animados, videos y un Registro MCP completo compatible con Frameo, gflow-cli (Google Flow CLI), servidores HTTP/SSE, Streamable HTTP y STDIO locales. Todas las conexiones MCP y sus sesiones OAuth pertenecen exclusivamente al usuario autenticado que las crea.',
    14,
    33,
    182,
  );

  if (mcpFrameoData) {
    doc.addImage(mcpFrameoData, 'JPEG', 14, y + 3, 182, 84);
    y += 92;
  } else {
    y += 6;
  }

  const mcpItems = [
    'Conexión Frameo y MCP en tu cuenta: Elige una plantilla (o pega un comando/JSON/URL MCP), guarda el servidor en tu perfil privado y autoriza su token OAuth individual si lo requiere.',
    'Modo Formulario y Descripciones en Español: Al seleccionar cualquier herramienta MCP (como list_references o herramientas de gflow-cli), PiAgent traduce las descripciones de la herramienta y parámetros al español y genera un formulario automático junto al editor JSON.',
    'Copiar o Descargar Respuesta JSON: Toda ejecución MCP ofrece botones directos para copiar el resultado al portapapeles o descargarlo en .json, además de importar imágenes/videos a tu Galería.',
  ];
  for (const item of mcpItems) {
    y = writeBullet(doc, item, 14, y, 182);
  }

  // ==================== PAGE 6: GOOGLE FLOW MCP (gflow-cli) EN PC ====================
  doc.addPage();
  addPageHeader(doc, 'Google Flow MCP en PC (.exe)', 6);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('6. Guía Paso a Paso: Conectar Google Flow MCP (gflow-cli) en PC', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.6);
  y = writeParagraph(
    doc,
    'Google Flow (Google Labs) no utiliza una API key convencional: opera mediante la sesión autenticada de tu navegador Chrome a través de ffroliva/gflow-cli. La versión de escritorio PiAgent PC (.exe) detecta automáticamente gflow y uvx instalados en tu perfil de Windows para ejecutarlos vía Stdio o HTTP local.',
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
      body: 'Abre Estudio -> Servidores MCP -> Registrar Servidor MCP y pulsa «Rellenar Stdio (gflow mcp run)» (o elige Tipo: Stdio, Comando: gflow mcp run). No requiere abrir puertos ni dejar una consola abierta.',
    },
    {
      title: 'Paso 4B · Alternativa HTTP Local (gflow serve)',
      body: 'Si prefieres un servicio en segundo plano, ejecuta «gflow serve --host 127.0.0.1 --port 8000» en PowerShell y pulsa «Rellenar HTTP local» (URL: http://127.0.0.1:8000/mcp, Tipo: Streamable HTTP).',
    },
    {
      title: 'Paso 5 · Probar, Guardar y Descargar Respuestas',
      body: 'Pulsa «Probar conexión» para listar las herramientas de Flow, luego «Guardar servidor MCP» (queda privado bajo tu usuario) y ábrelo en el Ejecutor para llenar formularios en español y copiar/descargar resultados .json.',
    },
  ];

  for (const step of gflowSteps) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.2);
    doc.setTextColor(15, 23, 42);
    doc.text(step.title, 14, y);
    y += 5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.2);
    doc.setTextColor(51, 65, 85);
    y = writeParagraph(doc, step.body, 14, y, 182, 4.6);

    if (step.cmd) {
      doc.setFillColor(15, 23, 42);
      doc.roundedRect(14, y + 0.5, 182, 8.5, 1.5, 1.5, 'F');
      doc.setTextColor(226, 232, 240);
      doc.setFont('courier', 'bold');
      doc.setFontSize(8.4);
      doc.text(step.cmd, 17, y + 6);
      y += 12.5;
    } else {
      y += 2.5;
    }
  }

  doc.setFillColor(241, 245, 249);
  doc.roundedRect(14, y + 1, 182, 22, 2, 2, 'F');
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text('Consejo opcional para guardar archivos generados y modo sin gasto:', 18, y + 7.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  writeParagraph(
    doc,
    'Puedes registrar GFLOW_CLI_OUTPUT_DIR en Panel de Control -> Llaves para fijar la carpeta de descargas en tu PC, o usar el comando «gflow mcp run --no-spend» si deseas consultar proyectos sin consumir créditos.',
    18,
    y + 13,
    174,
    4.5,
  );

  // ==================== PAGE 7: MULTI-ROLE, MULTIMODAL & MARKDOWN EXPORT ====================
  doc.addPage();
  addPageHeader(doc, 'Multi-Rol, Multimodal y Exportación', 7);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('7. Sistema Multi-Rol (Máx. 5 Carriles) y Sentimiento', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.8);
  y = writeParagraph(
    doc,
    'Cada sesión admite hasta 5 roles independientes con historial estrictamente aislado por rol. Alterna entre pestañas sin mezclar contexto entre especialistas y filtra la vista entre «Solo rol activo» o «Toda la sesión». Cada mensaje incluye un indicador emocional (Positivo, Analítico, Cercano, Urgente, Crítico o Neutral).',
    14,
    33,
    182,
  );

  y += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('8. Visión Multimodal y Análisis de Documentos', 14, y);
  y += 7;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.8);
  y = writeParagraph(
    doc,
    'Pi Agent inspecciona archivos adjuntos directamente desde el compositor (clip, arrastrar y soltar o pegar capturas):',
    14,
    y,
    182,
  );
  y += 3;

  const multimodalItems = [
    'Imágenes (PNG, JPEG, WebP, GIF): Visión multimodal directa con vista previa ampliable.',
    'Documentos PDF (.pdf): Lectura integral de contenido, tablas y resúmenes técnicos.',
    'Archivos de texto (.txt, .md, logs): Inspección de código, configuraciones o notas.',
    'Hojas CSV (.csv): Detección automática de columnas, conteo de filas y análisis tabular.',
    'Web & Integrar: Navegación web autónoma e integraciones HTTP/REST basadas exclusivamente en documentación proporcionada.',
  ];
  for (const item of multimodalItems) {
    y = writeBullet(doc, item, 14, y, 182);
  }

  y += 5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('9. Exportación de Conversación a Markdown (.md)', 14, y);
  y += 7;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.8);
  y = writeParagraph(
    doc,
    'Desde la barra lateral izquierda («Exportar chat (.md)») puedes descargar cualquier sesión en un documento Markdown estructurado con fecha, rol asignado, historial completo, modelo usado y latencia en milisegundos.',
    14,
    y,
    182,
  );

  // ==================== PAGE 8: MEMORY & VOICE ====================
  doc.addPage();
  addPageHeader(doc, 'Auto-Aprendizaje y Voz', 8);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('10. Memoria de Auto-Aprendizaje por Categorías', 14, 25);

  if (memoryData) {
    doc.addImage(memoryData, 'JPEG', 14, 31, 84, 63);
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.8);
  writeParagraph(
    doc,
    'Pi extrae preferencias, hechos técnicos, proyectos y adaptaciones de tus intercambios dentro de tu cuenta privada, clasificándolos en 5 categorías: Preferencias, Conocimiento, Técnico, Proyectos y Adaptación.',
    104,
    35,
    92,
  );
  writeParagraph(
    doc,
    'En la vista Memoria puedes crear recuerdos manuales, fijarlos con chincheta, filtrarlos por categoría o elegir cuáles respaldar en Cloud Firestore.',
    104,
    74,
    92,
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('11. Interacción por Voz Multilingüe', 14, 110);

  if (voiceData) {
    doc.addImage(voiceData, 'JPEG', 112, 116, 84, 63);
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.8);
  y = writeParagraph(
    doc,
    'Pulsa el micrófono (con sesión iniciada) para dictar en Español, Inglés, Francés, Portugués, Alemán, Italiano o Japonés con transcripción en vivo. Pi responde en el idioma detectado.',
    14,
    120,
    92,
  );
  writeParagraph(
    doc,
    'Desde el Panel de Control puedes activar lectura automática en voz alta, ajustar velocidad (0.8x a 1.45x) y alternar entre envío continuo o revisión previa.',
    14,
    y + 4,
    92,
  );

  // ==================== PAGE 9: DESKTOP INSTALLER, BACKUP & COMMANDS ====================
  doc.addPage();
  addPageHeader(doc, 'Escritorio Windows y Comandos', 9);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('12. App Windows (.exe), Respaldo Completo y Actualización', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  y = writeParagraph(
    doc,
    'En PC puedes ejecutar Pi Agent como aplicación nativa de Electron o compilar el instalador Windows .exe mediante «compilar_piagent_win.bat». Además, incluye un Lector de Modelos Locales (Panel de Control -> Ollama) que escanea automáticamente modelos .gguf descargados en Descargas, Ollama, LM Studio, HuggingFace, GPT4All o carpetas personalizadas para activarlos directamente con llama-server u Ollama sin alterar tus conectores externos. Al exportar tu respaldo JSON desde Perfil -> Portabilidad y Privacidad, se exportan e importan automáticamente tu usuario, sesiones, roles, recuerdos y conectores.',
    14,
    33,
    182,
  );

  if (desktopIsolationData) {
    doc.addImage(desktopIsolationData, 'JPEG', 14, y + 3, 182, 74);
    y += 81;
  } else {
    y += 5;
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.text('13. Referencia Rápida de Comandos y Atajos', 14, y);
  y += 7;

  const commands = [
    ['/rol <nombre>', 'Asigna o crea al vuelo un rol independiente en la sesión (máx. 5).'],
    ['/memoria <dato>', 'Guarda inmediatamente un dato o preferencia fija en memoria.'],
    ['/limpiar', 'Limpia los mensajes de la sesión actual conservando tus ajustes.'],
    ['Enter / Shift+Enter', 'Envía el mensaje inmediatamente / Inserta salto de línea.'],
    ['Exportar chat (.md)', 'Descarga la sesión activa en Markdown con metadata del rol.'],
  ];

  doc.setFontSize(9.2);
  for (const [cmd, desc] of commands) {
    doc.setFillColor(241, 245, 249);
    doc.rect(14, y - 4.2, 182, 9.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.text(cmd, 17, y + 1.5);
    doc.setFont('helvetica', 'normal');
    doc.text(desc, 64, y + 1.5);
    y += 11;
  }

  doc.save('Manual_Agent.pdf');
}
