param([ValidateSet('collect','software','recovery','clean','fix','tool','enable-protection','harden','quick-scan','webfilter','dns')][string]$Operation='collect',[ValidateSet('','smb1','rdp','guest','autologon','asr-audit','asr-block','asr-off','firewall-off','firewall-on','bitlocker','cfa-on','usb-block','usb-allow')][string]$Fix='',[ValidateSet('','services','processes','events','updates','admins','svc-start','svc-stop','svc-restart','proc-kill','winget-upgrade','winget-install','winget-uninstall','winget-fix','windows-update')][string]$Tool='',[ValidatePattern('^[A-Za-z0-9_.+-]{0,100}$')][string]$Arg='',[switch]$Deep,[switch]$NoAsr,[switch]$NoFirewall)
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
      'firewall-off'{if(Test-Path 'HKLM:\SOFTWARE\WolfGuard\Isolation'){throw 'ISOLATED'};Get-NetFirewallProfile|ForEach-Object{Set-NetFirewallProfile -Name $_.Name -Enabled False};$message='Pare-feu désactivé.'}
      'firewall-on'{Get-NetFirewallProfile|ForEach-Object{Set-NetFirewallProfile -Name $_.Name -Enabled True};$message='Pare-feu activé.'}
      'cfa-on'{Set-MpPreference -EnableControlledFolderAccess Enabled -ErrorAction Stop;$message='Dossiers protégés activés : seuls les logiciels reconnus peuvent modifier Documents, Images et Bureau.'}
      # USB storage driver: 4 = not loaded (keys and disks refused, keyboards and mice unaffected), 3 = loaded on demand.
      'usb-block'{Set-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Services\USBSTOR' -Name Start -Value 4 -ErrorAction Stop;$message='Clés et disques USB bloqués pour les prochains branchements.'}
      'usb-allow'{Set-ItemProperty -Path 'HKLM:\SYSTEM\CurrentControlSet\Services\USBSTOR' -Name Start -Value 3 -ErrorAction Stop;$message='Clés et disques USB de nouveau autorisés.'}
      'bitlocker'{
        # Resumes a suspended protection, else turns BitLocker on (TPM + recovery key). The agent then sends the key to the poste record.
        $drive=$env:SystemDrive;$volume=Get-BitLockerVolume -MountPoint $drive
        if([string]$volume.VolumeStatus -match 'FullyEncrypted|EncryptionInProgress'){Resume-BitLocker -MountPoint $drive|Out-Null}
        else{Enable-BitLocker -MountPoint $drive -EncryptionMethod XtsAes256 -UsedSpaceOnly -TpmProtector -SkipHardwareTest|Out-Null}
        $key=(Get-BitLockerVolume -MountPoint $drive).KeyProtector|Where-Object KeyProtectorType -eq 'RecoveryPassword'|Select-Object -First 1
        if(-not $key){Add-BitLockerKeyProtector -MountPoint $drive -RecoveryPasswordProtector|Out-Null;$key=(Get-BitLockerVolume -MountPoint $drive).KeyProtector|Where-Object KeyProtectorType -eq 'RecoveryPassword'|Select-Object -First 1}
        # The lost mode removes the TPM protector: without it the key is asked at every start.
        if(-not @((Get-BitLockerVolume -MountPoint $drive).KeyProtector|Where-Object{[string]$_.KeyProtectorType -like 'Tpm*'}).Count){Add-BitLockerKeyProtector -MountPoint $drive -TpmProtector|Out-Null}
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
function Get-Short([string]$Text,[int]$Max){$Text=($Text -replace '\s+',' ').Trim();if($Text.Length -gt $Max){$Text.Substring(0,$Max)}else{$Text}}
function Find-Winget{
  $command=Get-Command winget.exe -ErrorAction SilentlyContinue;if($command){return $command.Source}
  # The SYSTEM account has no winget on its PATH: take the newest App Installer folder.
  $found=@(Get-ChildItem "$env:ProgramFiles\WindowsApps\Microsoft.DesktopAppInstaller_*_x64__8wekyb3d8bbwe\winget.exe" -ErrorAction SilentlyContinue|Sort-Object {[version]($_.Directory.Name -split '_')[1]})
  if($found.Count){return $found[-1].FullName};return $null
}
# winget prints a text table only: columns are cut at the positions of the header words, above the line of dashes.
function Read-WingetTable($Lines){
  $Lines=@($Lines|ForEach-Object{([string]$_ -split "`r")[-1]})
  $rule=-1;for($i=0;$i -lt $Lines.Count;$i++){if($Lines[$i] -match '^-{10,}\s*$'){$rule=$i;break}}
  if($rule -lt 1 -or $rule -ge $Lines.Count-1){return @()}
  $starts=@([regex]::Matches($Lines[$rule-1],'(?<=^|\s)\S')|ForEach-Object{$_.Index})
  if($starts.Count -lt 4){return @()}
  $rows=@()
  foreach($line in $Lines[($rule+1)..($Lines.Count-1)]){
    if($line.Length -le $starts[3]){continue}
    $cells=for($n=0;$n -lt 4;$n++){$to=if($n+1 -lt $starts.Count){[math]::Min($starts[$n+1],$line.Length)}else{$line.Length};$line.Substring($starts[$n],[math]::Max(0,$to-$starts[$n])).Trim()}
    if($cells[1] -notmatch '^[A-Za-z0-9][A-Za-z0-9_.+-]{0,99}$' -or -not $cells[3]){continue}
    $rows+=@{name=$cells[0];id=$cells[1];version=$cells[2];available=$cells[3]}
  }
  return $rows
}
if($Operation -eq 'tool'){
  # Maintenance tools: one fixed branch per name. The argument matched a strict pattern on the server, in the agent
  # and in ValidatePattern above, and is always passed as one argument, never through a command line string.
  try{
    if(-not $admin){throw 'ADMIN_REQUIRED'}
    $rows=@();$code='DONE';$detail=''
    switch($Tool){
      'services'{$rows=@(Get-CimInstance Win32_Service|Sort-Object DisplayName|ForEach-Object{@{name=[string]$_.Name;label=[string]$_.DisplayName;state=[string]$_.State;start=[string]$_.StartMode}})}
      'processes'{$rows=@(Get-Process|Sort-Object WorkingSet64 -Descending|Select-Object -First 300|ForEach-Object{@{pid=[int]$_.Id;name=[string]$_.ProcessName;memory=[long]$_.WorkingSet64;cpu=[math]::Round([double]$_.CPU,1);path=[string]$_.Path}})}
      'events'{$rows=@(Get-WinEvent -FilterHashtable @{LogName=$Arg;Level=1,2,3;StartTime=(Get-Date).AddDays(-3)} -MaxEvents 200 -ErrorAction SilentlyContinue|ForEach-Object{@{at=$_.TimeCreated.ToString('o');level=[int]$_.Level;source=[string]$_.ProviderName;id=[int]$_.Id;message=(Get-Short ([string]$_.Message) 280)}})}
      'admins'{
        try{$rows=@(Get-LocalGroupMember -SID 'S-1-5-32-544'|ForEach-Object{@{name=[string]$_.Name;kind=[string]$_.ObjectClass;source=[string]$_.PrincipalSource}})}
        catch{
          # Get-LocalGroupMember fails when the group holds a deleted domain account: read it through ADSI instead.
          $group=(New-Object Security.Principal.SecurityIdentifier 'S-1-5-32-544').Translate([Security.Principal.NTAccount]).Value.Split('\')[-1]
          $rows=@(([ADSI]"WinNT://./$group,group").Invoke('Members')|ForEach-Object{$path=[string]$_.GetType().InvokeMember('ADsPath','GetProperty',$null,$_,$null);@{name=($path -replace '^WinNT://','' -replace '/','\');kind=[string]$_.GetType().InvokeMember('Class','GetProperty',$null,$_,$null);source=''}})
        }
      }
      'updates'{
        $found=(New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher().Search("IsInstalled=0 and IsHidden=0 and Type='Software'").Updates
        $rows=@($found|ForEach-Object{@{source='windows';name=[string]$_.Title;id='';version='';available='';size=[long]$_.MaxDownloadSize}})
        $winget=Find-Winget
        # Windows PowerShell turns a native program's error output into a stopping error under 'Stop'.
        $ErrorActionPreference='Continue'
        if($winget){$rows+=@(Read-WingetTable (& $winget upgrade --include-unknown --accept-source-agreements --disable-interactivity 2>$null)|ForEach-Object{$_.source='winget';$_})}else{$detail='NO_WINGET'}
      }
      {$_ -in 'svc-start','svc-stop','svc-restart'}{
        $service=Get-Service -Name $Arg
        switch($Tool){'svc-start'{Start-Service -InputObject $service}'svc-stop'{Stop-Service -InputObject $service -Force}'svc-restart'{Restart-Service -InputObject $service -Force}}
        $detail=[string](Get-Service -Name $Arg).Status
      }
      'proc-kill'{
        $process=Get-Process -Id ([int]$Arg)
        $parent=(Get-CimInstance Win32_Process -Filter "ProcessId=$PID").ParentProcessId
        # Ending one of these stops Windows or the agent itself.
        if($process.Id -le 4 -or $process.Id -eq $parent -or $process.ProcessName -in 'csrss','wininit','smss','lsass','services','winlogon','Registry','Memory Compression'){throw 'PROTECTED_PROCESS'}
        Stop-Process -InputObject $process -Force;$detail=[string]$process.ProcessName
      }
      {$_ -like 'winget-*'}{
        $winget=Find-Winget;if(-not $winget){throw 'NO_WINGET'}
        $verb=$Tool.Substring(7);$ErrorActionPreference='Continue'
        if($verb -eq 'fix'){
          # The argument is the name of the program in base64url (cut at 60 bytes): winget gives the identifier.
          $name=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Arg.Replace('-','+').Replace('_','/').PadRight([math]::Ceiling($Arg.Length/4)*4,'='))).TrimEnd([char]0xFFFD).Trim()
          $found=@(Read-WingetTable (& $winget upgrade --include-unknown --accept-source-agreements --disable-interactivity 2>$null)|Where-Object{$short=$_.name.TrimEnd([char]0x2026).Trim();$short.Length -ge 3 -and ($name.StartsWith($short,'OrdinalIgnoreCase') -or $short.StartsWith($name,'OrdinalIgnoreCase'))})
          if($found.Count -ne 1){throw $(if($found.Count){'AMBIGUOUS'}else{'NO_UPDATE'})}
          $verb='upgrade';$Arg=$found[0].id
        }
        $extra=if($verb -eq 'uninstall'){@()}else{@('--accept-package-agreements')}
        $output=@(& $winget $verb --id $Arg --exact --silent --accept-source-agreements --disable-interactivity @extra 2>&1)
        $detail=Get-Short ((@($output|ForEach-Object{([string]$_ -split "`r")[-1]}|Where-Object{$_ -match '\w'})|Select-Object -Last 2) -join ' ') 280
        if($LASTEXITCODE -ne 0){$code='FAILED'}
      }
      'windows-update'{
        $session=New-Object -ComObject Microsoft.Update.Session
        $list=New-Object -ComObject Microsoft.Update.UpdateColl
        foreach($update in $session.CreateUpdateSearcher().Search("IsInstalled=0 and IsHidden=0 and Type='Software'").Updates){if(-not $update.InstallationBehavior.CanRequestUserInput){if(-not $update.EulaAccepted){$update.AcceptEula()};[void]$list.Add($update)}}
        if($list.Count){
          $download=$session.CreateUpdateDownloader();$download.Updates=$list;[void]$download.Download()
          $installer=$session.CreateUpdateInstaller();$installer.Updates=$list;$result=$installer.Install()
          for($i=0;$i -lt $list.Count;$i++){$rows+=@{name=[string]$list.Item($i).Title;result=[int]$result.GetUpdateResult($i).ResultCode}}
          # The poste is never restarted from here: the user keeps their open work.
          if($result.RebootRequired){$detail='REBOOT'}
          if($result.ResultCode -ne 2){$code='PARTIAL'}
        }else{$code='NOTHING'}
      }
    }
    @{ok=($code -ne 'FAILED');code=$code;detail=$detail;rows=$rows}|ConvertTo-Json -Depth 4 -Compress
  }catch{@{ok=$false;code='FAILED';detail=(Get-Short ([string]$_.Exception.Message) 280);rows=@()}|ConvertTo-Json -Compress}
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
    $inputText=[Console]::In.ReadToEnd();if($inputText.Length -gt 200000){throw 'INVALID_POLICY'}
    $data=$inputText|ConvertFrom-Json
    $group='WolfGuard Web Filter'
    # New rules first, old ones after: a failure never leaves the poste without its blocked addresses.
    $old=@(Get-NetFirewallRule -Group $group -ErrorAction SilentlyContinue)
    $list=@($data.addresses|Where-Object{[string]$_ -match '^[0-9a-f:./]+$'}|Select-Object -First 5500)
    for($i=0;$i -lt $list.Count;$i+=100){
      $chunk=@($list[$i..([math]::Min($i+99,$list.Count-1))])
      New-NetFirewallRule -DisplayName ('WolfGuard Web Filter '+([int]($i/100)+1)) -Group $group -Direction Outbound -Action Block -RemoteAddress $chunk -Profile Any|Out-Null
    }
    if($old.Count){
      # A rule that is already gone is fine; one that stays is not.
      $old|Remove-NetFirewallRule -ErrorAction SilentlyContinue
      $names=@($old|ForEach-Object{$_.Name})
      if(@(Get-NetFirewallRule -Group $group -ErrorAction SilentlyContinue|Where-Object{$names -contains $_.Name}).Count){throw 'anciennes regles non retirees'}
    }
    @{ok=$true;count=$list.Count}|ConvertTo-Json -Compress
  }catch{@{ok=$false;code=if($_.Exception.Message -eq 'ADMIN_REQUIRED'){'ADMIN_REQUIRED'}else{'WEBFILTER_FAILED'};message=('Le blocage des adresses IP a echoue : '+([string]$_.Exception.Message -replace '\s+',' '))}|ConvertTo-Json -Compress}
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
try{$posture.usbStorageBlocked=if((Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\USBSTOR' -Name Start -ErrorAction Stop).Start -eq 4){'yes'}else{'no'}}catch{}
try{$posture.networkIsolated=if(Test-Path 'HKLM:\SOFTWARE\WolfGuard\Isolation'){'yes'}else{'no'}}catch{}
try{$ppl=(Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Control\Lsa' -ErrorAction Stop).RunAsPPL;$posture.lsassProtected=if($ppl -in 1,2){'yes'}else{'no'}}catch{}
try{$multicast=Get-ItemProperty 'HKLM:\SOFTWARE\Policies\Microsoft\Windows NT\DNSClient' -ErrorAction SilentlyContinue;$posture.llmnrDisabled=if($multicast -and $multicast.EnableMulticast -eq 0){'yes'}else{'no'}}catch{}
try{$posture.listeningPorts=@(Get-NetTCPConnection -State Listen -ErrorAction Stop).Count}catch{}
if($Deep){try{$posture.localAdmins=@(Get-LocalGroupMember -SID 'S-1-5-32-544' -ErrorAction Stop).Count}catch{}}
try{
  $status=Get-MpComputerStatus -ErrorAction Stop
  if($status.AMServiceEnabled -and [string]$status.AMRunningMode -notin @('Passive','SxS Passive Mode','EDR Block Mode','Not running')){
    $pref=Get-MpPreference -ErrorAction Stop;$ids=@($pref.AttackSurfaceReductionRules_Ids|ForEach-Object{([string]$_).ToUpper()});$actions=@($pref.AttackSurfaceReductionRules_Actions)
    $modes=@(foreach($rule in $asrRules){$index=[array]::IndexOf($ids,$rule);if($index -ge 0){[int]$actions[$index]}else{0}})
    $posture.asrMode=if(@($modes|Where-Object{$_ -ne 1}).Count -eq 0){'block'}elseif(@($modes|Where-Object{$_ -eq 0}).Count -eq 0){'audit'}else{'off'}
    $posture.cfaEnabled=if([int]$pref.EnableControlledFolderAccess -eq 1){'yes'}else{'no'}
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
    $disks=@(Get-PhysicalDisk -ErrorAction SilentlyContinue|Select-Object -First 8|ForEach-Object{@{name=[string]$_.FriendlyName;kind=[string]$_.MediaType;size=[long]$_.Size;health=[string]$_.HealthStatus}+$(
      # SMART counters: percentage of the rated endurance used, and temperature. Not every disk or driver reports them.
      $counter=Get-StorageReliabilityCounter -PhysicalDisk $_ -ErrorAction SilentlyContinue
      @{wear=if($counter -and $null -ne $counter.Wear){[int]$counter.Wear}else{-1};temperature=if($counter -and $counter.Temperature){[int]$counter.Temperature}else{-1}}
    )})
    $battery=Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue|Select-Object -First 1
    # Wear: capacity when fully charged today against the capacity it was designed for.
    $batteryHealth=-1;try{$design=[long](Get-CimInstance -Namespace rootwmi -ClassName BatteryStaticData -ErrorAction Stop|Select-Object -First 1).DesignedCapacity;$full=[long](Get-CimInstance -Namespace rootwmi -ClassName BatteryFullChargedCapacity -ErrorAction Stop|Select-Object -First 1).FullChargedCapacity;if($design -gt 0 -and $full -gt 0){$batteryHealth=[int][math]::Min(100,[math]::Round($full*100/$design))}}catch{}
    $os2=Get-CimInstance Win32_OperatingSystem -ErrorAction Stop
    $report.inventoryExtra=@{gpus=$gpus;biosVersion=[string]$bios.SMBIOSBIOSVersion;biosDate=if($bios.ReleaseDate){$bios.ReleaseDate.ToString('yyyy-MM-dd')}else{''};serialNumber=[string]$bios.SerialNumber;boardModel=([string]$board.Manufacturer+' '+[string]$board.Product).Trim();chassis=$kind;firmware=if($env:firmware_type){[string]$env:firmware_type}else{''};memoryModules=$modules;memorySlots=$slots;physicalDisks=$disks;battery=if($battery){@{health=$batteryHealth;percent=[int]$battery.EstimatedChargeRemaining;status=switch([int]$battery.BatteryStatus){1{'Sur batterie'}2{'Sur secteur'}3{'Chargée'}4{'Faible'}5{'Critique'}6{'En charge'}default{'Inconnu'}}}}else{$null};installDate=if($os2.InstallDate){$os2.InstallDate.ToString('yyyy-MM-dd')}else{''};timeZone=[string](Get-TimeZone).Id}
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
  try{$report.systemMonitor.cpuLoad=[int](@(Get-CimInstance Win32_Processor -Property LoadPercentage|Measure-Object LoadPercentage -Average).Average);$memoryState=Get-CimInstance Win32_OperatingSystem -Property TotalVisibleMemorySize,FreePhysicalMemory;$report.systemMonitor.memoryUsed=[int][math]::Round(100-$memoryState.FreePhysicalMemory*100/$memoryState.TotalVisibleMemorySize)}catch{}
  # Most PCs expose no thermal zone through ACPI: the value then stays unknown.
  try{$zone=@(Get-CimInstance -Namespace rootwmi -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction Stop|Where-Object{$_.CurrentTemperature -gt 2732}|Sort-Object CurrentTemperature -Descending)[0];if($zone){$report.systemMonitor.temperature=[int][math]::Round($zone.CurrentTemperature/10-273.15)}}catch{}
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
# A new service is routine (games, drivers of known publishers): only a risky one is worth an alert.
# Known vulnerable drivers (used to take over Windows), a missing or unsigned file, or a file in a user folder.
$vulnerableDrivers='rtcore64','rtcore32','gdrv','dbutil_2_3','iqvw64e','asrdrv10x','asrdrv','cpuz141','cpuz_x64','winring0x64','winring0','mhyprot2','hwrwdrv','capcom','asio3','phymemx64','kprocesshacker'
function Get-ServiceRisk($row){
  try{
    $image=[string]$row.Properties[1].Value
    $path=if($image -match '^\s*"([^"]+)"'){$Matches[1]}elseif($image -match '^\s*(.+?\.(?:sys|exe))(\s|$)'){$Matches[1]}else{$image.Trim()}
    $path=[Environment]::ExpandEnvironmentVariables(($path -replace '^\\\?\?\\','' -replace '^\\SystemRoot',$env:SystemRoot -replace '^system32',($env:SystemRoot+'\system32')))
    $name=[IO.Path]::GetFileNameWithoutExtension($path).ToLower()
    if($name -in $vulnerableDrivers){return @{title='Pilote vulnérable installé';why='Le pilote '+$name+' est connu pour permettre de prendre le contrôle de Windows.';severity='high'}}
    if(-not (Test-Path -LiteralPath $path -PathType Leaf)){return @{title='Service suspect installé';why='Son fichier est introuvable : '+$path;severity='medium'}}
    $signature=Get-AuthenticodeSignature -LiteralPath $path -ErrorAction Stop
    if($signature.Status -ne 'Valid'){return @{title='Service suspect installé';why='Fichier non signé ou signature invalide ('+$signature.Status+') : '+$path;severity='medium'}}
    if($path -match '\\(Users|Temp)\\'){return @{title='Service suspect installé';why='Fichier signé mais placé dans un dossier utilisateur : '+$path;severity='medium'}}
    return $null
  }catch{return @{title='Service installé, non vérifié';why='La vérification du fichier a échoué.';severity='medium'}}
}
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
      $title=switch($row.Id){7045{'Nouveau service système installé'}7040{'Mode de démarrage du service modifié'}104{'Journal système effacé'}1102{'Journal de sécurité effacé'}4720{'Compte utilisateur créé'}4732{if([string]$row.Properties[4].Value -eq 'S-1-5-32-544'){'Nouvel administrateur local'}else{'Membre ajouté à un groupe local'}}4625{'Échec de connexion au système'}default{'Événement système'}}
      # 7040 (start type changed) is routine (updates, installers): not a security event.
      if($row.Id -eq 7040){continue}
      $risk=$null;if($row.Id -eq 7045){$risk=Get-ServiceRisk $row;if(-not $risk){continue}}
      if($risk){$title=$risk.title}
      $important=$row.Id -in @(104,1102,4625,7045,4720,4732)
      $report.events+=@{id='wolfguard-log:'+$log.Name+':'+$row.RecordId+':'+$row.TimeCreated.ToUniversalTime().ToString('o');occurredAt=$row.TimeCreated.ToUniversalTime().ToString('o');provider='WolfGuard · journal '+$log.Name;title=$title;resource='';detail=(if($risk){$risk.why+' '}else{''})+([string]$row.Message).Substring(0,[Math]::Min(1500,([string]$row.Message).Length));status=if($important){'alert'}else{'info'};severity=if($risk){$risk.severity}elseif($title -eq 'Nouvel administrateur local'){'high'}elseif($important){'medium'}else{'info'}}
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
