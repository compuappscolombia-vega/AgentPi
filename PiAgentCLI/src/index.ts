#!/usr/bin/env node
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { CliAgentRunner, isModelOrProviderError } from './agentLoop.ts';
import {
  formatConfigSummary,
  interactiveAddWebservice,
  interactiveConfigMenu,
  interactiveDeleteWebservice,
  interactiveEditWebservice,
  interactiveManageMemories,
  interactiveManageProxy,
  interactiveManageSecrets,
  interactiveRecoveryOnModelError,
  interactiveSwitchModel,
  interactiveSwitchRole,
  interactiveSwitchWebservice,
  matchLocalConfigIntent,
  printCliHelp,
} from './modelManager.ts';
import type { AiProvider, WebservicePlatform } from './types.ts';
import {
  ANSI,
  configureConsoleUtf8,
  createSpinner,
  pauseBeforeExit,
  printAgentError,
  printAssistantReply,
  printCliSessionHeader,
  printPiLogo,
  printToolStep,
} from './ui.ts';
import { authenticateWithDesktopVault } from './vaultBridge.ts';

configureConsoleUtf8();

function loadOptionalEnvForCwd(): void {
  const envFile = path.resolve(process.cwd(), '.env');
  const localEnvFile = path.resolve(process.cwd(), '.env.local');
  if (fs.existsSync(envFile)) dotenv.config({ path: envFile });
  if (fs.existsSync(localEnvFile)) dotenv.config({ path: localEnvFile, override: true });
}

function isNaturalExitPhrase(input: string): boolean {
  const clean = input.trim().toLowerCase();
  return (
    clean === 'salir' ||
    clean === 'exit' ||
    clean === 'quit' ||
    clean === 'adiós' ||
    clean === 'adios' ||
    clean === 'chao' ||
    clean === 'cerrar'
  );
}

process.on('uncaughtException', async (err) => {
  printAgentError(err instanceof Error ? err.message : String(err));
  await pauseBeforeExit();
  process.exit(1);
});

process.on('unhandledRejection', async (reason) => {
  printAgentError(reason instanceof Error ? reason.message : String(reason));
  await pauseBeforeExit();
  process.exit(1);
});

async function main(): Promise<void> {
  loadOptionalEnvForCwd();
  if (process.stdin.isTTY || process.stdout.isTTY) {
    printPiLogo();
  }

  const args = process.argv.slice(2);
  let emailOpt: string | undefined;
  let modelOpt: string | undefined;
  let providerOpt: string | undefined;
  let connectorOpt: string | undefined;
  const promptParts: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--email' && args[i + 1]) {
      emailOpt = args[++i];
    } else if (a === '--cwd' && args[i + 1]) {
      process.chdir(path.resolve(args[++i]));
    } else if (a === '--model' && args[i + 1]) {
      modelOpt = args[++i];
    } else if (a === '--provider' && args[i + 1]) {
      providerOpt = args[++i].toLowerCase();
    } else if (a === '--connector' && args[i + 1]) {
      connectorOpt = args[++i];
    } else {
      promptParts.push(a);
    }
  }

  let session;
  try {
    session = await authenticateWithDesktopVault({ email: emailOpt });
  } catch (err) {
    printAgentError(err instanceof Error ? err.message : String(err));
    await pauseBeforeExit();
    process.exit(1);
  }

  // Apply optional startup provider/connector/model overrides
  if (connectorOpt) {
    const q = connectorOpt.trim().toLowerCase();
    const saved = (session.config.savedConnectors || []).find(
      (c) => c.id.toLowerCase() === q || c.name.toLowerCase().includes(q),
    );
    if (saved) {
      session.updateActiveProviderInSession({
        aiProvider: 'webservice',
        activeSavedConnectorId: saved.id,
        webservicePlatform: saved.platform,
        webserviceUrl: saved.baseUrl,
        webserviceModel: saved.model,
        webserviceSecretEnvVar: saved.secretEnvVar,
        webserviceCustomPath: saved.customPath || '',
      });
    } else {
      console.log(
        `${ANSI.yellow}Aviso: no se encontró el conector "${connectorOpt}". Se usará la configuración actual.${ANSI.reset}`,
      );
    }
  }

  if (providerOpt) {
    if (
      providerOpt === 'gemini' ||
      providerOpt === 'oneai' ||
      providerOpt === 'webservice' ||
      providerOpt === 'ollama'
    ) {
      session.updateActiveProviderInSession({
        aiProvider: providerOpt as AiProvider,
        activeSavedConnectorId: '',
      });
    } else if (
      providerOpt === 'openai-compat' ||
      providerOpt === 'anthropic' ||
      providerOpt === 'lmstudio' ||
      providerOpt === 'openwebui' ||
      providerOpt === 'custom-rest'
    ) {
      session.updateActiveProviderInSession({
        aiProvider: 'webservice',
        activeSavedConnectorId: '',
        webservicePlatform: providerOpt as WebservicePlatform,
      });
    }
  }

  if (modelOpt) {
    session.setActiveModelInSession(modelOpt);
  }

  const cwd = process.cwd();
  let activeSpinner: ReturnType<typeof createSpinner> | null = null;

  const runner = new CliAgentRunner({
    session,
    cwd,
    onToolEvent: (label) => {
      activeSpinner?.stop();
      printToolStep(label);
      activeSpinner = createSpinner('Procesando...');
    },
  });

  printCliSessionHeader(session, runner.getProviderLabel(), cwd);
  console.log(
    `${ANSI.dim}Tip: escribe "ayuda", "memorias", "cambiar modelo", "cambiar webservice" o "config" en cualquier momento.${ANSI.reset}\n`,
  );

  const runPrompt = async (
    text: string,
    rl?: readline.Interface,
  ): Promise<boolean> => {
    let pending = text;
    while (true) {
      activeSpinner = createSpinner('Pensando...');
      try {
        const reply = await runner.runUserTurn(pending);
        activeSpinner.stop();
        activeSpinner = null;
        printAssistantReply(reply);
        return true;
      } catch (err) {
        activeSpinner?.stop();
        activeSpinner = null;
        const msg = err instanceof Error ? err.message : String(err);
        printAgentError(msg);

        if (rl && process.stdin.isTTY && isModelOrProviderError(err)) {
          const action = await interactiveRecoveryOnModelError(session, rl, msg);
          printMotorUpdated();
          if (action === 'retry') {
            continue;
          }
        }
        return false;
      }
    }
  };

  const printMotorUpdated = (): void => {
    console.log(
      `${ANSI.gray}Motor actual:${ANSI.reset} ${ANSI.brightCyan}${runner.getProviderLabel()}${ANSI.reset} · ${ANSI.cyan}${session.activeRole.title}${ANSI.reset}`,
    );
  };

  const initialPrompt = promptParts.join(' ').trim();
  if (initialPrompt && !process.stdin.isTTY) {
    const ok = await runPrompt(initialPrompt);
    process.exit(ok ? 0 : 1);
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: Boolean(process.stdin.isTTY),
    crlfDelay: Infinity,
  });

  rl.on('SIGINT', () => {
    activeSpinner?.stop();
    console.log('\n\x1b[90mSesión de PiAgentCLI finalizada.\x1b[0m\n');
    rl.close();
    process.exit(0);
  });

  const handleLocalIntent = async (input: string): Promise<boolean> => {
    const intent = matchLocalConfigIntent(input);
    if (!intent) return false;

    switch (intent.kind) {
      case 'status':
        console.log(`\n${formatConfigSummary(session)}\n`);
        return true;
      case 'models':
        await interactiveSwitchModel(session, rl);
        printMotorUpdated();
        return true;
      case 'set_model':
        session.setActiveModelInSession(intent.model);
        console.log(
          `\n${ANSI.green}✓ Modelo cambiado y guardado:${ANSI.reset} ${ANSI.bold}${intent.model}${ANSI.reset}`,
        );
        printMotorUpdated();
        console.log('');
        return true;
      case 'switch_provider':
        await interactiveSwitchWebservice(session, rl);
        printMotorUpdated();
        return true;
      case 'add_webservice':
        await interactiveAddWebservice(session, rl);
        printMotorUpdated();
        return true;
      case 'edit_webservice':
        await interactiveEditWebservice(session, rl);
        printMotorUpdated();
        return true;
      case 'delete_webservice':
        await interactiveDeleteWebservice(session, rl);
        printMotorUpdated();
        return true;
      case 'secrets':
        await interactiveManageSecrets(session, rl);
        return true;
      case 'proxy':
        await interactiveManageProxy(session, rl);
        printMotorUpdated();
        return true;
      case 'roles':
        await interactiveSwitchRole(session, rl);
        printMotorUpdated();
        return true;
      case 'menu':
        await interactiveConfigMenu(session, rl);
        printMotorUpdated();
        return true;
      case 'memories':
        await interactiveManageMemories(session, rl);
        return true;
      case 'help':
        printCliHelp();
        return true;
    }
  };

  try {
    if (initialPrompt) {
      await runPrompt(initialPrompt, rl);
    }

    while (true) {
      let line = '';
      try {
        line = await rl.question('\x1b[32mTú ›\x1b[0m ');
      } catch {
        break;
      }

      const trimmed = line.trim();
      if (!trimmed) continue;

      if (isNaturalExitPhrase(trimmed)) {
        console.log(
          '\x1b[90mHasta pronto. Tu bóveda y sesión quedaron cerradas de forma segura.\x1b[0m\n',
        );
        break;
      }

      const handledLocally = await handleLocalIntent(trimmed);
      if (handledLocally) continue;

      await runPrompt(trimmed, rl);
    }
  } finally {
    rl.close();
  }
}

main().catch(async (err) => {
  printAgentError(err instanceof Error ? err.message : String(err));
  await pauseBeforeExit();
  process.exit(1);
});
