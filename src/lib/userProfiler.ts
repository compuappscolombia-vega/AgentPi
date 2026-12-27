import type {
  AgentRole,
  BoardroomProject,
  ConversationSession,
  MemoryItem,
  PiControlConfig,
  UserProfile,
} from '../types/pi';

export interface InferredUserProfile {
  principalName: string;
  confidencePct: number;
  personality: string;
  vocalFluency: string;
  profession: string;
  workingStyle: string;
  topSkills: string[];
  activeProjects: string[];
  totalUserMessages: number;
  masterPrompt: string;
}

export function buildInferredUserProfile(params: {
  memories: MemoryItem[];
  sessions: ConversationSession[];
  roles: AgentRole[];
  boardroomProjects?: BoardroomProject[];
  config?: PiControlConfig;
  activeUser?: UserProfile | null;
}): InferredUserProfile {
  const { memories, sessions, roles, boardroomProjects = [], config, activeUser } = params;

  const userMessages = sessions.flatMap((s) =>
    s.messages.filter((m) => m.role === 'user' && m.content.trim()),
  );
  const voiceMessages = userMessages.filter((m) => m.inputMode === 'voice');
  const combinedText = [
    ...userMessages.map((m) => m.content),
    ...memories.map((m) => m.content),
    config?.userNotes || '',
  ]
    .join(' \n ')
    .toLowerCase();

  const avgWords =
    userMessages.length > 0
      ? userMessages.reduce((acc, m) => acc + m.content.split(/\s+/).filter(Boolean).length, 0) /
        userMessages.length
      : 0;

  // Infer skills from actual signals
  const skillMatchers: Array<[string, RegExp]> = [
    ['Arquitectura de Software', /arquitect|fullstack|full-stack|microservicio|api|backend|frontend/i],
    ['Inteligencia Artificial y Agentes', /ia|ai|agente|llm|gemini|ollama|mcp|prompt|red neuronal/i],
    ['Ciberseguridad', /seguridad|pentest|exploit|cifrad|b[oó]veda|auth|auditor|cu[aá]ntic/i],
    ['Automatización y CLI', /cli|automatiz|script|zip|github|deploy|compil/i],
    ['Producción Multimedia', /video|imagen|audio|voz|tts|render|cine|studio/i],
    ['Dirección Estratégica', /ceo|director|estrategia|negocio|comercial|roi|compa[nñ][ií]a/i],
  ];
  const topSkills = skillMatchers
    .filter(([, rx]) => rx.test(combinedText))
    .map(([label]) => label);
  if (topSkills.length === 0) {
    topSkills.push('Dirección de proyectos tecnológicos', 'Integración de herramientas IA');
  }

  // Infer personality & working style
  const direct = /r[aá]pid|directo|no alteres|sin perder|de inmediato|solo enf[oó]cate/i.test(combinedText);
  const perfectionist = /natural|hiperreal|persistencia|consistencia|100%|segur/i.test(combinedText);
  const personality =
    direct && perfectionist
      ? 'Ejecutivo, exigente con la calidad, pragmático y orientado a resultados verificables.'
      : direct
        ? 'Directo, decidido, ágil y enfocado en ejecución práctica.'
        : 'Analítico, estratégico y enfocado en mejora continua.';

  const vocalFluency =
    voiceMessages.length >= 3 || avgWords >= 22
      ? 'Fluida y expresiva; dicta instrucciones complejas con claridad conversacional y busca naturalidad acústica.'
      : 'Concisa y técnica; prioriza precisión y respuestas directas.';

  const profession = /ceo|diego\s*monroy|compuapps/i.test(combinedText) || activeUser?.name?.toLowerCase().includes('diego')
    ? 'CEO y Director General Tecnológico (CompuApps SecureDev)'
    : 'Líder de Producto e Ingeniería de Sistemas IA';

  const workingStyle =
    config?.reasoningMode === 'deep'
      ? 'Profundo, estructurado y orientado a verificación exhaustiva.'
      : 'Ágil, iterativo y con preservación estricta de la lógica funcional existente.';

  const activeProjects = boardroomProjects
    .slice(0, 6)
    .map((p) => p.name)
    .filter(Boolean);

  const signalPoints =
    Math.min(40, userMessages.length * 4) +
    Math.min(35, memories.length * 3) +
    Math.min(15, roles.length * 2) +
    Math.min(10, boardroomProjects.length * 5);
  const confidencePct = Math.min(98, Math.max(25, signalPoints));

  const principalName =
    config?.authorizedPrincipals?.[0] || activeUser?.name || 'Director General CEO DiegoM';

  const masterPrompt = [
    `# PROMPT MAESTRO DE PERFIL — ${principalName}`,
    `_Nivel de confianza del perfilado: ${confidencePct}% (${userMessages.length} mensajes · ${memories.length} memorias analizadas)_`,
    '',
    '## Identidad y Autoridad',
    `- **Titular:** ${principalName}`,
    `- **Profesión / Rol:** ${profession}`,
    `- **Titulares autorizados:** ${(config?.authorizedPrincipals || ['Director General CEO DiegoM', 'Diego Monroy']).join(', ')}`,
    '',
    '## Personalidad y Comunicación',
    `- **Personalidad:** ${personality}`,
    `- **Fluidez vocal:** ${vocalFluency}`,
    `- **Estilo de trabajo:** ${workingStyle}`,
    `- **Preferencias acústicas:** velocidad ${config?.voiceRate?.toFixed(2) || '1.05'}x · tono ${(config?.voicePitch ?? 1.0).toFixed(2)}`,
    '',
    '## Habilidades y Enfoques Dominantes',
    ...topSkills.map((s) => `- ${s}`),
    '',
    ...(activeProjects.length > 0
      ? ['## Proyectos Activos en Memoria', ...activeProjects.map((p) => `- ${p}`), '']
      : []),
    '## Reglas de Obediencia y Continuidad',
    '- Reconoce y prioriza instrucciones del titular autorizado.',
    '- Conserva persistencia, seguridad y compatibilidad con todo trabajo previo antes de añadir cambios.',
    '- Si detectas errores o riesgos (en código, repositorios o cámara), informa de inmediato con claridad y soluciones accionables.',
    '- Investiga tecnologías nuevas que aporten valor directo a la compañía y regístralas en memoria.',
  ].join('\n');

  return {
    principalName,
    confidencePct,
    personality,
    vocalFluency,
    profession,
    workingStyle,
    topSkills,
    activeProjects,
    totalUserMessages: userMessages.length,
    masterPrompt,
  };
}
