param([Parameter(Mandatory=$true)][ValidateSet('watch','net-isolate','net-release','lost-mode','harden-on','harden-off','hunt','evidence','search','drivers','shares','wifi','dns')][string]$Action,[ValidatePattern('^[A-Za-z0-9_.:-]{0,260}$')][string]$Arg='')
# Incident response on a Windows poste: isolation, reversible hardening, evidence, threat search. One fixed branch per
# name; the argument matched a strict pattern on the server, in the agent and in ValidatePattern above.
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
$admin=(New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
# Only administrators write here: an ordinary user cannot forge what a rollback puts back.
$store='HKLM:\SOFTWARE\WolfGuard'
$firewallCopy=Join-Path $env:SystemRoot 'WolfGuard\firewall-before.wfw'
function Get-Short([string]$Text,[int]$Max){$Text=($Text -replace '\s+',' ').Trim();if($Text.Length -gt $Max){$Text.Substring(0,$Max)}else{$Text}}
function Get-Iso($Date){if($Date){([DateTime]$Date).ToUniversalTime().ToString('o')}else{''}}
function Get-CommandPath([string]$Text){
  $Text=[Environment]::ExpandEnvironmentVariables($Text).Trim()
  if($Text -match '^"([^"]+)"'){$Matches[1]}elseif($Text -match '^(.+?\.(?:exe|dll|sys|cmd|bat|ps1|vbs|js|com|scr))(\s|,|$)'){$Matches[1]}else{($Text -split '\s')[0]}
}
# Why a command deserves a look: several of these are legitimate alone, so each reason is shown and nothing is removed.
# Known attack tools are left to the antivirus, which already recognises them.
function Get-CommandRisk([string]$Text){
  $why=@()
  if($Text -match '(?i)(powershell|pwsh)[^|]*\s-e(c|nc|ncodedcommand)?\s+[A-Za-z0-9+/=]{20,}'){$why+='commande encodée'}
  if($Text -match '(?i)(downloadstring|downloadfile|invoke-webrequest|start-bitstransfer|urlcache)'){$why+='téléchargement'}
  if($Text -match '(?i)frombase64string' -and $Text -match '(?i)invoke-expression|\biex\b'){$why+='code caché puis exécuté'}
  if($Text -match '(?i)\b(mshta|regsvr32|rundll32|wscript|cscript)(\.exe)?\b.*(https?:|javascript:|\\appdata\\|\\temp\\)'){$why+='outil Windows détourné'}
  return $why
}
function Get-FileRisk([string]$Path){
  if($Path -notmatch '(?i)\\(users|temp|programdata)\\' -or -not (Test-Path -LiteralPath $Path -PathType Leaf)){return @()}
  try{if([string](Get-AuthenticodeSignature -LiteralPath $Path).Status -ne 'Valid'){return @('programme non signé dans un dossier utilisateur')}}catch{}
  return @()
}
function Get-RiskyTasks{
  foreach($task in Get-ScheduledTask){
    $command=(@($task.Actions|Where-Object{$_.Execute}|ForEach-Object{[string]$_.Execute+' '+[string]$_.Arguments}) -join ' ; ')
    if(-not $command -or $command -match '\\WolfGuardAgent\\'){continue}
    $why=@(Get-CommandRisk $command)
    foreach($item in $task.Actions){if($item.Execute){$why+=@(Get-FileRisk (Get-CommandPath ([string]$item.Execute)))}}
    if($why.Count){@{id=[string]$task.TaskPath+[string]$task.TaskName;name=[string]$task.TaskName;detail=(Get-Short $command 280);why=(@($why|Select-Object -Unique) -join ', ')}}
  }
}
function Get-RiskyScripts([int]$Minutes){
  # Windows records script blocks (event 4104), at warning level when it finds them suspicious. The script text itself is not sent.
  foreach($row in Get-WinEvent -FilterHashtable @{LogName='Microsoft-Windows-PowerShell/Operational';Id=4104;StartTime=(Get-Date).AddMinutes(-$Minutes)} -MaxEvents 300 -ErrorAction SilentlyContinue){
    $file=[string]$row.Properties[4].Value
    if($file -match '\\WolfGuardAgent\\'){continue}
    # A download alone is ordinary in a script: it counts only when Windows also finds the script suspicious.
    $why=@(Get-CommandRisk ([string]$row.Properties[2].Value)|Where-Object{$_ -ne 'téléchargement' -or $row.Level -le 3})
    if($why.Count){@{id=[string]$row.RecordId;at=(Get-Iso $row.TimeCreated);name=if($file){$file}else{'(commande directe)'};why=($why -join ', ')}}
  }
}
function Get-RootCertificates{
  # Certificates added to this machine, without the ones Windows installs itself (AuthRoot).
  foreach($key in Get-ChildItem 'HKLM:\SOFTWARE\Microsoft\SystemCertificates\ROOT\Certificates' -ErrorAction SilentlyContinue){
    $print=$key.PSChildName;$known=Get-Item -LiteralPath ('Cert:\LocalMachine\Root\'+$print) -ErrorAction SilentlyContinue
    @{id=$print;name=(Get-Short ([string]$known.Subject) 200)}
  }
}
function Get-Exclusions{
  $preference=Get-MpPreference
  foreach($kind in 'ExclusionPath','ExclusionProcess','ExclusionExtension'){foreach($value in @($preference.$kind)){if($value -and $value -notlike 'N/A*'){@{id=$kind+':'+$value;name=[string]$value}}}}
}
function Get-NetworkSettings{
  foreach($adapter in Get-NetAdapter -ErrorAction SilentlyContinue){
    $server=[string](Get-ItemProperty ('HKLM:\SYSTEM\CurrentControlSet\Services\Tcpip\Parameters\Interfaces\'+$adapter.InterfaceGuid) -ErrorAction SilentlyContinue).NameServer
    # 127.0.0.1 is the WolfGuard filter: the servers behind it were written by the agent.
    if($server -and $server -notmatch '127\.0\.0\.1'){@{id='dns:'+$adapter.InterfaceGuid+':'+$server;name='Serveur DNS de '+$adapter.Name+' : '+$server}}
  }
  foreach($hive in Get-ChildItem Registry::HKEY_USERS -ErrorAction SilentlyContinue|Where-Object{$_.PSChildName -match '^S-1-5-21-[\d-]+$'}){
    $proxy=Get-ItemProperty ('Registry::HKEY_USERS\'+$hive.PSChildName+'\SOFTWARE\Microsoft\Windows\CurrentVersion\Internet Settings') -ErrorAction SilentlyContinue
    if($proxy.ProxyEnable -eq 1 -and $proxy.ProxyServer){@{id='proxy:'+$proxy.ProxyServer;name='Proxy : '+$proxy.ProxyServer}}
    if($proxy.AutoConfigURL){@{id='pac:'+$proxy.AutoConfigURL;name='Script de proxy : '+$proxy.AutoConfigURL}}
  }
}
if($Action -eq 'watch'){
  # Current state of what attackers change, read only. The agent compares it with the previous one. A list that could
  # not be read is absent, so that it is never taken for an empty one.
  $state=@{}
  if($admin){
    try{$state.tasks=@(Get-RiskyTasks)}catch{}
    try{$state.scripts=@(Get-RiskyScripts 20)}catch{}
    try{$state.exclusions=@(Get-Exclusions)}catch{}
  }
  try{$state.roots=@(Get-RootCertificates)}catch{}
  try{$state.network=@(Get-NetworkSettings)}catch{}
  $state|ConvertTo-Json -Depth 4 -Compress
  exit
}
# Reversible hardening: only the settings of this table are ever written or put back.
$lsa='HKLM:\SYSTEM\CurrentControlSet\Control\Lsa'
$settings=@(
  @{group='llmnr';path='HKLM:\SOFTWARE\Policies\Microsoft\Windows NT\DNSClient';name='EnableMulticast';value=0},
  @{group='anssi';path='HKLM:\SYSTEM\CurrentControlSet\Control\SecurityProviders\WDigest';name='UseLogonCredential';value=0},
  @{group='anssi';path=$lsa;name='RestrictAnonymous';value=1},
  @{group='anssi';path=$lsa;name='RestrictAnonymousSAM';value=1},
  @{group='anssi';path=$lsa;name='NoLMHash';value=1},
  @{group='anssi';path='HKLM:\SYSTEM\CurrentControlSet\Control\Remote Assistance';name='fAllowToGetHelp';value=0},
  @{group='anssi';path='HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server\WinStations\RDP-Tcp';name='UserAuthentication';value=1},
  @{group='anssi';path='HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System';name='PromptOnSecureDesktop';value=1},
  @{group='anssi';path='HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System';name='LocalAccountTokenFilterPolicy';value=0},
  @{group='anssi';path='HKLM:\SOFTWARE\Policies\Microsoft\Windows\Installer';name='AlwaysInstallElevated';value=0},
  @{group='anssi';path='HKLM:\SOFTWARE\Policies\Microsoft\Windows\PowerShell\ScriptBlockLogging';name='EnableScriptBlockLogging';value=1},
  @{group='anssi';path='HKLM:\SYSTEM\CurrentControlSet\Services\EventLog\Security';name='MaxSize';value=134217728}
)
# LSASS protection without the firmware lock (value 2) exists from Windows 11 22H2. Before that the lock cannot be undone from here.
$lsassReady=[Environment]::OSVersion.Version.Build -ge 22621
if($lsassReady){$settings+=@{group='lsass';path=$lsa;name='RunAsPPL';value=2}}
foreach($key in Get-ChildItem 'HKLM:\SYSTEM\CurrentControlSet\Services\NetBT\Parameters\Interfaces' -ErrorAction SilentlyContinue){$settings+=@{group='llmnr';path='HKLM:\SYSTEM\CurrentControlSet\Services\NetBT\Parameters\Interfaces\'+$key.PSChildName;name='NetbiosOptions';value=2}}
function Get-Setting($row){$item=Get-ItemProperty -LiteralPath $row.path -Name $row.name -ErrorAction SilentlyContinue;if($item){$item.($row.name)}}
function Get-SettingKey($row){($row.path+'|'+$row.name) -replace '^HKLM:\\',''}
function Set-Hardening([string]$Group,[bool]$On){
  $backup=$store+'\Restore';if(-not (Test-Path $backup)){New-Item -Path $backup -Force|Out-Null}
  # The profile holds the two separate protections as well.
  $done=0
  foreach($row in @($settings|Where-Object{$_.group -eq $Group -or $Group -eq 'anssi'})){
    $key=Get-SettingKey $row;$saved=(Get-Item -LiteralPath $backup).GetValue($key)
    if($On){
      # The first value seen is the one to put back: applying twice must not save our own.
      if($null -eq $saved){$old=Get-Setting $row;New-ItemProperty -LiteralPath $backup -Name $key -PropertyType String -Value $(if($null -eq $old){'absent'}else{[string]$old}) -Force|Out-Null}
      if(-not (Test-Path -LiteralPath $row.path)){New-Item -Path $row.path -Force|Out-Null}
      New-ItemProperty -LiteralPath $row.path -Name $row.name -PropertyType DWord -Value $row.value -Force|Out-Null;$done++
    }elseif($null -ne $saved){
      if($saved -eq 'absent'){Remove-ItemProperty -LiteralPath $row.path -Name $row.name -ErrorAction SilentlyContinue}
      elseif($saved -match '^\d+$'){New-ItemProperty -LiteralPath $row.path -Name $row.name -PropertyType DWord -Value ([uint32]$saved) -Force|Out-Null}
      Remove-ItemProperty -LiteralPath $backup -Name $key;$done++
    }
  }
  return $done
}
function Restore-Firewall{
  if(Test-Path -LiteralPath $firewallCopy){& "$env:SystemRoot\System32\netsh.exe" advfirewall import $firewallCopy|Out-Null;if($LASTEXITCODE -ne 0){throw 'RESTORE_FAILED'};Remove-Item -LiteralPath $firewallCopy -Force}
  else{Get-NetFirewallProfile|ForEach-Object{Set-NetFirewallProfile -Name $_.Name -DefaultOutboundAction Allow};Get-NetFirewallRule -Group 'WolfGuard Isolation' -ErrorAction SilentlyContinue|Remove-NetFirewallRule}
  Remove-Item -Path ($store+'\Isolation') -Recurse -Force -ErrorAction SilentlyContinue
}
try{
  if(-not $admin){throw 'ADMIN_REQUIRED'}
  $rows=@();$detail='';$code='DONE'
  switch($Action){
    'net-isolate'{
      if(Test-Path ($store+'\Isolation')){throw 'ALREADY_ISOLATED'}
      # The only program left on the network is the agent itself: the parent of this script.
      $node=[string](Get-CimInstance Win32_Process -Filter ('ProcessId='+(Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId)).ExecutablePath
      if([IO.Path]::GetFileName($node) -ne 'node.exe'){throw 'AGENT_NOT_FOUND'}
      New-Item -ItemType Directory -Path (Split-Path $firewallCopy) -Force|Out-Null
      Remove-Item -LiteralPath $firewallCopy -Force -ErrorAction SilentlyContinue
      & "$env:SystemRoot\System32\netsh.exe" advfirewall export $firewallCopy|Out-Null
      if($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $firewallCopy)){throw 'COPY_FAILED'}
      New-Item -Path ($store+'\Isolation') -Force|Out-Null
      try{
        Get-NetFirewallRule -PolicyStore PersistentStore -Enabled True -Action Allow|Disable-NetFirewallRule
        $common=@{Group='WolfGuard Isolation';Direction='Outbound';Action='Allow';Profile='Any'};$service="$env:SystemRoot\System32\svchost.exe"
        New-NetFirewallRule @common -DisplayName 'WolfGuard : liaison' -Program $node -Protocol TCP -RemotePort 443|Out-Null
        foreach($protocol in 'UDP','TCP'){
          New-NetFirewallRule @common -DisplayName "WolfGuard : DNS agent $protocol" -Program $node -Protocol $protocol -RemotePort 53|Out-Null
          New-NetFirewallRule @common -DisplayName "WolfGuard : DNS Windows $protocol" -Program $service -Service Dnscache -Protocol $protocol -RemotePort 53|Out-Null
        }
        New-NetFirewallRule @common -DisplayName 'WolfGuard : adresse IP' -Program $service -Service Dhcp -Protocol UDP -RemotePort 67|Out-Null
        New-NetFirewallRule @common -DisplayName 'WolfGuard : voisinage IPv6' -Protocol ICMPv6|Out-Null
        Get-NetFirewallProfile|ForEach-Object{Set-NetFirewallProfile -Name $_.Name -Enabled True -DefaultInboundAction Block -DefaultOutboundAction Block}
      }catch{Restore-Firewall;throw}
    }
    'net-release'{if(-not (Test-Path ($store+'\Isolation'))){throw 'NOT_ISOLATED'};Restore-Firewall}
    'lost-mode'{
      $volume=Get-BitLockerVolume -MountPoint $env:SystemDrive
      if([string]$volume.ProtectionStatus -notin 'On','1'){throw 'BITLOCKER_OFF'}
      # The key WolfGuard holds must be one that still opens this disk: the server sends its identifier.
      if(-not $Arg -or -not @($volume.KeyProtector|Where-Object{[string]$_.KeyProtectorType -eq 'RecoveryPassword' -and ([string]$_.KeyProtectorId).Trim('{}') -eq $Arg}).Count){throw 'NO_RECOVERY_KEY'}
      & "$env:SystemRoot\System32\manage-bde.exe" -forcerecovery $env:SystemDrive|Out-Null
      if($LASTEXITCODE -ne 0){throw 'LOST_MODE_FAILED'}
      # One minute for the agent to report this answer. Open work is lost: that is the point of the mode.
      & "$env:SystemRoot\System32\shutdown.exe" /r /f /t 60|Out-Null
    }
    {$_ -in 'harden-on','harden-off'}{
      if($Arg -notin 'lsass','llmnr','anssi'){throw 'UNKNOWN_SETTING'}
      if($Arg -eq 'lsass' -and -not $lsassReady){throw 'WINDOWS_TOO_OLD'}
      $count=Set-Hardening $Arg ($Action -eq 'harden-on')
      if(-not $count){$code='NOTHING'}
      $detail=[string]$count
      if($Arg -eq 'anssi'){foreach($row in $settings){$rows+=@{name=$row.name;value=[string](Get-Setting $row);expected=[string]$row.value;ok=((Get-Setting $row) -eq $row.value)}}}
    }
    'hunt'{
      $rows+=@(Get-RiskyTasks|ForEach-Object{@{kind='Tâche planifiée';name=$_.name;why=$_.why;detail=$_.detail}})
      $rows+=@(Get-RiskyScripts 10080|ForEach-Object{@{kind='PowerShell';name=$_.name;why=$_.why;detail=$_.at}})
      foreach($entry in Get-CimInstance Win32_StartupCommand){$why=@(Get-CommandRisk ([string]$entry.Command))+@(Get-FileRisk (Get-CommandPath ([string]$entry.Command)));if($why.Count){$rows+=@{kind='Démarrage';name=[string]$entry.Name;why=($why -join ', ');detail=(Get-Short ([string]$entry.Command) 280)}}}
      try{$rows+=@(Get-Exclusions|ForEach-Object{@{kind='Exclusion Defender';name=$_.name;why='jamais analysé par Defender';detail=''}})}catch{}
      $rows+=@(Get-RootCertificates|ForEach-Object{@{kind='Certificat racine';name=$_.name;why='reconnu comme autorité par ce poste';detail=$_.id}})
      $rows+=@(Get-NetworkSettings|ForEach-Object{@{kind='Réseau';name=$_.name;why='réglage fixe';detail=''}})
    }
    'evidence'{
      $processes=@(Get-CimInstance Win32_Process);$names=@{};foreach($p in $processes){$names[[int]$p.ProcessId]=[string]$p.Name}
      $rows+=@(Get-LocalUser|ForEach-Object{@{section='Comptes';name=[string]$_.Name;detail=if($_.Enabled){'actif'}else{'désactivé'};at=(Get-Iso $_.LastLogon)}})
      $rows+=@(Get-LocalGroupMember -SID 'S-1-5-32-544' -ErrorAction SilentlyContinue|ForEach-Object{@{section='Administrateurs';name=[string]$_.Name;detail=[string]$_.PrincipalSource;at=''}})
      $rows+=@(Get-NetTCPConnection -State Established -ErrorAction SilentlyContinue|Where-Object{$_.RemoteAddress -notin '127.0.0.1','::1'}|Select-Object -First 100|ForEach-Object{@{section='Connexions';name=$names[[int]$_.OwningProcess]+' ('+$_.OwningProcess+')';detail=[string]$_.RemoteAddress+':'+$_.RemotePort;at=(Get-Iso $_.CreationTime)}})
      $rows+=@(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue|Select-Object -First 60|ForEach-Object{@{section='Ports ouverts';name=$names[[int]$_.OwningProcess]+' ('+$_.OwningProcess+')';detail=[string]$_.LocalAddress+':'+$_.LocalPort;at=''}})
      $rows+=@(Get-RiskyTasks|ForEach-Object{@{section='Tâches suspectes';name=$_.name;detail=$_.why+' : '+$_.detail;at=''}})
      $rows+=@(Get-CimInstance Win32_StartupCommand|Select-Object -First 40|ForEach-Object{@{section='Démarrage';name=[string]$_.Name;detail=(Get-Short ([string]$_.Command) 280);at=''}})
      # 4625: failed logon; 4720 and 4732: account created or added to a group; 1102 and 104: journal cleared; 7045: new service.
      $rows+=@(Get-WinEvent -FilterHashtable @{LogName='Security';Id=4625,4720,4732,1102;StartTime=(Get-Date).AddDays(-7)} -MaxEvents 80 -ErrorAction SilentlyContinue|ForEach-Object{@{section='Journal de sécurité';name='Événement '+$_.Id;detail=(Get-Short ([string]$_.Message) 280);at=(Get-Iso $_.TimeCreated)}})
      $rows+=@(Get-WinEvent -FilterHashtable @{LogName='System';Id=7045,104;StartTime=(Get-Date).AddDays(-7)} -MaxEvents 40 -ErrorAction SilentlyContinue|ForEach-Object{@{section='Journal système';name='Événement '+$_.Id;detail=(Get-Short ([string]$_.Message) 280);at=(Get-Iso $_.TimeCreated)}})
      # Last, because the list is long and is the first one cut when there is too much.
      $rows+=@($processes|Sort-Object CreationDate -Descending|Select-Object -First 220|ForEach-Object{@{section='Processus';name=[string]$_.Name+' ('+$_.ProcessId+')';detail='lancé par '+$names[[int]$_.ParentProcessId]+' : '+(Get-Short $(if($_.ExecutablePath){[string]$_.ExecutablePath}else{'(système)'}) 220);at=(Get-Iso $_.CreationDate)}})
    }
    'search'{
      if($Arg -match '^[A-Fa-f0-9]{32}$|^[A-Fa-f0-9]{40}$|^[A-Fa-f0-9]{64}$'){
        $algorithm=switch($Arg.Length){32{'MD5'}40{'SHA1'}64{'SHA256'}}
        # shortcut: running programs, startup entries and the folders malware usually lands in, about 4000 files of 100 MB at most; use the antivirus engine for a whole disk.
        $files=New-Object System.Collections.Generic.HashSet[string]([StringComparer]::OrdinalIgnoreCase)
        foreach($p in Get-CimInstance Win32_Process){if($p.ExecutablePath){[void]$files.Add([string]$p.ExecutablePath)}}
        foreach($s in Get-CimInstance Win32_Service){if($s.PathName){[void]$files.Add((Get-CommandPath ([string]$s.PathName)))}}
        foreach($s in Get-CimInstance Win32_StartupCommand){if($s.Command){[void]$files.Add((Get-CommandPath ([string]$s.Command)))}}
        $folders=@("$env:SystemRoot\Temp","$env:ProgramData");foreach($user in Get-ChildItem "$env:SystemDrive\Users" -Directory -ErrorAction SilentlyContinue){$folders+=@('Downloads','Desktop','Documents','AppData\Local\Temp','AppData\Roaming')|ForEach-Object{Join-Path $user.FullName $_}}
        foreach($folder in $folders){if($files.Count -ge 4000){break};Get-ChildItem -LiteralPath $folder -File -Recurse -Depth 3 -ErrorAction SilentlyContinue|Where-Object{$_.Length -le 100MB -and $_.Extension -match '(?i)^\.(exe|dll|sys|scr|com|ps1|vbs|js|jar|msi|bat|cmd|zip|iso|lnk|docm|xlsm|pdf)$'}|Select-Object -First 1500|ForEach-Object{[void]$files.Add($_.FullName)}}
        foreach($file in $files){try{if((Get-FileHash -LiteralPath $file -Algorithm $algorithm).Hash -eq $Arg){$rows+=@{kind='Fichier';name=$file;detail='empreinte identique'}}}catch{}}
        $detail=[string]$files.Count+' fichiers comparés.'
      }else{
        $address=$null
        if([Net.IPAddress]::TryParse($Arg,[ref]$address)){
          $names=@{};foreach($p in Get-Process){$names[[int]$p.Id]=[string]$p.ProcessName}
          $rows+=@(Get-NetTCPConnection -ErrorAction SilentlyContinue|Where-Object{$_.RemoteAddress -eq $address.ToString()}|ForEach-Object{@{kind='Connexion';name=$names[[int]$_.OwningProcess]+' ('+$_.OwningProcess+')';detail=[string]$_.State+', port '+$_.RemotePort}})
          $rows+=@(Get-DnsClientCache -ErrorAction SilentlyContinue|Where-Object{[string]$_.Data -eq $address.ToString()}|ForEach-Object{@{kind='Nom déjà résolu';name=[string]$_.Entry;detail=[string]$_.Data}})
        }else{
          $suffix='.'+$Arg
          $rows+=@(Get-DnsClientCache -ErrorAction SilentlyContinue|Where-Object{$_.Entry -eq $Arg -or ([string]$_.Entry).EndsWith($suffix,[StringComparison]::OrdinalIgnoreCase)}|ForEach-Object{@{kind='Nom déjà résolu';name=[string]$_.Entry;detail=[string]$_.Data}})
        }
        $detail='Connexions et noms encore en mémoire sur le poste.'
      }
    }
    'drivers'{
      $bios=Get-CimInstance Win32_BIOS|Select-Object -First 1;$board=Get-CimInstance Win32_ComputerSystem
      $rows+=@{name='BIOS '+$board.Manufacturer+' '+$board.Model;version=[string]$bios.SMBIOSBIOSVersion;date=if($bios.ReleaseDate){$bios.ReleaseDate.ToString('yyyy-MM-dd')}else{''};available=''}
      $rows+=@((New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher().Search("IsInstalled=0 and IsHidden=0 and Type='Driver'").Updates|ForEach-Object{@{name=[string]$_.Title;version='';date=if($_.DriverVerDate){([DateTime]$_.DriverVerDate).ToString('yyyy-MM-dd')}else{''};available='Windows Update'}})
      $old=(Get-Date).AddYears(-5)
      $rows+=@(Get-CimInstance Win32_PnPSignedDriver|Where-Object{$_.DriverDate -and $_.DriverProviderName -and $_.DriverProviderName -ne 'Microsoft' -and $_.DriverDate -lt $old}|Sort-Object DeviceName -Unique|Select-Object -First 80|ForEach-Object{@{name=[string]$_.DeviceName;version=[string]$_.DriverVersion;date=$_.DriverDate.ToString('yyyy-MM-dd');available='à vérifier chez '+$_.DriverProviderName}})
    }
    'shares'{
      # Everyone, anonymous, authenticated users, users and guests: by identifier, because the names are translated.
      foreach($share in Get-SmbShare|Where-Object{-not $_.Special}){
        $open=@(Get-SmbShareAccess -Name $share.Name|Where-Object{[string]$_.AccessControlType -eq 'Allow'}|ForEach-Object{$sid='';try{$sid=(New-Object Security.Principal.NTAccount ([string]$_.AccountName)).Translate([Security.Principal.SecurityIdentifier]).Value}catch{};if($sid -in 'S-1-1-0','S-1-5-7','S-1-5-11','S-1-5-32-545','S-1-5-32-546'){[string]$_.AccountName+' ('+$_.AccessRight+')'}})
        $rows+=@{ok=(-not $open.Count);check=[string]$share.Name;detail=(Get-Short ([string]$share.Path+$(if($open.Count){' : ouvert à '+($open -join ', ')}else{' : accès limité'})) 280)}
      }
    }
    'wifi'{
      foreach($file in Get-ChildItem "$env:ProgramData\Microsoft\Wlansvc\Profiles\Interfaces\*\*.xml" -ErrorAction SilentlyContinue){
        try{
          $xml=[xml](Get-Content -LiteralPath $file.FullName -Raw);$auth=[string]$xml.WLANProfile.MSM.security.authEncryption.authentication
          $weak=$auth -in 'open','shared','WPA','WPAPSK'
          $rows+=@{kind='Mémorisé';name=if([string]$xml.WLANProfile.SSIDConfig.SSID.name){[string]$xml.WLANProfile.SSIDConfig.SSID.name}else{'(nom masqué)'};security=$auth;channel='';signal='';ok=(-not $weak);detail=if($auth -eq 'open' -and [string]$xml.WLANProfile.connectionMode -eq 'auto'){'sans mot de passe, le poste s''y reconnecte tout seul'}elseif($weak){'protection faible'}else{''}}
        }catch{}
      }
      # netsh translates its labels; only the shape common to French and English is used.
      $ErrorActionPreference='Continue';$current=$null;$channels=@{}
      foreach($line in @(& "$env:SystemRoot\System32\netsh.exe" wlan show networks mode=bssid 2>$null)){
        if($line -match '^SSID\s+\d+\s*:\s*(.*)$'){$current=@{kind='À portée';name=if($Matches[1].Trim()){$Matches[1].Trim()}else{'(nom masqué)'};security='';channel='';signal='';ok=$true;detail=''};$rows+=$current}
        elseif(-not $current){continue}
        elseif($line -match '^\s*Auth\w+\s*:\s*(.+)$'){$current.security=$Matches[1].Trim();$current.ok=$current.security -match 'WPA2|WPA3';if(-not $current.ok){$current.detail='ouvert ou protection faible'}}
        elseif($line -match '^\s*Signal\s*:\s*(\d+)\s*%' -and -not $current.signal){$current.signal=$Matches[1]+' %'}
        elseif($line -match '^\s*(Canal|Channel)\s*:\s*(\d+)'){$channels[$Matches[2]]=1+[int]$channels[$Matches[2]];if(-not $current.channel){$current.channel=$Matches[2]}}
      }
      foreach($row in $rows){if($row.channel -and $channels[$row.channel] -ge 4){$row.detail=(@($row.detail,('canal encombré : '+$channels[$row.channel]+' réseaux'))|Where-Object{$_}) -join ', '}}
      if(-not @($rows|Where-Object{$_.kind -eq 'À portée'}).Count){$detail='NO_SCAN'}
    }
    'dns'{
      $current=@(Get-DnsClientServerAddress -AddressFamily IPv4|ForEach-Object{$_.ServerAddresses}|Where-Object{$_}|Select-Object -Unique -First 4)
      $servers=[ordered]@{};foreach($ip in $current){$servers[$ip]=if($ip -eq '127.0.0.1'){'Filtre WolfGuard'}else{'Réglage actuel'}}
      foreach($pair in @(@('1.1.1.1','Cloudflare'),@('9.9.9.9','Quad9'),@('8.8.8.8','Google'))){if(-not $servers.Contains($pair[0])){$servers[$pair[0]]=$pair[1]}}
      foreach($ip in $servers.Keys){
        $times=@();foreach($name in 'www.wikipedia.org','www.microsoft.com','www.debian.org','www.cloudflare.com','www.ovh.com'){try{$times+=(Measure-Command{Resolve-DnsName -Name $name -Type A -Server $ip -DnsOnly -QuickTimeout -ErrorAction Stop|Out-Null}).TotalMilliseconds}catch{}}
        $rows+=@{name=$servers[$ip];address=$ip;time=if($times.Count){[int](($times|Measure-Object -Average).Average)}else{-1};detail=[string]$times.Count+' réponses sur 5'}
      }
      $rows=@($rows|Sort-Object {if($_.time -lt 0){99999}else{$_.time}})
      # This name answers with the address of the DNS server that asked: it shows who really resolves for this poste.
      try{$seen=@(Resolve-DnsName -Name 'o-o.myaddr.l.google.com' -Type TXT -DnsOnly -ErrorAction Stop|ForEach-Object{$_.Strings}|Where-Object{$_ -match '^[0-9a-fA-F.:]+$'})[0];if($seen){$rows+=@{name='Serveur vu depuis Internet';address=[string]$seen;time=-1;detail='avec un VPN, il doit appartenir au VPN'}}}catch{}
      $vpn=@(Get-NetAdapter|Where-Object{$_.Status -eq 'Up' -and [string]$_.InterfaceDescription -match '(?i)wireguard|openvpn|tap-|vpn|wintun|tailscale'})
      $rows+=@{name='VPN';address='';time=-1;detail=if($vpn.Count){'actif : '+($vpn[0].Name)}else{'aucun VPN actif détecté'}}
    }
  }
  @{ok=$true;code=$code;detail=$detail;rows=@($rows|Select-Object -First 600)}|ConvertTo-Json -Depth 4 -Compress
}catch{@{ok=$false;code='FAILED';detail=(Get-Short ([string]$_.Exception.Message) 280);rows=@()}|ConvertTo-Json -Compress}
