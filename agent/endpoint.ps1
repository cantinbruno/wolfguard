param([ValidateSet('collect','software','recovery','clean','fix','enable-protection','harden','quick-scan','webfilter','dns')][string]$Operation='collect',[ValidateSet('','smb1','rdp','guest','autologon','asr-audit','asr-block','asr-off','firewall-off','firewall-on','bitlocker')][string]$Fix='',[switch]$Deep,[switch]$NoAsr,[switch]$NoFirewall)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
$identity=[Security.Principal.WindowsIdentity]::GetCurrent()
$admin=(New-Object Security.Principal.WindowsPrincipal($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
$asrRules=@('D4F940AB-401B-4EFC-AADC-AD5F3C50688A','5BEB7EFE-FD9A-4556-801D-275E5FFC04CC','9E6C4E1F-7D60-472F-BA1A-A39EF669E4B2','75668C1F-73B5-4CF0-BB93-3ECF5CB7CC84','92E97FA1-2EDF-4476-BDD6-9DD0B4DDDC7B','BE9BA2D9-53EA-4CDC-84E5-9B1EEEE46550','D3E037E1-3EB8-44C8-A917-57927947596D')
# The guest account name is translated (Invité on French Windows); its SID always ends in -501.
function Get-Guest{Get-LocalUser -ErrorAction Stop|Where-Object{$_.SID.Value -like 'S-1-5-21-*-501'}}
# Deletes files older than the cutoff. Links and junctions are never entered nor removed: the agent is elevated and
# some of these folders are writable by anyone, so a link could point it at files that must stay.
# shortcut: a folder swapped for a link between the check and the delete is not caught, use handle-based deletion if postes get untrusted users.
function Clear-Old([string]$Root,[int]$Days){
  $result=@{bytes=[long]0;files=0}
  if(-not $Root -or -not [IO.Directory]::Exists($Root) -or [IO.Path]::GetPathRoot($Root).TrimEnd('\') -eq $Root.TrimEnd('\')){return $result}
  $link=[IO.FileAttributes]::ReparsePoint
  if((New-Object IO.DirectoryInfo $Root).Attributes -band $link){return $result}
  $cutoff=[DateTime]::UtcNow.AddDays(-$Days)
  $pending=New-Object System.Collections.Stack;$pending.Push((New-Object IO.DirectoryInfo $Root));$folders=New-Object System.Collections.ArrayList
  while($pending.Count){
    try{$entries=$pending.Pop().GetFileSystemInfos()}catch{continue}
    foreach($entry in $entries){
      if($entry.Attributes -band $link){continue}
      if($entry -is [IO.DirectoryInfo]){$pending.Push($entry);if($entry.CreationTimeUtc -lt $cutoff){[void]$folders.Add($entry.FullName)}}
      elseif($entry.LastWriteTimeUtc -lt $cutoff -and $entry.CreationTimeUtc -lt $cutoff){try{$size=$entry.Length;$entry.Delete();$result.bytes+=$size;$result.files++}catch{}}
    }
  }
  # Deepest first; a folder that still holds something refuses to be deleted.
  for($i=$folders.Count-1;$i -ge 0;$i--){try{[IO.Directory]::Delete($folders[$i])}catch{}}
  return $result
}
if($Operation -eq 'clean'){
  $targets=@(
    @('fichiers temporaires',[IO.Path]::GetTempPath(),1),
    @('temporaires Windows',"$env:SystemRoot\Temp",1),
    @('cache des mises à jour',"$env:SystemRoot\SoftwareDistribution\Download",7),
    @("rapports d’erreurs","$env:ProgramData\Microsoft\Windows\WER\ReportArchive",7),
    @("rapports d’erreurs","$env:ProgramData\Microsoft\Windows\WER\ReportQueue",7),
    @('vidages mémoire',"$env:LOCALAPPDATA\CrashDumps",7),
    @('vidages mémoire',"$env:SystemRoot\Minidump",7)
  )
  $total=[long]0;$count=0;$parts=[ordered]@{}
  foreach($target in $targets){$done=Clear-Old $target[1] $target[2];$total+=$done.bytes;$count+=$done.files;$parts[$target[0]]+=$done.bytes}
  $size={param($bytes) if($bytes -ge 1GB){'{0:N1} Go' -f ($bytes/1GB)}else{'{0:N0} Mo' -f ($bytes/1MB)}}
  $detail=@($parts.Keys|Where-Object{$parts[$_] -ge 1MB}|ForEach-Object{$_+' : '+(& $size $parts[$_])}) -join ' · '
  @{ok=$true;message='Nettoyage terminé : '+(& $size $total)+' libérés ('+$count+' fichiers).'+$(if($detail){' '+$detail+'.'}else{''})}|ConvertTo-Json -Compress
  exit
}
if($Operation -eq 'recovery'){
  # BitLocker recovery passwords, sent apart from the report so the poste record can give them back. Empty without administrator rights.
  $keys=@()
  try{$keys=@(Get-BitLockerVolume -ErrorAction Stop|ForEach-Object{$drive=[string]$_.MountPoint;$_.KeyProtector|Where-Object{[string]$_.KeyProtectorType -eq 'RecoveryPassword'}|ForEach-Object{@{drive=$drive;id=[string]$_.KeyProtectorId;key=[string]$_.RecoveryPassword}}})}catch{}
  @{keys=$keys}|ConvertTo-Json -Compress -Depth 4
  exit
}
if($Operation -eq 'fix'){
  # Fixed remediations, one branch per allowed name. Needs administrator rights; changes nothing otherwise.
  try{
    if(-not $admin){throw 'ADMIN_REQUIRED'}
    switch($Fix){
      'smb1'{Set-SmbServerConfiguration -EnableSMB1Protocol $false -Force -Confirm:$false;$message='SMBv1 désactivé.'}
      'rdp'{Set-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server' -Name fDenyTSConnections -Value 1;Disable-NetFirewallRule -DisplayGroup 'Remote Desktop','Bureau à distance' -ErrorAction SilentlyContinue;$message='Bureau à distance désactivé.'}
      'guest'{Get-Guest|Disable-LocalUser -ErrorAction Stop;$message='Compte invité désactivé.'}
      'autologon'{Set-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon' -Name AutoAdminLogon -Value '0';Remove-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon' -Name DefaultPassword -ErrorAction SilentlyContinue;$message='Ouverture de session automatique désactivée.'}
      'firewall-off'{Get-NetFirewallProfile|ForEach-Object{Set-NetFirewallProfile -Name $_.Name -Enabled False};$message='Pare-feu désactivé.'}
      'firewall-on'{Get-NetFirewallProfile|ForEach-Object{Set-NetFirewallProfile -Name $_.Name -Enabled True};$message='Pare-feu activé.'}
      'bitlocker'{
        # Resumes a suspended protection, else turns BitLocker on (TPM + recovery key). The agent then sends the key to the poste record.
        $drive=$env:SystemDrive;$volume=Get-BitLockerVolume -MountPoint $drive
        if([string]$volume.VolumeStatus -match 'FullyEncrypted|EncryptionInProgress'){Resume-BitLocker -MountPoint $drive|Out-Null}
        else{Enable-BitLocker -MountPoint $drive -EncryptionMethod XtsAes256 -UsedSpaceOnly -TpmProtector -SkipHardwareTest|Out-Null}
        $key=(Get-BitLockerVolume -MountPoint $drive).KeyProtector|Where-Object KeyProtectorType -eq 'RecoveryPassword'|Select-Object -First 1
        if(-not $key){Add-BitLockerKeyProtector -MountPoint $drive -RecoveryPasswordProtector|Out-Null;$key=(Get-BitLockerVolume -MountPoint $drive).KeyProtector|Where-Object KeyProtectorType -eq 'RecoveryPassword'|Select-Object -First 1}
        $message='BitLocker activé. La clé de récupération arrive dans la fiche du poste (Protection et conformité).'
      }
      {$_ -in 'asr-audit','asr-block','asr-off'}{
        $status=Get-MpComputerStatus -ErrorAction Stop
        if(-not $status.AMServiceEnabled -or [string]$status.AMRunningMode -in @('Passive','SxS Passive Mode','EDR Block Mode','Not running')){throw 'DEFENDER_INACTIVE'}
        $action=if($Fix -eq 'asr-block'){'Enabled'}elseif($Fix -eq 'asr-off'){'Disabled'}else{'AuditMode'}
        Add-MpPreference -AttackSurfaceReductionRules_Ids $asrRules -AttackSurfaceReductionRules_Actions @($asrRules|ForEach-Object{$action}) -ErrorAction Stop
        $message=if($Fix -eq 'asr-block'){'Règles anti-ransomware en blocage.'}elseif($Fix -eq 'asr-off'){'Règles anti-ransomware désactivées.'}else{'Règles anti-ransomware en mode audit.'}
      }
      default{throw 'UNKNOWN_FIX'}
    }
    @{ok=$true;message=$message+' Le prochain relevé confirmera le changement.'}|ConvertTo-Json -Compress
  }catch{@{ok=$false;code=if($_.Exception.Message -in 'ADMIN_REQUIRED','DEFENDER_INACTIVE'){$_.Exception.Message}else{'FIX_FAILED'};message=if($_.Exception.Message -eq 'ADMIN_REQUIRED'){'Cette correction nécessite les privilèges administrateur du service WolfGuard.'}elseif($_.Exception.Message -eq 'DEFENDER_INACTIVE'){'Windows Defender n est pas l antivirus actif : ces règles ne s appliqueraient pas.'}else{'Correction non confirmée par le système.'}}|ConvertTo-Json -Compress}
  exit
}
if($Operation -eq 'harden'){
  # Whole baseline in fixed steps. Each step is independent; the result lists what worked. Needs administrator rights.
  $steps=New-Object System.Collections.ArrayList
  function Add-Step($name,[scriptblock]$body){try{$detail=& $body;[void]$steps.Add(@{name=$name;ok=$true;detail=[string]$detail})}catch{$text=([string]$_.Exception.Message) -replace '\s+',' ';[void]$steps.Add(@{name=$name;ok=$false;detail=$text.Substring(0,[Math]::Min(60,$text.Length))})}}
  try{
    if(-not $admin){throw 'ADMIN_REQUIRED'}
    if(-not $NoFirewall){Add-Step 'Pare-feu' {Get-NetFirewallProfile|ForEach-Object{Set-NetFirewallProfile -Name $_.Name -Enabled True -DefaultInboundAction Block -NotifyOnListen False};'3 profils actifs'}}
    $defender=$false;try{$status=Get-MpComputerStatus -ErrorAction Stop;$defender=$status.AMServiceEnabled -and [string]$status.AMRunningMode -notin @('Passive','SxS Passive Mode','EDR Block Mode','Not running')}catch{}
    if($defender){
      Add-Step 'Microsoft Defender' {Set-MpPreference -DisableRealtimeMonitoring $false -DisableBehaviorMonitoring $false -DisableIOAVProtection $false -DisableScriptScanning $false -DisableBlockAtFirstSeen $false -MAPSReporting Advanced -SubmitSamplesConsent SendSafeSamples -PUAProtection Enabled -CloudBlockLevel High -CheckForSignaturesBeforeRunningScan $true -ErrorAction Stop;'temps réel, cloud, PUA'}
      Add-Step 'Protection réseau' {Set-MpPreference -EnableNetworkProtection Enabled -ErrorAction Stop;'activée'}
      if(-not $NoAsr){Add-Step 'Règles anti-ransomware' {Add-MpPreference -AttackSurfaceReductionRules_Ids $asrRules -AttackSurfaceReductionRules_Actions @($asrRules|ForEach-Object{'Enabled'}) -ErrorAction Stop;'en blocage'}}
    }else{[void]$steps.Add(@{name='Microsoft Defender';ok=$true;detail='inactif : un autre antivirus est en service'})}
    Add-Step 'SMBv1' {Set-SmbServerConfiguration -EnableSMB1Protocol $false -Force -Confirm:$false;'désactivé'}
    Add-Step 'Compte invité' {Get-Guest|Where-Object Enabled|Disable-LocalUser -ErrorAction Stop;'désactivé'}
    Add-Step 'Session automatique' {Set-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon' -Name AutoAdminLogon -Value '0';Remove-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon' -Name DefaultPassword -ErrorAction SilentlyContinue;'désactivée'}
    Add-Step 'SmartScreen' {Set-ItemProperty -Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer' -Name SmartScreenEnabled -Value 'Warn';'activé'}
    Add-Step 'Contrôle de compte (UAC)' {$key='HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System';if((Get-ItemProperty -Path $key).EnableLUA -ne 1){Set-ItemProperty -Path $key -Name EnableLUA -Value 1;'activé (redémarrage requis)'}else{'déjà actif'}}
    @{ok=$true;steps=@($steps)}|ConvertTo-Json -Depth 4 -Compress
  }catch{@{ok=$false;code=if($_.Exception.Message -eq 'ADMIN_REQUIRED'){'ADMIN_REQUIRED'}else{'ACTION_FAILED'};message=if($_.Exception.Message -eq 'ADMIN_REQUIRED'){'La protection complète nécessite les privilèges administrateur du service WolfGuard.'}else{'Windows n''a pas confirmé la configuration.'}}|ConvertTo-Json -Compress}
  exit
}
if($Operation -eq 'software'){
  # Installed programs from the uninstall registry keys: names and versions only, no paths, no user data.
  try{
    $paths='HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*','HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
    $rows=@(Get-ItemProperty -Path $paths -ErrorAction SilentlyContinue|Where-Object{$_.DisplayName -and -not $_.SystemComponent -and -not $_.ParentKeyName}|ForEach-Object{@{name=[string]$_.DisplayName;version=[string]$_.DisplayVersion;publisher=[string]$_.Publisher}})
    @{collectedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();total=$rows.Count;items=@($rows|Select-Object -First 1000)}|ConvertTo-Json -Depth 4 -Compress
  }catch{@{collectedAt=[DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds();total=0;items=@()}|ConvertTo-Json -Compress}
  exit
}
# Web filter: addresses and ranges are blocked by outbound rules of one dedicated group, recreated on each change.
if($Operation -eq 'webfilter'){
  try{
    if(-not $admin){throw 'ADMIN_REQUIRED'}
    $inputText=[Console]::In.ReadToEnd();if($inputText.Length -gt 60000){throw 'INVALID_POLICY'}
    $data=$inputText|ConvertFrom-Json
    $group='WolfGuard Web Filter'
    Get-NetFirewallRule -Group $group -ErrorAction SilentlyContinue|Remove-NetFirewallRule
    $list=@($data.addresses|Where-Object{[string]$_ -match '^[0-9a-f:./]+$'}|Select-Object -First 500)
    for($i=0;$i -lt $list.Count;$i+=100){
      $chunk=@($list[$i..([math]::Min($i+99,$list.Count-1))])
      New-NetFirewallRule -DisplayName ('WolfGuard Web Filter '+([int]($i/100)+1)) -Group $group -Direction Outbound -Action Block -RemoteAddress $chunk -Profile Any|Out-Null
    }
    @{ok=$true;count=$list.Count}|ConvertTo-Json -Compress
  }catch{@{ok=$false;code=if($_.Exception.Message -eq 'ADMIN_REQUIRED'){'ADMIN_REQUIRED'}else{'WEBFILTER_FAILED'};message='Le blocage des adresses IP a echoue sur ce poste.'}|ConvertTo-Json -Compress}
  exit
}
# Local DNS filter: the poste asks WolfGuard first (127.0.0.1 / ::1) and keeps its own servers behind it, so a stopped
# agent never leaves the poste without name resolution. 'capture' lists, 'apply' redirects, 'restore' puts the originals back.
if($Operation -eq 'dns'){
  try{
    if(-not $admin){throw 'ADMIN_REQUIRED'}
    $inputText=[Console]::In.ReadToEnd();if($inputText.Length -gt 60000){throw 'INVALID_POLICY'}
    $data=$inputText|ConvertFrom-Json
    $loopback=@{IPv4='127.0.0.1';IPv6='::1'}
    function Get-DnsRows{
      $rows=@()
      foreach($family in 'IPv4','IPv6'){
        foreach($entry in @(Get-DnsClientServerAddress -AddressFamily $family -ErrorAction SilentlyContinue)){
          if($entry.InterfaceAlias -like 'Loopback*'){continue}
          $servers=@($entry.ServerAddresses|Where-Object{$_ -and $_ -notlike 'fe80:*'})
          if(-not $servers.Count){continue}
          $adapter=Get-NetAdapter -InterfaceIndex $entry.InterfaceIndex -ErrorAction SilentlyContinue
          if(-not $adapter -or $adapter.Status -ne 'Up'){continue}
          $branch=if($family -eq 'IPv4'){'Tcpip'}else{'Tcpip6'}
          $key='HKLM:\SYSTEM\CurrentControlSet\Services\'+$branch+'\Parameters\Interfaces\'+$adapter.InterfaceGuid
          $static=$false;try{$static=[bool](Get-ItemProperty -Path $key -Name NameServer -ErrorAction Stop).NameServer}catch{}
          $rows+=@{index=[int]$entry.InterfaceIndex;family=$family;servers=$servers;static=$static}
        }
      }
      return ,$rows
    }
    if($data.action -eq 'capture'){
      @{ok=$true;interfaces=@(Get-DnsRows)}|ConvertTo-Json -Depth 5 -Compress
    }elseif($data.action -eq 'apply'){
      $changed=@()
      foreach($row in @(Get-DnsRows)){
        if($row.servers[0] -eq $loopback[$row.family]){continue}
        Set-DnsClientServerAddress -InterfaceIndex $row.index -ServerAddresses (@($loopback[$row.family])+@($row.servers))
        $changed+=$row
      }
      Clear-DnsClientCache
      @{ok=$true;interfaces=$changed}|ConvertTo-Json -Depth 5 -Compress
    }elseif($data.action -eq 'restore'){
      foreach($row in @($data.interfaces)){
        if($row.static){Set-DnsClientServerAddress -InterfaceIndex ([int]$row.index) -ServerAddresses @($row.servers)}
        else{Set-DnsClientServerAddress -InterfaceIndex ([int]$row.index) -ResetServerAddresses}
      }
      Clear-DnsClientCache
      @{ok=$true}|ConvertTo-Json -Compress
    }else{throw 'INVALID_POLICY'}
  }catch{@{ok=$false;code=if($_.Exception.Message -eq 'ADMIN_REQUIRED'){'ADMIN_REQUIRED'}else{'DNS_FAILED'};message='Le filtre DNS local n a pas pu configurer les serveurs DNS de ce poste.'}|ConvertTo-Json -Compress}
  exit
}
if($Operation -ne 'collect'){
  try{
    if($Operation -eq 'quick-scan'){throw 'USE_WOLFGUARD_ENGINE'}
    if(-not $admin){throw 'ADMIN_REQUIRED'}
    $inputText=[Console]::In.ReadToEnd();if($inputText.Length -gt 2048){throw 'INVALID_POLICY'}
    $policy=$inputText|ConvertFrom-Json
    if($policy.mode -ne 'protect'){throw 'INVALID_POLICY'}
    if($policy.firewall -eq $true){Get-NetFirewallProfile|Where-Object{-not $_.Enabled}|ForEach-Object{Set-NetFirewallProfile -Name $_.Name -Enabled True}}
    @{ok=$true;message='Politique WolfGuard reçue ; pare-feu vérifié. Le moteur WolfGuard applique sa surveillance indépendamment.'}|ConvertTo-Json -Compress
  }catch{@{ok=$false;code=if($_.Exception.Message -eq 'ADMIN_REQUIRED'){'ADMIN_REQUIRED'}else{'PROTECTION_ACTION_FAILED'};message='Le maintien du pare-feu nécessite les privilèges administrateur. La surveillance WolfGuard conserve sa propre politique.'}|ConvertTo-Json -Compress}
  exit
}
$report=@{supported=$true;provider='WolfGuard Antivirus / ClamAV';antivirus='unknown';realtime='unknown';firewall='unknown';signatures='unknown';signatureVersion='';canEnforce=$admin;events=@();warnings=@();inventory=@{};systemMonitor=@{scope='system';processes=0;services=0;connections=0;startupEntries=0;eventLogs=@();limitations=@()}}
try{
  $os=Get-CimInstance Win32_OperatingSystem
  $computer=Get-CimInstance Win32_ComputerSystem
  $cpu=Get-CimInstance Win32_Processor|Select-Object -First 1
  $network=@(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue|Where-Object{$_.IPAddress -notlike '127.*'}|Select-Object -First 20 -ExpandProperty IPAddress)
  $report.inventory=@{hostname=[Environment]::MachineName;username=[string]$computer.UserName;agentUser=$identity.Name;domain=[string]$computer.Domain;domainJoined=[bool]$computer.PartOfDomain;os=[string]$os.Caption;osVersion=[string]$os.Version;architecture=[string]$os.OSArchitecture;manufacturer=[string]$computer.Manufacturer;model=[string]$computer.Model;cpu=[string]$cpu.Name;logicalProcessors=[int]$computer.NumberOfLogicalProcessors;memoryBytes=[long]$computer.TotalPhysicalMemory;bootTime=$os.LastBootUpTime.ToUniversalTime().ToString('o');addresses=$network;drives=@(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3'|ForEach-Object{@{name=[string]$_.DeviceID;size=[long]$_.Size;free=[long]$_.FreeSpace}})}
}catch{$report.warnings+='Inventaire système partiellement indisponible.'}
try{
  # Network details: default gateway, IPv4 DNS servers and the active physical adapters (name, MAC address, link speed).
  $config=Get-NetIPConfiguration -ErrorAction Stop|Where-Object{$_.IPv4DefaultGateway}|Select-Object -First 1
  if($config){$report.inventory.gateway=[string]$config.IPv4DefaultGateway.NextHop;$report.inventory.dnsServers=@($config.DNSServer|Where-Object{$_.AddressFamily -eq 2}|ForEach-Object{$_.ServerAddresses}|Select-Object -First 4)}
  $report.inventory.adapters=@(Get-NetAdapter -Physical -ErrorAction Stop|Where-Object{$_.Status -eq 'Up'}|Select-Object -First 10|ForEach-Object{@{name=[string]$_.Name;mac=[string]$_.MacAddress;speed=[string]$_.LinkSpeed}})
}catch{}
try{$profiles=@(Get-NetFirewallProfile);if($profiles.Count){$report.firewall=if(@($profiles|Where-Object{-not $_.Enabled}).Count){'disabled'}else{'enabled'}}}catch{$report.warnings+='État du pare-feu indisponible.'}
# Security posture: read-only observations. The slow checks (BitLocker, TPM, updates, SMB) run only with -Deep, about once an hour; the agent keeps their last values. Anything that needs administrator rights stays "unknown" without them.
$posture=@{diskEncryption='unknown';secureBoot='unknown';tpm='unknown';pendingReboot='unknown';rdpEnabled='unknown';uacEnabled='unknown';autoLogon='unknown';guestEnabled='unknown';smb1Enabled='unknown';sshRootLogin='unknown';autoUpdates='unknown';lastUpdateAt=0;pendingUpdates=-1;listeningPorts=-1;localAdmins=-1;screenLockSeconds=-1}
try{$value=(Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server' -Name fDenyTSConnections -ErrorAction Stop).fDenyTSConnections;$posture.rdpEnabled=if($value -eq 0){'yes'}else{'no'}}catch{}
try{$system=Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System' -ErrorAction Stop;if($null -ne $system.EnableLUA){$posture.uacEnabled=if($system.EnableLUA -eq 1){'yes'}else{'no'}};$posture.screenLockSeconds=if($null -ne $system.InactivityTimeoutSecs){[int]$system.InactivityTimeoutSecs}else{0}}catch{}
try{$logon=(Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon' -ErrorAction Stop).AutoAdminLogon;$posture.autoLogon=if($logon -eq '1'){'yes'}else{'no'}}catch{}
try{$posture.pendingReboot=if((Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired') -or (Test-Path 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending')){'yes'}else{'no'}}catch{}
if($Deep){try{$fix=Get-HotFix -ErrorAction Stop|Where-Object{$_.InstalledOn}|Sort-Object InstalledOn -Descending|Select-Object -First 1;if($fix){$posture.lastUpdateAt=[DateTimeOffset]::new([DateTime]$fix.InstalledOn).ToUnixTimeMilliseconds()}}catch{}}
# Get-HotFix gives no date on some systems: read the Windows Update history, definition updates excluded.
if($Deep -and $posture.lastUpdateAt -eq 0){try{$row=(New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher().QueryHistory(0,300)|Where-Object{$_.ResultCode -eq 2 -and $_.Operation -eq 1 -and $_.Title -match 'KB\d' -and $_.Title -notmatch '2267602|890830|Defender'}|Sort-Object Date -Descending|Select-Object -First 1;if($row){$posture.lastUpdateAt=[DateTimeOffset]::new([DateTime]::SpecifyKind($row.Date,'Utc')).ToUnixTimeMilliseconds()}}catch{}}
# Offline search: reads what Windows Update already knows, no network scan. Defender definitions arrive daily and are not counted.
if($Deep){try{$searcher=(New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher();$searcher.Online=$false;$posture.pendingUpdates=@($searcher.Search("IsInstalled=0 and IsHidden=0 and Type='Software'").Updates|Where-Object{$_.Title -notmatch '2267602'}).Count}catch{}}
try{$auto=(Get-ItemProperty 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU' -ErrorAction Stop).NoAutoUpdate;$posture.autoUpdates=if($auto -eq 1){'no'}else{'yes'}}catch{$posture.autoUpdates='yes'}
if($Deep){try{$posture.secureBoot=if(Confirm-SecureBootUEFI -ErrorAction Stop){'yes'}else{'no'}}catch{}}
if($Deep){try{$tpm=Get-CimInstance -Namespace 'root\cimv2\security\microsofttpm' -ClassName Win32_Tpm -ErrorAction Stop|Select-Object -First 1;if($tpm){$posture.tpm=if($tpm.IsEnabled_InitialValue -and $tpm.IsActivated_InitialValue){'yes'}else{'no'}}}catch{}}
if($Deep){try{$volume=Get-BitLockerVolume -MountPoint $env:SystemDrive -ErrorAction Stop;$posture.diskEncryption=if([string]$volume.ProtectionStatus -in @('On','1')){'yes'}else{'no'}}catch{}}
if($Deep){try{$guest=Get-Guest;if($guest){$posture.guestEnabled=if($guest.Enabled){'yes'}else{'no'}}}catch{}}
if($Deep){try{$posture.smb1Enabled=if((Get-SmbServerConfiguration -ErrorAction Stop).EnableSMB1Protocol){'yes'}else{'no'}}catch{}}
try{$posture.listeningPorts=@(Get-NetTCPConnection -State Listen -ErrorAction Stop).Count}catch{}
if($Deep){try{$posture.localAdmins=@(Get-LocalGroupMember -SID 'S-1-5-32-544' -ErrorAction Stop).Count}catch{}}
try{
  $status=Get-MpComputerStatus -ErrorAction Stop
  if($status.AMServiceEnabled -and [string]$status.AMRunningMode -notin @('Passive','SxS Passive Mode','EDR Block Mode','Not running')){
    $pref=Get-MpPreference -ErrorAction Stop;$ids=@($pref.AttackSurfaceReductionRules_Ids|ForEach-Object{([string]$_).ToUpper()});$actions=@($pref.AttackSurfaceReductionRules_Actions)
    $modes=@(foreach($rule in $asrRules){$index=[array]::IndexOf($ids,$rule);if($index -ge 0){[int]$actions[$index]}else{0}})
    $posture.asrMode=if(@($modes|Where-Object{$_ -ne 1}).Count -eq 0){'block'}elseif(@($modes|Where-Object{$_ -eq 0}).Count -eq 0){'audit'}else{'off'}
  }
}catch{}
if($Deep){
  # Static hardware details: collected about once an hour and kept by the agent between runs.
  try{
    $gpus=@(Get-CimInstance Win32_VideoController -ErrorAction Stop|Where-Object{$_.Name -and $_.Name -notmatch 'Basic Display|Remote Display|Mirror'}|Select-Object -First 4|ForEach-Object{@{name=[string]$_.Name;memoryBytes=[long]$(if($_.AdapterRAM -gt 0){$_.AdapterRAM}else{0});driver=[string]$_.DriverVersion}})
    $bios=Get-CimInstance Win32_BIOS -ErrorAction Stop|Select-Object -First 1
    $board=Get-CimInstance Win32_BaseBoard -ErrorAction Stop|Select-Object -First 1
    $modules=@(Get-CimInstance Win32_PhysicalMemory -ErrorAction Stop|Select-Object -First 16|ForEach-Object{@{capacity=[long]$_.Capacity;speed=[int]$(if($_.ConfiguredClockSpeed){$_.ConfiguredClockSpeed}else{$_.Speed});manufacturer=[string]$_.Manufacturer}})
    $slots=[int](Get-CimInstance Win32_PhysicalMemoryArray -ErrorAction Stop|Measure-Object -Property MemoryDevices -Sum).Sum
    $enclosure=Get-CimInstance Win32_SystemEnclosure -ErrorAction Stop|Select-Object -First 1
    $kind=if($enclosure.ChassisTypes|Where-Object{$_ -in 8,9,10,11,12,14,18,21,31,32}){'Portable'}elseif($enclosure.ChassisTypes|Where-Object{$_ -in 3,4,5,6,7,15,16,24,35}){'Poste fixe'}else{''}
    $disks=@(Get-PhysicalDisk -ErrorAction SilentlyContinue|Select-Object -First 8|ForEach-Object{@{name=[string]$_.FriendlyName;kind=[string]$_.MediaType;size=[long]$_.Size;health=[string]$_.HealthStatus}})
    $battery=Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue|Select-Object -First 1
    $os2=Get-CimInstance Win32_OperatingSystem -ErrorAction Stop
    $report.inventoryExtra=@{gpus=$gpus;biosVersion=[string]$bios.SMBIOSBIOSVersion;biosDate=if($bios.ReleaseDate){$bios.ReleaseDate.ToString('yyyy-MM-dd')}else{''};serialNumber=[string]$bios.SerialNumber;boardModel=([string]$board.Manufacturer+' '+[string]$board.Product).Trim();chassis=$kind;firmware=if($env:firmware_type){[string]$env:firmware_type}else{''};memoryModules=$modules;memorySlots=$slots;physicalDisks=$disks;battery=if($battery){@{percent=[int]$battery.EstimatedChargeRemaining;status=switch([int]$battery.BatteryStatus){1{'Sur batterie'}2{'Sur secteur'}3{'Chargée'}4{'Faible'}5{'Critique'}6{'En charge'}default{'Inconnu'}}}}else{$null};installDate=if($os2.InstallDate){$os2.InstallDate.ToString('yyyy-MM-dd')}else{''};timeZone=[string](Get-TimeZone).Id}
  }catch{}
}
$report.posture=$posture
# Reputation: a valid signature with an extended validation certificate (a vetted company). A file name alone proves
# nothing; Windows and Office tools carry no such certificate, so what they start is still reported.
function Test-Reputable([string]$Path){
  try{$signature=Get-AuthenticodeSignature -LiteralPath $Path -ErrorAction Stop;[string]$signature.Status -eq 'Valid' -and [string]$signature.SignerCertificate.Subject -match 'OID\.2\.5\.4\.15='}catch{$false}
}
# System observations are independent of the antivirus file traversal. No
# command line or user document content is uploaded with these observations.
try{
  $processes=@(Get-CimInstance Win32_Process);$report.systemMonitor.processes=$processes.Count
  $byId=@{};foreach($process in $processes){$byId[[int]$process.ProcessId]=$process}
  foreach($process in $processes){
    $parent=$byId[[int]$process.ParentProcessId]
    $shell=$process.Name -match '^(powershell|pwsh|cmd|wscript|cscript|mshta)\.exe$'
    $office=$parent -and $parent.Name -match '^(winword|excel|powerpnt|outlook)\.exe$'
    $encoded=$process.Name -match '^(powershell|pwsh)\.exe$' -and $process.CommandLine -match '(?i)\s-(enc|encodedcommand)\s'
    # Shells started by WolfGuard itself (terminal, updates, web filter) are not suspicious: their parent runs from a
    # WolfGuardAgent folder, the user's or the machine's. Any other parent is still reported.
    $ours=$parent -and ([string]$parent.ExecutablePath) -match '\\WolfGuardAgent\\'
    if($shell -and ($office -or $encoded) -and -not $ours -and $process.ParentProcessId -ne $byId[$PID].ParentProcessId -and -not (Test-Reputable ([string]$parent.ExecutablePath))){
      # Exclude our own fixed inventory shell; its command uses -File, never -EncodedCommand.
      $when=if($process.CreationDate){$process.CreationDate.ToUniversalTime().ToString('o')}else{(Get-Date).ToUniversalTime().ToString('o')}
      $report.events+=@{id='wolfguard-process:'+([string]$process.ProcessId)+':'+$when;occurredAt=$when;provider='WolfGuard · surveillance système';title=if($office){'Interpréteur lancé par une application Office'}else{'Commande PowerShell encodée à vérifier'};resource=[string]$process.ExecutablePath;detail='Observation comportementale à examiner, sans verdict de malveillance. Processus : '+$process.Name+' ; parent : '+$parent.Name;status='alert';severity=if($office){'medium'}else{'low'}}
    }
  }
}catch{$report.systemMonitor.limitations+='Inventaire des processus indisponible.'}
try{$report.systemMonitor.services=@(Get-CimInstance Win32_Service -Property Name,State).Count}catch{$report.systemMonitor.limitations+='Inventaire des services indisponible.'}
try{$report.systemMonitor.connections=@(Get-NetTCPConnection -State Established -ErrorAction Stop).Count}catch{$report.systemMonitor.limitations+='Inventaire des connexions indisponible.'}
try{$report.systemMonitor.startupEntries=@(Get-CimInstance Win32_StartupCommand).Count}catch{$report.systemMonitor.limitations+='Inventaire du démarrage indisponible.'}
# Only relevant alerts: failed logons are grouped by source and reported once, when a network source keeps failing (see below).
$failures=@()
foreach($log in @(@{Name='System';Ids=@(7045,7040,104)},@{Name='Security';Ids=@(1102,4720,4732,4625)})){
  try{
    $logErrors=@()
    $rows=@(Get-WinEvent -FilterHashtable @{LogName=$log.Name;Id=$log.Ids;StartTime=(Get-Date).AddMinutes(-2)} -MaxEvents 30 -ErrorAction SilentlyContinue -ErrorVariable logErrors)
    if(@($logErrors|Where-Object{$_.FullyQualifiedErrorId -notlike 'NoMatchingEventsFound*'}).Count){throw 'LOG_UNAVAILABLE'}
    $report.systemMonitor.eventLogs+= $log.Name
    foreach($row in $rows){
      if($row.Id -eq 4625){$failures+=$row;continue}
      $title=switch($row.Id){7045{'Nouveau service système installé'}7040{'Mode de démarrage du service modifié'}104{'Journal système effacé'}1102{'Journal de sécurité effacé'}4720{'Compte utilisateur créé'}4732{'Membre ajouté à un groupe local'}4625{'Échec de connexion au système'}default{'Événement système'}}
      # 7040 (start type changed) is routine (updates, installers): not a security event.
      if($row.Id -eq 7040){continue}
      $important=$row.Id -in @(104,1102,4625,7045,4720,4732)
      $report.events+=@{id='wolfguard-log:'+$log.Name+':'+$row.RecordId+':'+$row.TimeCreated.ToUniversalTime().ToString('o');occurredAt=$row.TimeCreated.ToUniversalTime().ToString('o');provider='WolfGuard · journal '+$log.Name;title=$title;resource='';detail=([string]$row.Message).Substring(0,[Math]::Min(1600,([string]$row.Message).Length));status=if($important){'alert'}else{'info'};severity=if($important){'medium'}else{'info'}}
    }
  }catch{$report.systemMonitor.limitations+='Journal '+$log.Name+' inaccessible avec les droits du compte de service.'}
}
try{
  # Failed logons are routine on any Windows machine (lock screen, mistyped passwords). A burst of at least five network
  # or remote-desktop failures from one address within the observed window is the pattern worth an alert.
  $bursts=@($failures|Where-Object{[int]$_.Properties[10].Value -in 3,10}|Group-Object{[string]$_.Properties[19].Value})
  foreach($burst in $bursts){
    if($burst.Count -ge 5 -and $burst.Name -and $burst.Name -notin @('-','::1','127.0.0.1')){
      $bucket=[math]::Floor([DateTimeOffset]::UtcNow.ToUnixTimeSeconds()/600)
      $report.events+=@{id='wolfguard-bruteforce:'+$burst.Name+':'+$bucket;occurredAt=(Get-Date).ToUniversalTime().ToString('o');provider='WolfGuard · journal Security';title='Tentatives de connexion répétées depuis une même adresse';resource=[string]$burst.Name;detail=[string]$burst.Count+' échecs de connexion réseau en moins de 2 minutes depuis '+$burst.Name+'. Possible tentative de deviner un mot de passe.';status='alert';severity='high'}
    }
  }
}catch{}
$report.events=@($report.events|Select-Object -First 100)
$report|ConvertTo-Json -Depth 8 -Compress
