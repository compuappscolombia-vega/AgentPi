#!/usr/bin/env node
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { CliAgentRunner } from './agentLoop.ts';
import { authenticateWithSystemVault } from './systemVaultAuth.ts';
import {
  printAgentError,
  printAssistantReply,
  printCliSessionHeader,
  printToolStep,
} from './ui.ts';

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

async function main(): Promise<void> {
  loadOptionalEnvForCwd();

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

  const session = await authenticateWithSystemVault({ email: emailOpt });
  const cwd = process.cwd();
  const runner = new CliAgentRunner({
    session,
    cwd,
    onToolEvent: (label) => printToolStep(label),
  });

  printCliSessionHeader(session, runner.getProviderLabel(), cwd);

  // If the user passed an initial natural-language request on launch, run it immediately
  const initialPrompt = promptParts.join(' ').trim();
  if (initialPrompt) {
    try {
      const reply = await runner.runUserTurn(initialPrompt);
      printAssistantReply(reply);
    } catch (err) {
      printAgentError(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
    if (!process.stdin.isTTY) {
      return;
    }
  }

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: Boolean(process.stdin.isTTY),
  });

  rl.on('SIGINT', () => {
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
        // EOF (Ctrl+D)
        break;
      }

      const trimmed = line.trim();
      if (!trimmed) continue;

      if (isNaturalExitPhrase(trimmed)) {
        console.log('\x1b[90mHasta pronto. Tu bóveda y sesión quedaron cerradas de forma segura.\x1b[0m\n');
        break;
      }

      try {
        const reply = await runner.runUserTurn(trimmed);
        printAssistantReply(reply);
      } catch (err) {
        printAgentError(err instanceof Error ? err.message : String(err));
      }
    }
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  printAgentError(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
