import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const releaseDir = path.join(rootDir, 'release');
const assetsDir = path.join(rootDir, 'assets');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));

if (process.platform !== 'win32') {
  console.log(
    '[PiAgentCLI] Compilador de instalador .exe omitido (solo Windows). Binario POSIX generado en release/piagent.',
  );
  process.exit(0);
}

const cliExePath = path.join(releaseDir, 'PiAgentCLI.exe');
const iconIcoPath = path.join(assetsDir, 'icon.ico');
if (!fs.existsSync(cliExePath)) {
  throw new Error('No se encontro release/PiAgentCLI.exe. Ejecuta primero npm run build:exe.');
}

function findMakensis() {
  try {
    const whereRes = spawnSync('where', ['makensis'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    if (whereRes.status === 0 && whereRes.stdout.trim()) {
      return whereRes.stdout.trim().split(/\r?\n/)[0].trim();
    }
  } catch {
    // ignore
  }

  const localAppData =
    process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const ebCacheNsis = path.join(localAppData, 'electron-builder', 'Cache', 'nsis');
  const searchMakensis = (dir, depth = 0) => {
    if (depth > 4 || !fs.existsSync(dir)) return null;
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isFile() && entry.name.toLowerCase() === 'makensis.exe') {
          return full;
        }
      }
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const found = searchMakensis(path.join(dir, entry.name), depth + 1);
          if (found) return found;
        }
      }
    } catch {
      // ignore unreadable dirs
    }
    return null;
  };
  const cachedNsis = searchMakensis(ebCacheNsis);
  if (cachedNsis) return cachedNsis;

  for (const stdPath of [
    'C:\\Program Files (x86)\\NSIS\\makensis.exe',
    'C:\\Program Files\\NSIS\\makensis.exe',
  ]) {
    if (fs.existsSync(stdPath)) return stdPath;
  }

  return null;
}

function findDotNetCsc() {
  const winDir = process.env.WINDIR || 'C:\\Windows';
  const candidates = [
    path.join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    path.join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

const setupOut = path.join(releaseDir, `PiAgentCLI-Setup-${pkg.version}.exe`);
const makensis = findMakensis();

if (makensis) {
  console.log(`[PiAgentCLI] Compilando instalador NSIS con ${makensis}...`);
  const nsiPath = path.join(rootDir, 'installer', 'piagent-cli.nsi');
  execFileSync(makensis, [`/DAPP_VERSION=${pkg.version}`, nsiPath], {
    cwd: path.join(rootDir, 'installer'),
    stdio: 'inherit',
  });
  console.log(`[PiAgentCLI] Instalador .exe listo: ${setupOut}`);
  process.exit(0);
}

const cscExe = findDotNetCsc();
if (!cscExe) {
  throw new Error(
    'No se encontro makensis.exe (NSIS) ni csc.exe (.NET Framework) para compilar el instalador .exe.',
  );
}

console.log('[PiAgentCLI] NSIS no detectado; compilando instalador nativo .NET con icono...');
fs.mkdirSync(path.join(rootDir, 'dist'), { recursive: true });
const csInstallerPath = path.join(rootDir, 'dist', 'PiAgentCliInstaller.cs');
const csCode = `using System;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using System.Diagnostics;
using Microsoft.Win32;

namespace PiAgentCliSetup {
  static class Program {
    [STAThread]
    static void Main() {
      Application.EnableVisualStyles();
      try {
        string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string installDir = Path.Combine(localAppData, "Programs", "PiAgentCLI");
        Directory.CreateDirectory(installDir);

        string exeTarget = Path.Combine(installDir, "PiAgentCLI.exe");
        string icoTarget = Path.Combine(installDir, "icon.ico");
        string cmdTarget = Path.Combine(installDir, "piagent.cmd");

        // Close any running PiAgentCLI process so upgrades can replace the binary cleanly
        try {
          Process[] running = Process.GetProcessesByName("PiAgentCLI");
          foreach (Process p in running) {
            try {
              if (!p.HasExited) {
                p.CloseMainWindow();
                if (!p.WaitForExit(1500)) {
                  p.Kill();
                  p.WaitForExit(2000);
                }
              }
            } catch {
              // ignore individual process stop errors
            }
          }
        } catch {
          // ignore
        }

        System.Threading.Thread.Sleep(600);
        ExtractResource("PiAgentCLI.exe", exeTarget);
        ExtractResource("icon.ico", icoTarget);
        File.WriteAllText(cmdTarget, "@echo off\\r\\nchcp 65001 >nul\\r\\n\\"%~dp0PiAgentCLI.exe\\" %*\\r\\n");

        string userPath = Environment.GetEnvironmentVariable("Path", EnvironmentVariableTarget.User);
        if (userPath == null) userPath = "";
        bool inPath = false;
        foreach (string part in userPath.Split(';')) {
          if (string.Equals(part.Trim(), installDir, StringComparison.OrdinalIgnoreCase)) {
            inPath = true;
            break;
          }
        }
        if (!inPath) {
          string nextPath = string.IsNullOrWhiteSpace(userPath) ? installDir : userPath.TrimEnd(';') + ";" + installDir;
          Environment.SetEnvironmentVariable("Path", nextPath, EnvironmentVariableTarget.User);
        }

        try {
          using (RegistryKey key = Registry.CurrentUser.CreateSubKey("Software\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Uninstall\\\\PiAgentCLI")) {
            if (key != null) {
              key.SetValue("DisplayName", "PiAgentCLI");
              key.SetValue("DisplayVersion", "${pkg.version}");
              key.SetValue("Publisher", "PiAgent");
              key.SetValue("InstallLocation", installDir);
              key.SetValue("DisplayIcon", icoTarget);
            }
          }
        } catch {
          // non-fatal registry metadata warning
        }

        string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        string startMenu = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "PiAgentCLI");
        Directory.CreateDirectory(startMenu);

        CreateShortcut(Path.Combine(desktop, "PiAgentCLI.lnk"), exeTarget, icoTarget, installDir);
        CreateShortcut(Path.Combine(startMenu, "PiAgentCLI.lnk"), exeTarget, icoTarget, installDir);

        var res = MessageBox.Show(
          "PiAgentCLI ${pkg.version} se instalo correctamente en:\\n" + installDir + "\\n\\nAcceso directo creado en el Escritorio y agregado al PATH.\\nDeseas abrir PiAgentCLI ahora?",
          "PiAgentCLI Setup ${pkg.version}",
          MessageBoxButtons.YesNo,
          MessageBoxIcon.Information
        );
        if (res == DialogResult.Yes) {
          Process.Start(new ProcessStartInfo(exeTarget) { UseShellExecute = true });
        }
      } catch (Exception ex) {
        MessageBox.Show("Error instalando PiAgentCLI: " + ex.Message, "PiAgentCLI Setup", MessageBoxButtons.OK, MessageBoxIcon.Error);
      }
    }

    static void ExtractResource(string name, string destPath) {
      string tmpPath = destPath + ".tmp";
      using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream(name)) {
        if (s == null) throw new Exception("Recurso no encontrado: " + name);
        using (FileStream fs = new FileStream(tmpPath, FileMode.Create, FileAccess.Write)) {
          s.CopyTo(fs);
        }
      }
      Exception lastErr = null;
      for (int attempt = 0; attempt < 5; attempt++) {
        try {
          if (File.Exists(destPath)) File.Delete(destPath);
          File.Move(tmpPath, destPath);
          return;
        } catch (Exception ex) {
          lastErr = ex;
          System.Threading.Thread.Sleep(350);
        }
      }
      if (lastErr != null) throw lastErr;
    }

    static void CreateShortcut(string lnkPath, string targetPath, string iconPath, string workDir) {
      string ps = "$s=(New-Object -ComObject WScript.Shell).CreateShortcut('" + lnkPath.Replace("'", "''") + "');" +
                  "$s.TargetPath='" + targetPath.Replace("'", "''") + "';" +
                  "$s.IconLocation='" + iconPath.Replace("'", "''") + ",0';" +
                  "$s.WorkingDirectory='" + workDir.Replace("'", "''") + "';" +
                  "$s.Save()";
      Process proc = Process.Start(new ProcessStartInfo("powershell", "-NoProfile -ExecutionPolicy Bypass -Command \\"" + ps + "\\"") {
        CreateNoWindow = true,
        UseShellExecute = false
      });
      if (proc != null) {
        proc.WaitForExit(5000);
      }
    }
  }
}
`;
fs.writeFileSync(csInstallerPath, csCode, 'utf8');

const cscArgs = [
  '/nologo',
  '/target:winexe',
  `/out:${setupOut}`,
  ...(fs.existsSync(iconIcoPath) ? [`/win32icon:${iconIcoPath}`] : []),
  `/resource:${cliExePath},PiAgentCLI.exe`,
  ...(fs.existsSync(iconIcoPath) ? [`/resource:${iconIcoPath},icon.ico`] : []),
  '/reference:System.Windows.Forms.dll',
  csInstallerPath,
];

execFileSync(cscExe, cscArgs, { stdio: 'inherit' });
console.log(`[PiAgentCLI] Instalador .exe listo: ${setupOut}`);
