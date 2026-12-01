import { jsPDF } from 'jspdf';

export const PI_ASSETS = {
  logo: '/assets/aistudio/pi_agent_wordmark_logo_1795737318902_2920f775.jpg',
  wordmarkLogo: '/assets/aistudio/pi_agent_wordmark_logo_1795737318902_2920f775.jpg',
  workspace: '/src/assets/images/pi_workspace_preview_1795728794094.jpg',
  memory: '/src/assets/images/pi_memory_crystal_1795728794112.jpg',
  voice: '/src/assets/images/pi_voice_wave_1795728795383.jpg',
};

async function loadImageAsDataUrl(url: string): Promise<string | null> {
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
  doc.text('PI AGENT  ·  MANUAL OFICIAL DE USO (EDICIÓN ACTUALIZADA)', 14, 9);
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

export async function generatePiManualPdf(): Promise<void> {
  const [logoData, workspaceData, memoryData, voiceData] = await Promise.all([
    loadImageAsDataUrl(PI_ASSETS.wordmarkLogo),
    loadImageAsDataUrl(PI_ASSETS.workspace),
    loadImageAsDataUrl(PI_ASSETS.memory),
    loadImageAsDataUrl(PI_ASSETS.voice),
  ]);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  // ==================== PAGE 1: COVER ====================
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 102, 'F');

  if (logoData) {
    doc.addImage(logoData, 'JPEG', 14, 22, 46, 46);
  } else {
    doc.setFillColor(37, 99, 235);
    doc.roundedRect(14, 22, 46, 46, 4, 4, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(28);
    doc.text('π', 37, 50, { align: 'center' });
  }

  doc.setTextColor(248, 250, 252);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(25);
  doc.text('Pi Agent', 70, 37);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11.5);
  doc.setTextColor(148, 163, 184);
  doc.text('Manual Oficial de Instrucciones, Interfaz y Funciones', 70, 47);
  doc.setFontSize(9.5);
  doc.text(
    'Multi-Rol · Multimodal (Imágenes/PDF/CSV) · Ollama & Proxy · Cloud Firestore Selectivo',
    70,
    57,
  );

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('1. Arquitectura Híbrida y Capacidades del Sistema', 14, 118);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  let y = writeParagraph(
    doc,
    'Pi Agent es un sistema agéntico adaptable diseñado para asumir múltiples roles especializados con precisión técnica, baja latencia y máxima privacidad. Opera bajo una arquitectura híbrida local-first: tus sesiones, roles, recuerdos y archivos adjuntos se guardan al instante en tu navegador (IndexedDB + espejo síncrono) y, si inicias sesión con Google, puedes sincronizar con Cloud Firestore eligiendo qué categorías de memoria mantener con redundancia en la nube.',
    14,
    126,
    182,
  );

  y += 5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.text('Índice de Contenidos', 14, y);
  y += 7;

  const toc = [
    'Página 1 · Arquitectura híbrida e identidad Pi Agent (π)',
    'Página 2 · Anatomía de la interfaz adaptativa por rol y estilos visuales',
    'Página 3 · Multi-rol (máx. 5), análisis multimodal (Imágenes/PDF/TXT/CSV) y exportación .md',
    'Página 4 · Motores IA, Ollama Local, Proxy Corporativo, Webservices y Latencia en Vivo',
    'Página 5 · Memoria de auto-aprendizaje por categorías y comandos de voz multilingües',
    'Página 6 · Estudio Multimedia Universal, Persistencia Cloud Firestore y comandos',
  ];
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.8);
  for (const item of toc) {
    doc.text(item, 18, y);
    y += 6.2;
  }

  if (workspaceData) {
    doc.addImage(workspaceData, 'JPEG', 14, y + 3, 182, 74);
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Figura 1.1 — Consola adaptativa de Pi Agent con paneles modulares y métricas en tiempo real.',
      14,
      y + 82,
    );
  }

  // ==================== PAGE 2: INTERFACE ANATOMY ====================
  doc.addPage();
  addPageHeader(doc, 'Interfaz y Navegación', 2);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('2. Anatomía de la Interfaz y Diseño Adaptativo por Rol', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.8);
  y = writeParagraph(
    doc,
    'La interfaz adapta su color de acento, retícula de lienzo y cabecera según el rol activo, e integra barra lateral de sesiones con exportación Markdown, compositor multimodal y un panel derecho con pestañas para Control, Ollama Local y Proxy/Webservices.',
    14,
    33,
    182,
  );

  // Vector UI Schematic Diagram
  const diagY = y + 4;
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, diagY, 182, 96, 2, 2, 'FD');

  doc.setFillColor(15, 23, 42);
  doc.rect(14, diagY, 182, 10, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(7.5);
  doc.text(
    'Logo Pi  |  Conversación · Roles · Memoria · Manual · Perfil  |  [Nueva sesión]',
    18,
    diagY + 6.5,
  );

  // Left sidebar
  doc.setFillColor(241, 245, 249);
  doc.rect(14, diagY + 10, 40, 86, 'FD');
  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'bold');
  doc.text('Barra Lateral', 17, diagY + 17);
  doc.setFont('helvetica', 'normal');
  doc.text('- Rol activo', 17, diagY + 24);
  doc.text('- Buscar sesiones', 17, diagY + 30);
  doc.text('- Exportar chat (.md)', 17, diagY + 36);
  doc.text('- Historial local/nube', 17, diagY + 42);
  doc.text('- Tema Claro / Oscuro', 17, diagY + 48);

  // Center chat
  doc.setFillColor(255, 255, 255);
  doc.rect(54, diagY + 10, 92, 86, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(37, 99, 235);
  doc.text('Roles (1/5 - 5/5) | Solo rol / Toda sesión', 57, diagY + 17);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(58, diagY + 23, 84, 17, 1.5, 1.5, 'D');
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'normal');
  doc.text('Mensaje + Adjuntos (IMG/PDF/CSV/TXT)', 60, diagY + 30);
  doc.text('+ Indicador emocional', 60, diagY + 36);
  doc.roundedRect(58, diagY + 44, 84, 21, 1.5, 1.5, 'D');
  doc.text('Respuesta Pi + Latencia (ms) + Modelo', 60, diagY + 52);
  doc.text('+ Leer en voz alta / Guardar recuerdo', 60, diagY + 58);
  doc.setFillColor(241, 245, 249);
  doc.roundedRect(58, diagY + 71, 84, 18, 1.5, 1.5, 'FD');
  doc.text('Compositor: Adjuntar archivo · Voz · Enviar', 60, diagY + 78);
  doc.text('Soporte drag & drop y pegado de imágenes', 60, diagY + 84);

  // Right control panel
  doc.setFillColor(248, 250, 252);
  doc.rect(146, diagY + 10, 50, 86, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('Panel de Control', 149, diagY + 17);
  doc.setFont('helvetica', 'normal');
  doc.text('Tabs: Control | Ollama | Proxy', 149, diagY + 24);
  doc.text('• Estado en vivo (10s)', 149, diagY + 32);
  doc.text('• Selector modelo /api/tags', 149, diagY + 38);
  doc.text('• Gráfico latencia (ms)', 149, diagY + 44);
  doc.text('• Razonamiento y memoria', 149, diagY + 50);
  doc.text('• Voz, idioma y notas', 149, diagY + 56);
  doc.text('• Personalizar widgets', 149, diagY + 63);

  y = diagY + 105;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('Estilos Visuales por Rol Asignado', 14, y);
  y += 7;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const stylesList = [
    'Zafiro Universal: Entorno equilibrado limpio para tareas multidisciplinarias.',
    'Plano Técnico (Arquitecto): Retícula de puntos técnicos y acento azul cielo.',
    'Estrategia Ejecutiva (Finanzas): Paleta esmeralda de alta legibilidad tabular.',
    'Taller Políglota (Idiomas): Acento cálido ámbar orientado a conversación natural.',
    'Observatorio Científico (Ciencia): Grilla cartesiana sutil en tono verde azulado.',
    'Estudio Editorial (Redacción): Contraste editorial carmesí enfocado en lectura.',
  ];
  for (const s of stylesList) {
    y = writeBullet(doc, s, 14, y, 182, 4.8);
  }

  // ==================== PAGE 3: MULTI-ROLE, MULTIMODAL & MARKDOWN EXPORT ====================
  doc.addPage();
  addPageHeader(doc, 'Multi-Rol, Multimodal y Exportación', 3);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('3. Sistema Multi-Rol (Máximo 5 Roles) y Sentimiento', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.8);
  y = writeParagraph(
    doc,
    'Cada sesión admite hasta 5 roles independientes con su propio carril e historial aislado. Alterna entre pestañas sin mezclar contexto y revisa la vista "Solo rol activo" o "Toda la sesión". Cada mensaje incluye un indicador emocional (Positivo, Analítico, Cercano, Urgente, Crítico o Neutral).',
    14,
    33,
    182,
  );

  y += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('4. Visión Multimodal y Análisis de Documentos', 14, y);
  y += 7;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.8);
  y = writeParagraph(
    doc,
    'Pi Agent puede leer, inspeccionar e interpretar archivos adjuntos directamente desde el compositor del chat (botón de clip, arrastrar y soltar o pegar capturas):',
    14,
    y,
    182,
  );
  y += 3;

  const multimodalItems = [
    'Imágenes (PNG, JPEG, WebP, GIF): Visión multimodal directa con vista previa ampliable al hacer clic.',
    'Documentos PDF (.pdf): Lectura integral de contenido, tablas y resúmenes técnicos.',
    'Archivos de texto plano (.txt, .md, logs): Inspección completa de fragmentos, notas o código.',
    'Hojas de datos (.csv): Detección de columnas, conteo de filas y análisis tabular inmediato.',
    'Compatibilidad de motores: Soporte multimodal nativo en Gemini y envío adaptativo a modelos Ollama/Webservice compatibles.',
  ];
  for (const item of multimodalItems) {
    y = writeBullet(doc, item, 14, y, 182);
  }

  y += 5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('5. Exportación de Conversación a Markdown (.md)', 14, y);
  y += 7;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.8);
  y = writeParagraph(
    doc,
    'En la barra lateral izquierda encontrarás el botón «Exportar chat (.md)» (también disponible en el menú móvil). Genera automáticamente un archivo Markdown estructurado de la conversación activa que incluye:',
    14,
    y,
    182,
  );
  y += 3;

  const exportItems = [
    'Encabezado con título de la sesión, fecha de exportación y metadata del rol asignado (nombre, dominio, tono e instrucciones).',
    'Historial completo de mensajes con marca temporal, autor (Usuario / Pi Agent), modelo utilizado y latencia en milisegundos.',
    'Referencias de archivos adjuntos y formato limpio listo para Obsidian, Notion, GitHub o documentación técnica.',
  ];
  for (const item of exportItems) {
    y = writeBullet(doc, item, 14, y, 182);
  }

  // ==================== PAGE 4: AI ENGINES, OLLAMA, PROXY & LATENCY ====================
  doc.addPage();
  addPageHeader(doc, 'Motores IA, Ollama y Proxy', 4);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('6. Motores de IA: Gemini, Ollama Local y Webservices', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.8);
  y = writeParagraph(
    doc,
    'Desde el Panel de Control puedes alternar en cualquier momento entre Gemini (nube), Ollama Local (gratis en tu equipo) o Webservices externos compatibles:',
    14,
    33,
    182,
  );
  y += 3;

  const engineItems = [
    'Modo Gratuito vs. API de Pago: En modo gratuito solicita GEMINI_API_KEY o utiliza Ollama Local descargando tu modelo. Con API de pago dispones de mayor cuota conservando toda la persistencia de Pi Agent.',
    'Pestaña Ollama Local: Introduce la URL del endpoint (por defecto http://localhost:11434), prueba la conexión y detecta automáticamente tus modelos locales consultando /api/tags.',
    'Selector Dinámico de Modelos e Indicador en Vivo: El punto de estado junto al motor verifica Ollama cada 10 segundos (verde si responde, rojo si falla, naranja mientras verifica) y te permite cambiar de modelo desde el desplegable.',
    'Autenticación Bearer y Ejemplos: El cliente envía Authorization: Bearer <OLLAMA_API_KEY> cuando defines la variable de entorno, e incluye fragmentos listos en cURL, JavaScript y Python.',
  ];
  for (const item of engineItems) {
    y = writeBullet(doc, item, 14, y, 182);
  }

  y += 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('7. Proxy Corporativo, Webservices y Latencia en Vivo', 14, y);
  y += 7;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.8);
  const proxyItems = [
    'Proxy Corporativo / Entornos Restringidos: Activa un servidor proxy HTTP/HTTPS desde la pestaña Proxy & Webservices para enrutar las peticiones de Ollama y plataformas externas dentro de redes empresariales.',
    'Plataformas Webservice Externas: Conecta LM Studio, OpenWebUI, endpoints OpenAI-Compatible o APIs REST personalizadas con cabeceras de autenticación propias.',
    'Gráfico de Latencia en Tiempo Real (ms): El módulo Motor y Latencia dibuja la curva de latencia promedio de las respuestas del modelo durante tu sesión actual para monitorear rendimiento al instante.',
  ];
  for (const item of proxyItems) {
    y = writeBullet(doc, item, 14, y, 182);
  }

  // ==================== PAGE 5: MEMORY & VOICE ====================
  doc.addPage();
  addPageHeader(doc, 'Auto-Aprendizaje y Voz', 5);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('8. Memoria de Auto-Aprendizaje por Categorías', 14, 25);

  if (memoryData) {
    doc.addImage(memoryData, 'JPEG', 14, 31, 84, 63);
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.8);
  writeParagraph(
    doc,
    'Pi analiza tus intercambios para extraer preferencias, hechos técnicos, proyectos y adaptaciones, clasificándolos en cinco categorías: Preferencias, Conocimiento, Técnico, Proyectos y Adaptación. Cuando detecta un hábito recurrente, refuerza automáticamente ese recuerdo.',
    104,
    35,
    92,
  );
  writeParagraph(
    doc,
    'En la vista Memoria puedes crear recuerdos manuales, fijarlos con chincheta, filtrarlos por categoría o usar el buscador instantáneo.',
    104,
    74,
    92,
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('9. Interacción por Voz y Texto Multilingüe', 14, 110);

  if (voiceData) {
    doc.addImage(voiceData, 'JPEG', 112, 116, 84, 63);
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.8);
  y = writeParagraph(
    doc,
    'Pulsa "Voz" en el compositor para dictar en Español, Inglés, Francés, Portugués, Alemán, Italiano o Japonés con transcripción en tiempo real. Pi detecta el idioma y responde en la misma lengua.',
    14,
    120,
    92,
  );
  writeParagraph(
    doc,
    'Desde el Panel de Control puedes activar la lectura automática en voz alta, ajustar la velocidad de voz (0.8x a 1.45x) y elegir entre envío continuo automático o revisión previa en texto.',
    14,
    y + 4,
    92,
  );

  // ==================== PAGE 6: PROFILE, DATA PERSISTENCE & COMMANDS ====================
  doc.addPage();
  addPageHeader(doc, 'Persistencia, Privacidad y Comandos', 6);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text('10. Perfil, Persistencia de Datos y Redundancia Cloud', 14, 25);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.8);
  y = writeParagraph(
    doc,
    'En la pestaña Perfil puedes trabajar como invitado local, crear perfiles locales cifrados con PBKDF2-SHA-256 o iniciar sesión con Google para activar sincronización automática en Cloud Firestore.',
    14,
    33,
    182,
  );
  y += 3;

  const persistenceItems = [
    'Estudio Multimedia Universal (pestaña Estudio): Genera imágenes, stickers PNG con recorte manual, GIFs animados reales y videos desde cualquier API (Pollinations libre sin clave, One AI, HuggingFace, fal.ai, Replicate, ComfyUI, Automatic1111 o REST JSON personalizado), Taller Manual local y visor integrado de plataformas web sin API o puente ligero Gradio.',
    'Sección Persistencia de Datos: Permite elegir exactamente qué categorías de memoria (Preferencias, Conocimiento, Técnico, Proyectos, Adaptación) deben sincronizarse siempre con Cloud Firestore para asegurar redundancia.',
    'Categorías solo locales: Cualquier categoría desmarcada permanece exclusivamente en tu navegador (IndexedDB + espejo síncrono) sin enviarse a la nube.',
    'Bóveda Cifrada AES-256-GCM y Respaldo JSON: Bloquea todo el espacio de trabajo con contraseña criptográfica local, exporta instantáneas completas en JSON o realiza un borrado definitivo en un clic.',
  ];
  for (const item of persistenceItems) {
    y = writeBullet(doc, item, 14, y, 182);
  }

  y += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('11. Referencia Rápida de Comandos y Atajos', 14, y);
  y += 8;

  const commands = [
    ['/rol <nombre>', 'Asigna o crea al vuelo un rol independiente en la sesión (máx. 5).'],
    ['/memoria <dato>', 'Guarda inmediatamente un dato o preferencia fija en memoria.'],
    ['/limpiar', 'Limpia los mensajes de la sesión actual conservando tus ajustes.'],
    ['Enter / Shift+Enter', 'Envía el mensaje inmediatamente / Inserta salto de línea.'],
    ['Exportar chat (.md)', 'Descarga la sesión activa en Markdown con metadata del rol.'],
  ];

  doc.setFontSize(9.3);
  for (const [cmd, desc] of commands) {
    doc.setFillColor(241, 245, 249);
    doc.rect(14, y - 4.5, 182, 10, 'F');
    doc.setFont('helvetica', 'bold');
    doc.text(cmd, 17, y + 1.5);
    doc.setFont('helvetica', 'normal');
    doc.text(desc, 64, y + 1.5);
    y += 12;
  }

  doc.save('Manual_Agent.pdf');
}
