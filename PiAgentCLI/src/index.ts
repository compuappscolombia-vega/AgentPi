#!/usr/bin/env node
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { CliAgentRunner } from './agentLoop.ts';
import {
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
  const promptParts: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--email' && args[i + 1]) {
      emailOpt = args[++i];
    } else if (a === '--cwd' && args[i + 1]) {
      process.chdir(path.resolve(args[++i]));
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

  const runPrompt = async (text: string): Promise<boolean> => {
    activeSpinner = createSpinner('Pensando...');
    try {
      const reply = await runner.runUserTurn(text);
      activeSpinner.stop();
      activeSpinner = null;
      printAssistantReply(reply);
      return true;
    } catch (err) {
      activeSpinner?.stop();
      activeSpinner = null;
      printAgentError(err instanceof Error ? err.message : String(err));
      return false;
    }
  };

  const initialPrompt = promptParts.join(' ').trim();
  if (initialPrompt) {
    const ok = await runPrompt(initialPrompt);
    if (!process.stdin.isTTY) {
      process.exit(ok ? 0 : 1);
    }
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: Boolean(process.stdin.isTTY),
  });

  rl.on('SIGINT', () => {
    activeSpinner?.stop();
    console.log('\n\x1b[90mSesión de PiAgentCLI finalizada.\x1b[0m\n');
    rl.close();
    process.exit(0);
  });

  try {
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

      await runPrompt(trimmed);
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
