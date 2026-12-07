# Usage Hub - Antigravity helper for Windows.
# While Antigravity is open, it reads Antigravity's own usage numbers from the app running on this
# computer (nothing is sent to Google, no messages are sent, no logins are read) and sends ONLY the
# quota numbers to your Usage Hub link, once a minute. Its key can only send these numbers.
#
# Install (PowerShell):   $env:USAGEHUB_TOKEN='KEY'; irm https://usage-hub-phone.vercel.app/ag-helper.ps1 | iex
# Uninstall (PowerShell): $env:USAGEHUB_UNINSTALL='1'; irm https://usage-hub-phone.vercel.app/ag-helper.ps1 | iex
# Files: %LOCALAPPDATA%\UsageHub  (script, key, short log) and a Startup shortcut "Usage Hub Antigravity".

$UH_Hub = 'https://usage-hub-phone.vercel.app'
$UH_Dir = Join-Path $env:LOCALAPPDATA 'UsageHub'
$UH_Script = Join-Path $UH_Dir 'ag-helper.ps1'
$UH_KeyFile = Join-Path $UH_Dir 'helper-key.txt'
$UH_Log = Join-Path $UH_Dir 'helper.log'
$UH_Startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'Usage Hub Antigravity.lnk'

$UH_Mode = 'install'
if ($args.Count -gt 0) { $UH_Mode = [string]$args[0] }
elseif ($env:USAGEHUB_UNINSTALL -eq '1') { $UH_Mode = 'uninstall' }
elseif ($env:USAGEHUB_MODE) { $UH_Mode = [string]$env:USAGEHUB_MODE }

try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072 } catch {}

if (-not ('UHHttp' -as [type])) {
  Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Net;
using System.Net.Security;
using System.Security.Cryptography.X509Certificates;
using System.Text;
public static class UHHttp {
  // Antigravity's local server uses a self-signed certificate: accept it ONLY for this computer.
  static bool LocalOnly(object sender, X509Certificate c, X509Chain ch, SslPolicyErrors e) {
    if (e == SslPolicyErrors.None) return true;
    HttpWebRequest r = sender as HttpWebRequest;
    if (r == null) return true; // this callback is only attached to 127.0.0.1 requests
    string h = r.RequestUri.Host;
    return h == "127.0.0.1" || h == "localhost";
  }
  static string ReadBody(HttpWebResponse resp) {
    using (Stream s = resp.GetResponseStream())
    using (StreamReader rd = new StreamReader(s, Encoding.UTF8)) { return rd.ReadToEnd(); }
  }
  public static string[] Post(string url, string body, string csrf, int timeoutMs) {
    try {
      HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
      bool local = req.RequestUri.Host == "127.0.0.1" || req.RequestUri.Host == "localhost";
      req.Method = "POST";
      req.ContentType = "application/json";
      req.Accept = "application/json";
      req.Timeout = timeoutMs;
      req.ReadWriteTimeout = timeoutMs;
      req.UserAgent = "usage-hub-ag-helper/1";
      if (local) {
        req.Proxy = null;
        req.Headers["Connect-Protocol-Version"] = "1";
        if (csrf != null) req.Headers["X-Codeium-Csrf-Token"] = csrf;
        if (url.StartsWith("https:")) req.ServerCertificateValidationCallback = LocalOnly;
      }
      byte[] b = Encoding.UTF8.GetBytes(body);
      req.ContentLength = b.Length;
      using (Stream s = req.GetRequestStream()) { s.Write(b, 0, b.Length); }
      using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse()) {
        return new string[] { ((int)resp.StatusCode).ToString(), ReadBody(resp) };
      }
    } catch (WebException ex) {
      HttpWebResponse r = ex.Response as HttpWebResponse;
      if (r != null) { using (r) { return new string[] { ((int)r.StatusCode).ToString(), ReadBody(r) }; } }
      return new string[] { "0", ex.Status.ToString() };
    } catch (Exception ex) {
      return new string[] { "0", ex.GetType().Name };
    }
  }
}
'@
}

function UH-Log([string]$msg) {
  try {
    $line = (Get-Date).ToString('yyyy-MM-dd HH:mm:ss') + '  ' + $msg
    $old = @()
    if (Test-Path $UH_Log) { $old = @(Get-Content $UH_Log -Tail 60 -ErrorAction SilentlyContinue) }
    Set-Content -Path $UH_Log -Value ($old + $line) -Encoding ASCII
  } catch {}
}

function UH-Prop($o, [string[]]$names) {
  if ($null -eq $o) { return $null }
  foreach ($n in $names) {
    $p = $o.PSObject.Properties[$n]
    if ($p -and $null -ne $p.Value) { return $p.Value }
  }
  return $null
}

# Ports the process is listening on (Get-NetTCPConnection, or netstat when that is missing).
function UH-Ports([int]$procId) {
  $ports = @()
  try { $ports = @(Get-NetTCPConnection -OwningProcess $procId -State Listen -ErrorAction Stop | ForEach-Object { [int]$_.LocalPort }) } catch {}
  if ($ports.Count -eq 0) {
    try {
      foreach ($l in (netstat -ano -p tcp)) {
        $m = [regex]::Match([string]$l, '^\s*TCP\s+(127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$')
        if ($m.Success -and [int]$m.Groups[3].Value -eq $procId) { $ports += [int]$m.Groups[2].Value }
      }
    } catch {}
  }
  return @($ports | Sort-Object -Unique)
}

# Antigravity's language server processes: token + ports.
function UH-FindServers {
  $found = @()
  $procs = @()
  try { $procs = @(Get-CimInstance Win32_Process -Filter "Name LIKE 'language_server%'" -ErrorAction Stop) }
  catch { try { $procs = @(Get-WmiObject Win32_Process -Filter "Name LIKE 'language_server%'") } catch {} }
  foreach ($p in $procs) {
    $cl = [string]$p.CommandLine
    if (-not $cl) { continue }
    if (($cl + ' ' + [string]$p.ExecutablePath) -notmatch '(?i)antigravity') { continue }
    $m = [regex]::Match($cl, '--csrf_token[= ]+"?([A-Za-z0-9_-]+)')
    if (-not $m.Success) { continue }
    $found += New-Object PSObject -Property @{ Id = [int]$p.ProcessId; Token = $m.Groups[1].Value; Ports = (UH-Ports ([int]$p.ProcessId)) }
  }
  return $found
}

$script:UH_Endpoint = $null  # cached "https://127.0.0.1:PORT" + token that answered last time

function UH-Call([string]$base, [string]$token, [string]$method, [string]$body) {
  return [UHHttp]::Post($base + '/exa.language_server_pb.LanguageServerService/' + $method, $body, $token, 4000)
}

function UH-UserStatus {
  $body = '{"metadata":{"ideName":"antigravity","extensionName":"antigravity","locale":"en"}}'
  if ($script:UH_Endpoint) {
    $r = UH-Call $script:UH_Endpoint.Base $script:UH_Endpoint.Token 'GetUserStatus' $body
    if ($r[0] -eq '200') { return $r[1] }
    $script:UH_Endpoint = $null
  }
  foreach ($s in (UH-FindServers)) {
    foreach ($port in $s.Ports) {
      foreach ($scheme in @('https', 'http')) {
        $base = $scheme + '://127.0.0.1:' + $port
        $r = UH-Call $base $s.Token 'GetUserStatus' $body
        if ($r[0] -eq '200') {
          $script:UH_Endpoint = New-Object PSObject -Property @{ Base = $base; Token = $s.Token }
          return $r[1]
        }
      }
    }
  }
  return $null
}

function UH-Iso($v) {
  if ($null -eq $v) { return '' }
  if ($v -is [datetime]) { return $v.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
  return [string]$v
}

# Keep only quota numbers (no email or name is ever sent).
function UH-Parse([string]$raw) {
  $j = $raw | ConvertFrom-Json
  $us = UH-Prop $j @('userStatus')
  if ($null -eq $us) { $us = $j }
  $ps = UH-Prop $us @('planStatus')
  $pi = UH-Prop $ps @('planInfo')
  $models = @()
  $cfgs = UH-Prop (UH-Prop $us @('cascadeModelConfigData')) @('clientModelConfigs')
  foreach ($c in @($cfgs)) {
    if ($null -eq $c) { continue }
    $q = UH-Prop $c @('quotaInfo')
    if ($null -eq $q) { continue }
    $label = UH-Prop $c @('label', 'displayName')
    if (-not $label) { $label = UH-Prop (UH-Prop $c @('modelOrAlias')) @('model', 'alias') }
    $ex = [bool](UH-Prop $q @('isExhausted'))
    $rem = UH-Prop $q @('remainingFraction')
    if ($null -eq $rem) { if ($ex) { $rem = 0 } else { $rem = 1 } }
    $models += @{ label = [string]$label; remaining = [double]$rem; resetTime = (UH-Iso (UH-Prop $q @('resetTime'))); exhausted = $ex }
  }
  $credits = $null
  $avail = UH-Prop $ps @('availablePromptCredits')
  $monthly = UH-Prop $pi @('monthlyPromptCredits')
  if ($null -ne $avail -or $null -ne $monthly) { $credits = @{ available = $avail; monthly = $monthly } }
  return @{ running = $true; plan = [string](UH-Prop $pi @('planName')); models = [object[]]$models; credits = $credits }
}

function UH-Push([string]$key, $data) {
  $body = @{ action = 'ag_push'; t = $key; data = $data } | ConvertTo-Json -Depth 8 -Compress
  return [UHHttp]::Post($UH_Hub + '/api/hub', $body, $null, 20000)
}

# One check: returns a short line describing what happened.
function UH-Cycle([string]$key) {
  $raw = UH-UserStatus
  if ($null -eq $raw) {
    $r = UH-Push $key @{ running = $false }
    return @{ running = $false; status = $r[0]; text = 'Antigravity is not open (or its usage could not be read).' }
  }
  try { $data = UH-Parse $raw } catch { return @{ running = $true; status = 'parse'; text = 'Antigravity answered, but its usage could not be understood.' } }
  $r = UH-Push $key $data
  return @{ running = $true; status = $r[0]; text = ('Read ' + @($data.models).Count + ' Antigravity models' + $(if ($data.plan) { ' (' + $data.plan + ')' } else { '' }) + '.') }
}

function UH-StopOthers {
  try {
    $procs = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe' OR Name='pwsh.exe'" -ErrorAction Stop)
    foreach ($p in $procs) {
      if ([int]$p.ProcessId -ne $PID -and [string]$p.CommandLine -match 'UsageHub\\ag-helper\.ps1') { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
    }
  } catch {}
}

function UH-Exe {
  $exe = Join-Path $PSHOME 'powershell.exe'
  if (-not (Test-Path $exe)) { $exe = Join-Path $PSHOME 'pwsh.exe' }
  return $exe
}

if ($UH_Mode -eq 'run') {
  $mutex = New-Object System.Threading.Mutex($false, 'UsageHubAntigravityHelper')
  if (-not $mutex.WaitOne(0)) { exit }
  if (-not (Test-Path $UH_KeyFile)) { exit }
  $key = (Get-Content $UH_KeyFile -TotalCount 1).Trim()
  UH-Log 'started'
  $wasRunning = $null
  $lastPush = [datetime]::MinValue
  $fails = 0
  while ($true) {
    $wait = 60
    try {
      $raw = UH-UserStatus
      $now = Get-Date
      if ($null -eq $raw) {
        # Closed: tell the dashboard once, then only every 10 minutes.
        if ($wasRunning -ne $false -or ($now - $lastPush).TotalMinutes -ge 10) {
          $r = UH-Push $key @{ running = $false }
          $lastPush = $now
          if ($wasRunning -ne $false) { UH-Log ('Antigravity closed (sent ' + $r[0] + ')') }
          if ($r[0] -eq '403') { UH-Log 'Key was disconnected in Settings. Stopping.'; break }
        }
        $wasRunning = $false
      } else {
        $data = UH-Parse $raw
        $r = UH-Push $key $data
        $lastPush = $now
        if ($wasRunning -ne $true) { UH-Log ('Antigravity open: ' + @($data.models).Count + ' models (sent ' + $r[0] + ')') }
        if ($r[0] -eq '403') { UH-Log 'Key was disconnected in Settings. Stopping.'; break }
        if ($r[0] -ne '200') { $fails++; UH-Log ('Send failed: ' + $r[0]) } else { $fails = 0 }
        $wasRunning = $true
      }
    } catch {
      $fails++
      UH-Log ('Error: ' + $_.Exception.GetType().Name)
    }
    if ($fails -gt 3) { $wait = 300 }
    Start-Sleep -Seconds $wait
  }
  exit
}

if ($UH_Mode -eq 'uninstall') {
  UH-StopOthers
  Remove-Item $UH_Startup -Force -ErrorAction SilentlyContinue
  Remove-Item $UH_Dir -Recurse -Force -ErrorAction SilentlyContinue
  Write-Host 'Usage Hub Antigravity helper removed from this computer.' -ForegroundColor Green
  Write-Host 'To also forget it on the dashboard: Settings > Antigravity > Disconnect.'
  Remove-Item Env:USAGEHUB_UNINSTALL -ErrorAction SilentlyContinue
  return
}

# ---- install ----
$key = [string]$env:USAGEHUB_TOKEN
if ($key -notmatch '^[A-Za-z0-9_-]{32,128}$') {
  Write-Host 'Missing helper key. Copy the whole install command from Settings > Antigravity on your dashboard.' -ForegroundColor Red
  return
}
try {
  New-Item -ItemType Directory -Force -Path $UH_Dir | Out-Null
  $src = (New-Object Net.WebClient).DownloadString($UH_Hub + '/ag-helper.ps1')
  if ($src -notmatch 'UsageHubAntigravityHelper') { throw 'download' }
  Set-Content -Path $UH_Script -Value $src -Encoding ASCII
  Set-Content -Path $UH_KeyFile -Value $key -Encoding ASCII
} catch {
  Write-Host 'Could not save the helper. Check the internet connection and run the command again.' -ForegroundColor Red
  return
}
Remove-Item Env:USAGEHUB_TOKEN -ErrorAction SilentlyContinue

$exe = UH-Exe
$argLine = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $UH_Script + '" run'
try {
  $sh = New-Object -ComObject WScript.Shell
  $lnk = $sh.CreateShortcut($UH_Startup)
  $lnk.TargetPath = $exe
  $lnk.Arguments = $argLine
  $lnk.WorkingDirectory = $UH_Dir
  $lnk.WindowStyle = 7
  $lnk.Description = 'Usage Hub: sends Antigravity usage numbers to your dashboard'
  $lnk.Save()
} catch {
  Write-Host 'Note: could not add it to Startup, so it will not start by itself after a restart.' -ForegroundColor Yellow
}

Write-Host 'Checking Antigravity...'
$res = UH-Cycle $key
UH-StopOthers
Start-Process -FilePath $exe -ArgumentList $argLine -WindowStyle Hidden

Write-Host ''
Write-Host $res.text
if ($res.status -eq '200') {
  if ($res.running) { Write-Host 'Done. Your dashboard now shows Antigravity (swipe right).' -ForegroundColor Green }
  else { Write-Host 'Installed. Open Antigravity and the numbers appear on your dashboard within a minute.' -ForegroundColor Green }
} elseif ($res.status -eq '403') {
  Write-Host 'This key was disconnected. Copy a fresh install command from Settings > Antigravity.' -ForegroundColor Red
} elseif ($res.status -eq 'parse') {
  Write-Host 'Installed, but Antigravity answered in a way this helper does not understand yet. Send this message to Claude.' -ForegroundColor Yellow
} else {
  Write-Host ('Installed, but sending failed (' + $res.status + '). It keeps trying every minute.') -ForegroundColor Yellow
}
Write-Host 'It runs in the background and starts with Windows. Log: %LOCALAPPDATA%\UsageHub\helper.log'
