// Opening the factory with two clicks: finds out if it is already open, shows it in the browser and makes the desktop shortcut.
import path from "node:path";
import { ROOT } from "./config.ts";
import { execute } from "./process.ts";
import { UsageError } from "./types.ts";

/** Is the program answering on this port the factory, and not something else? */
export async function alreadyOpen(port: number): Promise<boolean> {
  try { return (await (await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(3000) })).text()).includes("<title>Video Factory</title>"); } catch { return false; }
}
export async function openBrowser(url: string) {
  const [program, args] = process.platform === "win32" ? ["rundll32.exe", ["url.dll,FileProtocolHandler", url]] as const : [process.platform === "darwin" ? "open" : "xdg-open", [url]] as const;
  try { await execute(program, [...args], { timeoutMs: 15_000 }); } catch { console.log(`The browser didn't open by itself. Open this address: ${url}`); }
}
/** Puts the icon on the desktop and says where. Paths go through the environment, so no character in them can become a command. */
export async function createShortcut(folder = ""): Promise<string> {
  if (process.platform !== "win32") throw new UsageError("The shortcut is only for Windows. Here, run: npm run open");
  const script = `$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8
$folder = if ($env:SHORTCUT_FOLDER) { $env:SHORTCUT_FOLDER } else { [Environment]::GetFolderPath('Desktop') }
$file = Join-Path $folder 'Video Factory.lnk'
$s = (New-Object -ComObject WScript.Shell).CreateShortcut($file)
$s.TargetPath = $env:SHORTCUT_TARGET; $s.WorkingDirectory = $env:SHORTCUT_ROOT; $s.IconLocation = $env:SHORTCUT_ICON; $s.Description = 'Opens the Video Factory'
$s.Save(); Write-Output $file`;
  const env = { ...process.env, SHORTCUT_FOLDER: folder, SHORTCUT_ROOT: ROOT, SHORTCUT_TARGET: path.join(ROOT, "Video Factory.cmd"), SHORTCUT_ICON: path.join(ROOT, "web", "icon.ico") };
  return (await execute("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { env, timeoutMs: 60_000 })).output.trim();
}
