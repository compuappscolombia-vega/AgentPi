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
  doc.text('AGENT  ·  MANUAL OFICIAL DE USO', 14, 9);
  doc.setFont('helvetica', 'normal');
  doc.text(`${pageTitle}  |  Pág. ${pageNumber}`, 196, 9, { align: 'right' });
}

function writeParagraph(
  doc: jsPDF,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight = 5.2,
): number {
  const lines = doc.splitTextToSize(text, maxWidth) as string[];
  doc.text(lines, x, y);
  return y + lines.length * lineHeight;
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
  doc.rect(0, 0, 210, 105, 'F');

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
  doc.setFontSize(26);
  doc.text('Agent', 70, 38);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(12);
  doc.setTextColor(148, 163, 184);
  doc.text('Manual Oficial de Instrucciones, Interfaz y Funciones', 70, 48);
  doc.setFontSize(10);
  doc.text(
    'Sistema Agéntico Adaptable · Multi-Rol Independiente · Memoria de Auto-Aprendizaje',
    70,
    58,
  );

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('1. Propósito del Sistema Agéntico Agent', 14, 124);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  let y = writeParagraph(
    doc,
    'Agent es un asistente agéntico adaptable diseñado para asumir cualquier rol asignado por el usuario con precisión técnica, consistencia persistente y baja latencia. Toda la información del usuario (sesiones, roles personalizados, configuraciones y memoria) se conserva localmente en el navegador sin depender de Firestore ni bases de datos en la nube.',
    14,
    132,
    182,
  );

  y += 6;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('Índice de Contenidos', 14, y);
  y += 8;

  const toc = [
    'Página 1 · Identidad Agent y arquitectura local',
    'Página 2 · Anatomía de la interfaz adaptable y estilos por rol',
    'Página 3 · Gestión multi-rol (máximo 5 roles independientes) e indicador emocional',
    'Página 4 · Memoria de auto-aprendizaje e interacción fluida por voz y texto',
    'Página 5 · Panel de control personalizable, privacidad AES-256-GCM y comandos',
  ];
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  for (const item of toc) {
    doc.text(item, 18, y);
    y += 7;
  }

  if (workspaceData) {
    doc.addImage(workspaceData, 'JPEG', 14, y + 4, 182, 78);
    doc.setFontSize(8.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      'Figura 1.1 — Consola arquitectónica del Agente Pi con paneles modulares y emblema 3D.',
      14,
      y + 87,
    );
  }

  // ==================== PAGE 2: INTERFACE ANATOMY ====================
  doc.addPage();
  addPageHeader(doc, 'Interfaz y Navegación', 2);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('2. Anatomía de la Interfaz y Diseño Adaptativo por Rol', 14, 26);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  y = writeParagraph(
    doc,
    'La interfaz del Agente Pi cambia su identidad visual (color de acento, retícula de lienzo y cabecera) automáticamente según el rol activo. Esto permite distinguir de un vistazo si estás trabajando con el Arquitecto de Software (Plano Técnico), Estratega Financiero (Estrategia Ejecutiva), Tutor Políglota (Taller Políglota) o cualquier rol personalizado.',
    14,
    34,
    182,
  );

  // Vector UI Schematic Diagram of Pi Interface
  const diagY = y + 4;
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(14, diagY, 182, 92, 2, 2, 'FD');

  // Top bar inside diagram
  doc.setFillColor(15, 23, 42);
  doc.rect(14, diagY, 182, 10, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(7.5);
  doc.text('Agent    |    Conversación · Roles · Memoria · Manual · Perfil    |    [Nueva sesión]', 18, diagY + 6.5);

  // Left sidebar in diagram
  doc.setFillColor(241, 245, 249);
  doc.rect(14, diagY + 10, 38, 82, 'FD');
  doc.setTextColor(51, 65, 85);
  doc.setFont('helvetica', 'bold');
  doc.text('Barra Lateral', 17, diagY + 17);
  doc.setFont('helvetica', 'normal');
  doc.text('- Rol activo', 17, diagY + 24);
  doc.text('- Sesiones locales', 17, diagY + 30);
  doc.text('- Recuerdos y KB', 17, diagY + 36);
  doc.text('- Tema Claro/Oscuro', 17, diagY + 42);

  // Center chat in diagram
  doc.setFillColor(255, 255, 255);
  doc.rect(52, diagY + 10, 96, 82, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(37, 99, 235);
  doc.text('Roles en sesión (1/5 - 5/5)  |  Solo rol / Toda la sesión', 55, diagY + 17);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(56, diagY + 23, 88, 16, 1.5, 1.5, 'D');
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'normal');
  doc.text('Mensaje Usuario + Sentimiento (Positivo / Analítico...)', 58, diagY + 31);
  doc.roundedRect(56, diagY + 43, 88, 22, 1.5, 1.5, 'D');
  doc.text('Respuesta Pi + Latencia (ms) + Acciones Voz/Memoria', 58, diagY + 52);
  doc.setFillColor(241, 245, 249);
  doc.roundedRect(56, diagY + 72, 88, 14, 1.5, 1.5, 'FD');
  doc.text('Compositor: Dictado por voz · Idioma Auto · Enviar', 58, diagY + 80);

  // Right control panel in diagram
  doc.setFillColor(248, 250, 252);
  doc.rect(148, diagY + 10, 48, 82, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('Panel Dinámico', 151, diagY + 17);
  doc.setFont('helvetica', 'normal');
  doc.text('1. Rol y directivas', 151, diagY + 25);
  doc.text('2. Motor y latencia', 151, diagY + 32);
  doc.text('3. Memoria activa', 151, diagY + 39);
  doc.text('4. Voz e idioma', 151, diagY + 46);
  doc.text('5. Directivas fijas', 151, diagY + 53);
  doc.text('(Reordenable)', 151, diagY + 62);

  y = diagY + 102;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text('Estilos Visuales por Rol Asignado', 14, y);
  y += 7;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  const stylesList = [
    '• Zafiro Universal: Entorno equilibrado limpio para tareas multidisciplinarias.',
    '• Plano Técnico (Arquitecto): Retícula de puntos técnicos y acento azul cielo.',
    '• Estrategia Ejecutiva (Finanzas): Paleta esmeralda de alta legibilidad tabular.',
    '• Taller Políglota (Idiomas): Acento cálido ámbar orientado a conversación natural.',
    '• Observatorio Científico (Ciencia): Grilla cartesiana sutil en tono verde azulado.',
    '• Estudio Editorial (Redacción): Contraste editorial carmesí enfocado en lectura.',
  ];
  for (const s of stylesList) {
    doc.text(s, 14, y);
    y += 6;
  }

  // ==================== PAGE 3: MULTI-ROLE & SENTIMENT ====================
  doc.addPage();
  addPageHeader(doc, 'Roles Independientes y Sentimiento', 3);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('3. Sistema Multi-Rol (Máximo 5 Roles por Sesión)', 14, 26);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  y = writeParagraph(
    doc,
    'Dentro de una misma sesión puedes asignar hasta 5 roles independientes. Cada rol mantiene su propio carril de conversación e historial aislado: Pi nunca mezcla instrucciones ni contexto entre roles distintos en la misma sesión.',
    14,
    34,
    182,
  );

  y += 4;
  const roleSteps = [
    'Paso 1 — Cambiar rol en una nueva sesión: Pulsa "Nueva sesión" en la barra superior o elige un rol desde el selector "Nueva sesión con..." o desde el Estudio de Roles.',
    'Paso 2 — Añadir roles a la sesión actual: Usa el selector "+ Añadir rol (X/5)" o escribe cualquier rol personalizado en la barra superior del chat.',
    'Paso 3 — Alternar sin mezclar contexto: Haz clic en cualquiera de las pestañas de rol activas en la sesión. Por defecto ves "Solo rol activo", o puedes pulsar "Toda la sesión" para revisar el flujo completo etiquetado por rol.',
    'Paso 4 — Límite estricto de 5 roles: Al alcanzar 5/5 roles, Pi protege la claridad evitando un sexto rol hasta que retires uno (×) o abras una nueva sesión.',
  ];
  for (const step of roleSteps) {
    y = writeParagraph(doc, step, 14, y, 182) + 3;
  }

  y += 5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('4. Indicador Visual de Sentimiento en el Chat', 14, y);
  y += 8;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  y = writeParagraph(
    doc,
    'Cada entrada del usuario y cada respuesta de Pi muestran un indicador emocional compuesto por ícono, etiqueta textual y un matiz sutil en el borde del mensaje para una lectura rápida y accesible:',
    14,
    y,
    182,
  );
  y += 4;

  const sentiments = [
    'Positivo (Verde esmeralda): Entusiasmo, agradecimiento, avance o logro.',
    'Analítico (Azul cielo): Estructura lógica, código, métricas o análisis técnico.',
    'Cercano (Verde azulado): Tono comprensivo, empático o de acompañamiento.',
    'Urgente (Ámbar): Prioridad alta, advertencias, plazos o alertas.',
    'Crítico (Carmesí): Desacuerdo, frustración o reporte de fallas.',
    'Neutral (Pizarra): Tono informativo equilibrado.',
  ];
  for (const item of sentiments) {
    doc.text(`• ${item}`, 16, y);
    y += 6.5;
  }

  // ==================== PAGE 4: SELF-LEARNING MEMORY & VOICE ====================
  doc.addPage();
  addPageHeader(doc, 'Auto-Aprendizaje y Voz', 4);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('5. Memoria de Auto-Aprendizaje Local', 14, 26);

  if (memoryData) {
    doc.addImage(memoryData, 'JPEG', 14, 32, 84, 63);
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  writeParagraph(
    doc,
    'Pi aprende de forma continua a partir de tus interacciones. Tras cada intercambio, identifica automáticamente preferencias de formato, proyectos en curso y adaptaciones solicitadas, guardándolas en IndexedDB local. Si un patrón se repite, Pi refuerza ese recuerdo aumentando su prioridad y frecuencia de uso.',
    104,
    36,
    92,
  );

  writeParagraph(
    doc,
    'Antes de cada respuesta, el motor local selecciona únicamente los recuerdos más relevantes en menos de 2 ms para mantener mínima latencia y cero costos de nube.',
    104,
    76,
    92,
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('6. Interacción Fluida por Voz y Texto Multilingüe', 14, 112);

  if (voiceData) {
    doc.addImage(voiceData, 'JPEG', 112, 118, 84, 63);
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  y = writeParagraph(
    doc,
    'Pulsa el botón "Voz" en el compositor para dictar en Español, Inglés, Francés, Portugués, Alemán, Italiano o Japonés con transcripción en vivo. Pi detecta automáticamente el idioma y responde en la misma lengua.',
    14,
    122,
    92,
  );
  writeParagraph(
    doc,
    'En el Panel de Control puedes activar la lectura automática en voz alta, ajustar la velocidad de habla (0.8x a 1.45x) o elegir entre envío inmediato tras hablar y revisión previa en el cuadro de texto.',
    14,
    y + 4,
    92,
  );

  // ==================== PAGE 5: PRIVACY, CONSISTENCY & COMMANDS ====================
  doc.addPage();
  addPageHeader(doc, 'Privacidad y Comandos', 5);

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text('7. Consistencia, Privacidad Local y Respaldo', 14, 26);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  y = writeParagraph(
    doc,
    'Pi garantiza consistencia permanente de tus chats, roles asignados y configuración del panel mediante doble respaldo local (IndexedDB + espejo síncrono de seguridad). No utiliza Firestore ni servidores de almacenamiento externos.',
    14,
    34,
    182,
  );
  y += 4;
  y = writeParagraph(
    doc,
    'En la pestaña Privacidad puedes cifrar toda tu bóveda local con contraseña AES-256-GCM directamente en tu navegador, exportar respaldos portátiles en JSON o ejecutar un borrado local definitivo en un clic.',
    14,
    y,
    182,
  );

  y += 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('8. Referencia Rápida de Comandos y Atajos', 14, y);
  y += 8;

  const commands = [
    ['/rol <nombre>', 'Asigna o crea al vuelo un rol independiente en la sesión (máx. 5).'],
    ['/memoria <dato>', 'Guarda inmediatamente un dato o preferencia fija en memoria local.'],
    ['/limpiar', 'Limpia los mensajes de la sesión actual conservando tus configuraciones.'],
    ['Enter / Shift+Enter', 'Envía el mensaje inmediatamente / Inserta salto de línea.'],
  ];

  doc.setFontSize(9.5);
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
