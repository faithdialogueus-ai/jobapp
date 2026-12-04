import { spawn } from 'node:child_process';

/** Opens a URL in the computer's normal browser. */
export function openInDefaultBrowser(url: string): void {
  if (!/^https?:\/\//i.test(url)) return;
  const [cmd, args] =
    process.platform === 'win32'
      ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]];
  try {
    spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
  } catch {
    /* no desktop: nothing to open */
  }
}

/** Best-effort desktop notification on Windows and Mac. */
export function notify(title: string, message: string): void {
  const t = title.replace(/["'`$\\]/g, '');
  const m = message.replace(/["'`$\\]/g, '');
  try {
    if (process.platform === 'darwin') {
      spawn('osascript', ['-e', `display notification "${m}" with title "${t}"`], { stdio: 'ignore' }).on('error', () => {}).unref();
    } else if (process.platform === 'win32') {
      const ps = [
        'Add-Type -AssemblyName System.Windows.Forms;',
        '$n = New-Object System.Windows.Forms.NotifyIcon;',
        '$n.Icon = [System.Drawing.SystemIcons]::Information;',
        '$n.Visible = $true;',
        `$n.ShowBalloonTip(8000, '${t}', '${m}', 'Info');`,
        'Start-Sleep -Seconds 9; $n.Dispose()',
      ].join(' ');
      spawn('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], { stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
    }
  } catch {
    /* notifications are optional */
  }
}
