import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');

const child = spawn(electronBinary, ['.'], {
  stdio: 'inherit',
  env: {
    ...process.env,
    PIAGENT_DESKTOP_MODE: 'dev',
  },
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
