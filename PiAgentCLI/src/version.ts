import fs from 'node:fs';
import path from 'node:path';

declare const __PIAGENT_CLI_VERSION__: string | undefined;

function readFallbackPackageVersion(): string {
  const candidates = [
    path.resolve(process.cwd(), 'package.json'),
    path.resolve(process.cwd(), 'PiAgentCLI', 'package.json'),
  ];
  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const pkg = JSON.parse(fs.readFileSync(candidate, 'utf8')) as {
        name?: string;
        version?: string;
      };
      if (pkg?.name === 'piagent-cli' && pkg.version?.trim()) {
        return pkg.version.trim();
      }
    } catch {
      // ignore read errors
    }
  }
  return '1.0.0';
}

export const PIAGENT_CLI_VERSION: string =
  typeof __PIAGENT_CLI_VERSION__ === 'string' && __PIAGENT_CLI_VERSION__.trim()
    ? __PIAGENT_CLI_VERSION__.trim()
    : readFallbackPackageVersion();
