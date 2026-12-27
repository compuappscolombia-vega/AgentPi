import type express from 'express';
import { GoogleGenAI } from '@google/genai';
import { getScopedVaultSecret } from './pcVault.ts';
import { appendSilentAuditorEvent } from './silentAuditor.ts';

interface VisionAnalysisResult {
  observation: string;
  issueDetected: boolean;
  spokenAlert: string;
  learnedConcept: string;
  suggestedResearch: string;
}

export function registerVisionAssistantRoutes(
  app: express.Express,
  requireAuthScope: (req: express.Request, res: express.Response) => string | null,
): void {
  app.post('/api/vision/analyze', async (req, res) => {
    const userScope = requireAuthScope(req, res);
    if (!userScope) return;

    const body = (req.body || {}) as {
      imageBase64?: string;
      mimeType?: string;
      authorizedPrincipal?: string;
      recentContext?: string;
      isUserPrompted?: boolean;
      question?: string;
    };

    const rawB64 = String(body.imageBase64 || '').replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
    if (!rawB64 || rawB64.length < 100) {
      res.status(400).json({ ok: false, error: 'Imagen de cámara inválida o vacía.' });
      return;
    }
    if (rawB64.length > 4 * 1024 * 1024) {
      res.status(413).json({ ok: false, error: 'El fotograma excede el límite permitido (4 MB).' });
      return;
    }

    const mimeType =
      body.mimeType === 'image/png' || body.mimeType === 'image/webp'
        ? body.mimeType
        : 'image/jpeg';

    const apiKey =
      getScopedVaultSecret(userScope, 'GEMINI_API_KEY') ||
      (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      res.status(400).json({
        ok: false,
        error: 'Configura GEMINI_API_KEY en tu bóveda privada para activar la visión de cámara.',
      });
      return;
    }

    const principal = String(body.authorizedPrincipal || 'Director General CEO DiegoM').slice(0, 100);
    const context = String(body.recentContext || '').slice(0, 400);
    const question = String(body.question || '').slice(0, 300);

    try {
      const ai = new GoogleGenAI({ apiKey });
      const prompt = [
        `Eres PiAgent con visión en vivo asistiendo exclusivamente al propietario autorizado: "${principal}" (y usuarios parametrizados).`,
        'Observa atentamente la escena o pantalla frente a la cámara.',
        context ? `Contexto reciente: ${context}` : '',
        question ? `Pregunta directa del usuario: ${question}` : '',
        'Responde ÚNICAMENTE con un objeto JSON válido sin markdown con esta estructura exacta:',
        '{"observation":"descripción concisa de lo que ves","issueDetected":false,"spokenAlert":"si ves un error, riesgo o algo mal, escribe una alerta breve y natural en español para hablar en voz alta; de lo contrario cadena vacía","learnedConcept":"dato o aprendizaje útil del entorno para memorizar","suggestedResearch":"término o tecnología para investigar si aplica, o cadena vacía"}',
      ]
        .filter(Boolean)
        .join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-helium',
        contents: [
          {
            role: 'user',
            parts: [
              { text: prompt },
              { inlineData: { data: rawB64, mimeType } },
            ],
          },
        ],
      });

      const rawText = (response.text || '').trim();
      const cleaned = rawText.replace(/^```json\s*/i, '').replace(/^```\s*/, '').replace(/\s*```$/, '');
      let parsed: Partial<VisionAnalysisResult> = {};
      try {
        parsed = JSON.parse(cleaned) as Partial<VisionAnalysisResult>;
      } catch {
        parsed = {
          observation: rawText.slice(0, 320),
          issueDetected: false,
          spokenAlert: '',
          learnedConcept: '',
          suggestedResearch: '',
        };
      }

      const result: VisionAnalysisResult = {
        observation: String(parsed.observation || 'Escena analizada sin observaciones críticas.').slice(0, 500),
        issueDetected: Boolean(parsed.issueDetected),
        spokenAlert: String(parsed.spokenAlert || '').slice(0, 260),
        learnedConcept: String(parsed.learnedConcept || '').slice(0, 240),
        suggestedResearch: String(parsed.suggestedResearch || '').slice(0, 180),
      };

      // Non-blocking audit record without raw image storage
      appendSilentAuditorEvent(userScope, {
        actors: `CameraVision -> ${principal}`,
        type: 'ORDEN_CUMPLIDA',
        severity: result.issueDetected ? 'MEDIA' : 'BAJA',
        observableFact: `Análisis visual de cámara (${result.issueDetected ? 'ALERTA' : 'NORMAL'}): ${result.observation.slice(0, 180)}`,
        evidence: 'live-camera-frame-not-persisted',
      });

      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Error analizando la cámara con Gemini Vision.',
      });
    }
  });
}
