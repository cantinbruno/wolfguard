"""Build the public agent from an explicit source allowlist, without credentials."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import hashlib,io,json,os,posixpath,re,struct,subprocess,sys

ROOT=Path(__file__).resolve().parents[1]
FILES={
    'Start-Agent.ps1':'agent/Start-Agent.ps1',
    'Demarrer-agent.cmd':'agent/Demarrer-agent.cmd',
    'Associer-agent.cmd':'agent/Associer-agent.cmd',
    'Activer-demarrage-auto.cmd':'agent/Activer-demarrage-auto.cmd',
    'Desactiver-demarrage-auto.cmd':'agent/Desactiver-demarrage-auto.cmd',
    'Startup.ps1':'agent/Startup.ps1',
    'LIRE-MOI.txt':'agent/LIRE-MOI.txt',
    'agent/agent.mjs':'agent/agent.mjs',
    'agent/network.mjs':'agent/network.mjs',
    'agent/posix.mjs':'agent/posix.mjs',
    'agent/collect.ps1':'agent/collect.ps1',
    'agent/security.ps1':'agent/security.ps1',
    'agent/security-rules.mjs':'agent/security-rules.mjs',
    'agent/protect.ps1':'agent/protect.ps1',
    'server/lib/wolfguard/scan-spec.mjs':'server/lib/wolfguard/scan-spec.mjs',
}

EXE=ROOT/'app/downloads/WolfGuard-Agent-Windows.exe'
MANIFEST=ROOT/'agent/windows-build.json'
POSIX_FILES={key:value for key,value in FILES.items() if key in ['agent/agent.mjs','agent/network.mjs','agent/posix.mjs','agent/security-rules.mjs','server/lib/wolfguard/scan-spec.mjs']}
for name in ['install-service.mjs','self-uninstall.mjs','endpoint.mjs','endpoint-posix.mjs','webfilter.mjs','dns-filter.mjs','dns-system.mjs','inventory-posix.mjs','remote.mjs','files.mjs','terminal.mjs','remote-runtime.mjs','remote-native.mjs','remote-windows.mjs','remote-windows-encoder.mjs','remote-macos.mjs','remote-linux.mjs','remote-portal.mjs','remote-dependencies.json']:
    FILES['agent/'+name]='agent/'+name
    POSIX_FILES['agent/'+name]='agent/'+name
for name in ['topology.mjs','version.mjs','auto-update.mjs','update-command.mjs','recent-log.mjs','release-key.mjs']:
    FILES['agent/'+name]='agent/'+name
    POSIX_FILES['agent/'+name]='agent/'+name
FILES['agent/topology.ps1']='agent/topology.ps1'
for name in ['antivirus.mjs','antivirus-engine.mjs','antivirus-store.mjs','decoys.mjs','maintenance-posix.mjs','antivirus-dependencies.json']:
    FILES['agent/'+name]='agent/'+name
    POSIX_FILES['agent/'+name]='agent/'+name
FILES['agent/antivirus-windows.ps1']='agent/antivirus-windows.ps1'

for name in ['files-spec.mjs','remote-spec.mjs','terminal-spec.mjs','antivirus-spec.mjs']:
    FILES['server/lib/wolfguard/'+name]='server/lib/wolfguard/'+name
    POSIX_FILES['server/lib/wolfguard/'+name]='server/lib/wolfguard/'+name
POSIX_FILES['agent/Uninstaller.sh']='agent/Uninstaller.sh'
POSIX_FILES.update({'Start-Agent.sh':'agent/Start-Agent.sh','Start-Agent.command':'agent/Start-Agent.command','LIRE-MOI.txt':'agent/LIRE-MOI-POSIX.txt'})

FILES['agent/endpoint.ps1']='agent/endpoint.ps1'
FILES['agent/vulnerable-drivers.json']='agent/vulnerable-drivers.json'
FILES['server/lib/wolfguard/endpoint-spec.mjs']='server/lib/wolfguard/endpoint-spec.mjs'
POSIX_FILES['server/lib/wolfguard/endpoint-spec.mjs']='server/lib/wolfguard/endpoint-spec.mjs'

def source_archive(files=FILES):
    # A module imported but left out of the package stops the agent at startup, with no way to update itself:
    # the build refuses it (this happened once with decoys.mjs).
    for target,source in files.items():
        if not target.endswith('.mjs'):continue
        for imported in re.findall(r'''(?:from\s*|import\s*\()\s*['"](\.[^'"]+\.mjs)['"]''',(ROOT/source).read_text(encoding='utf-8-sig')):
            resolved=posixpath.normpath(posixpath.join(posixpath.dirname(target),imported))
            if resolved not in files:raise ValueError('Module agent absent du paquet : '+resolved+' (importé par '+target+')')
    buffer=io.BytesIO()
    with ZipFile(buffer,'w',compression=ZIP_DEFLATED,compresslevel=9) as archive:
        for target,source in sorted(files.items()):
            path=ROOT/source
            if path.is_symlink():raise ValueError('Agent source must not be a symlink')
            data=path.read_text(encoding='utf-8-sig').replace('\r\n','\n')
            if not data.strip():raise ValueError('Empty agent source: '+source)
            encoding='utf-8-sig' if target.endswith('.ps1') else 'utf-8'
            if target.endswith(('.cmd','.ps1','.txt')):data=data.replace('\n','\r\n')
            info=ZipInfo(target,date_time=(2026,1,1,0,0,0));info.compress_type=ZIP_DEFLATED;info.create_system=3;info.external_attr=(0o755 if target.endswith(('.sh','.command')) else 0o644)<<16
            archive.writestr(info,data.encode(encoding))
    return buffer.getvalue()

def validate_windows_scripts(payload):
    if os.name!='nt':return
    # Parse the actual UTF-8/BOM bytes from the archive. Reading the source as
    # ANSI can hide syntax errors caused by PowerShell's smart quote handling.
    parser=r'''
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression
$memory=New-Object IO.MemoryStream(,[Convert]::FromBase64String([Console]::In.ReadToEnd()))
$archive=New-Object IO.Compression.ZipArchive($memory,[IO.Compression.ZipArchiveMode]::Read)
$failed=$false
try{foreach($entry in $archive.Entries){if(-not $entry.FullName.EndsWith('.ps1')){continue};$reader=New-Object IO.StreamReader($entry.Open(),[Text.Encoding]::UTF8,$true);try{$code=$reader.ReadToEnd()}finally{$reader.Dispose()};$tokens=$null;$errors=$null;$null=[Management.Automation.Language.Parser]::ParseInput($code,[ref]$tokens,[ref]$errors);foreach($failure in $errors){$failed=$true;[Console]::Error.WriteLine($entry.FullName+':'+$failure.Extent.StartLineNumber+': '+$failure.Message)}}}finally{$archive.Dispose();$memory.Dispose()}
if($failed){exit 1}
'''
    import base64
    command=base64.b64encode(parser.encode('utf-16le')).decode('ascii')
    result=subprocess.run(['powershell.exe','-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',command],input=base64.b64encode(payload),stdout=subprocess.PIPE,stderr=subprocess.PIPE,creationflags=subprocess.CREATE_NO_WINDOW,timeout=30)
    if result.returncode:raise ValueError('Packaged PowerShell syntax invalid: '+result.stderr.decode('utf-8',errors='replace')[:4000])

def executable(payload,check=False):
    digest=hashlib.sha256(payload)
    for name in ['agent/AgentWindow.cs','agent/BackgroundAgent.cs','agent/DesktopEncoder.cs','agent/windows.manifest','app/images/logo-loup.svg','scripts/package-agent.py']:
        digest.update(name.encode());digest.update((ROOT/name).read_text(encoding='utf8').replace('\r\n','\n').encode())
    source_hash=digest.hexdigest()
    recorded=json.loads(MANIFEST.read_text(encoding='utf8')) if MANIFEST.exists() else {}
    current=EXE.read_bytes() if EXE.exists() else b''
    valid=recorded.get('sourceSha256')==source_hash and recorded.get('exeSha256')==hashlib.sha256(current).hexdigest() and current.startswith(b'MZ')
    if not valid:
        if check:raise ValueError('Executable agent non conforme aux sources autorisees')
        framework=Path(os.environ.get('WINDIR','C:/Windows'))/'Microsoft.NET/Framework64/v4.0.30319'
        compiler=framework/'csc.exe'
        if not compiler.is_file():raise ValueError('Recompiler l agent en arrière-plan sur Windows avec le compilateur .NET Framework.')
        cache=ROOT/'.cache/agent-build';cache.mkdir(parents=True,exist_ok=True)
        archive=cache/'payload.zip';archive.write_bytes(payload)
        generated=cache/'BuildInfo.cs'
        generated.write_text('namespace WolfGuard { internal static class BuildInfo { internal const string PayloadHash = "'+hashlib.sha256(payload).hexdigest()+'"; } }',encoding='utf8')
        output=cache/'WolfGuard-Agent.exe'
        references=[framework/'System.dll',framework/'System.Core.dll',framework/'System.Drawing.dll',framework/'System.Windows.Forms.dll',framework/'Microsoft.CSharp.dll',framework/'System.Xml.dll',framework/'System.Web.Extensions.dll',framework/'System.IO.Compression.dll',framework/'System.IO.Compression.FileSystem.dll',framework/'WindowsBase.dll',framework/'WPF/PresentationCore.dll',framework/'WPF/PresentationFramework.dll',framework/'WPF/System.Xaml.dll']
        # System.Xaml lives beside WindowsBase on some Windows installations.
        references=[next((candidate for candidate in [p,framework/p.name,framework/'WPF'/p.name] if candidate.exists()),p) for p in references]
        command=[str(compiler),'/nologo','/target:winexe','/main:WolfGuard.BackgroundAgent','/platform:x64','/optimize+','/debug-','/out:'+str(output),'/win32manifest:'+str(ROOT/'agent/windows.manifest'),'/resource:'+str(archive)+',WolfGuard.Payload.zip','/resource:'+str(ROOT/'app/images/logo-loup.svg')+',WolfGuard.Logo.svg']+['/reference:'+str(p) for p in references]+[str(ROOT/'agent/AgentWindow.cs'),str(ROOT/'agent/BackgroundAgent.cs'),str(ROOT/'agent/DesktopEncoder.cs'),str(generated)]
        subprocess.run(command,check=True,cwd=ROOT)
        png=cache/'logo.png';subprocess.run([str(output),'--render-logo',str(png)],check=True,cwd=ROOT,timeout=30)
        image=png.read_bytes();icon=cache/'logo.ico'
        icon.write_bytes(struct.pack('<HHH',0,1,1)+struct.pack('<BBBBHHII',0,0,0,0,1,32,len(image),22)+image)
        subprocess.run(command+['/win32icon:'+str(icon)],check=True,cwd=ROOT)
        current=output.read_bytes();EXE.parent.mkdir(parents=True,exist_ok=True);EXE.write_bytes(current)
        MANIFEST.write_text(json.dumps({'format':'wolfguard-agent-build','version':2,'sourceSha256':source_hash,'exeSha256':hashlib.sha256(current).hexdigest(),'payloadSha256':hashlib.sha256(payload).hexdigest()},indent=2)+'\n',encoding='utf8')
    if check:
        published=ROOT/'docs/downloads/WolfGuard-Agent-Windows.exe'
        if published.exists() and published.read_bytes()!=current:raise ValueError('Executable publie different de la compilation verifiee')
    return current

def package():
    inputs=(set(FILES.values())|set(POSIX_FILES.values())|{'agent/AgentWindow.cs','agent/BackgroundAgent.cs','agent/DesktopEncoder.cs','agent/windows.manifest','app/images/logo-loup.svg','scripts/package-agent.py'})-{'agent/version.mjs'}
    version_hash=hashlib.sha256()
    for name in sorted(inputs):
        version_hash.update(name.encode());version_hash.update((ROOT/name).read_text(encoding='utf8').replace('\r\n','\n').encode())
    version=version_hash.hexdigest();version_source="// Generated from the packaged agent sources.\nexport const AGENT_VERSION='"+version+"';\n"
    version_file=ROOT/'agent/version.mjs'
    if '--check' in sys.argv:
        if not version_file.exists() or version_file.read_text(encoding='utf8')!=version_source:raise ValueError('Version agent differente des sources autorisees')
    else:version_file.write_text(version_source,encoding='utf8')
    check='--check' in sys.argv
    released=ROOT/'app/downloads/agent-release.json'
    def signed(path):
        return subprocess.run(['node',str(ROOT/'scripts/agent-release-key.mjs'),'verify',str(path)],cwd=ROOT,capture_output=True).returncode==0
    def entries(data):
        with ZipFile(io.BytesIO(data)) as archive:return {info.filename:archive.read(info) for info in archive.infolist()}
    # A published release is kept as it is while the sources have not changed: the same sources compress to different
    # bytes from one Python version to another, and only the owner's PC can sign a new release.
    def published(folder):
        path=ROOT/folder/'downloads/agent-release.json'
        if not path.exists():return None
        release=json.loads(path.read_text(encoding='utf8'))
        files=release.get('files') or {}
        if release.get('version')!=version or len(files)!=4 or not signed(path):return None
        for name,digest in files.items():
            target=ROOT/folder/'downloads'/name
            if not target.exists() or hashlib.sha256(target.read_bytes()).hexdigest()!=digest:return None
        return release
    payload=source_archive()
    validate_windows_scripts(payload)
    expected={'WolfGuard-Agent-Windows.zip':entries(payload),'WolfGuard-Agent-Linux.zip':entries(source_archive(POSIX_FILES)),'WolfGuard-Agent-macOS.zip':entries(source_archive(POSIX_FILES))}
    def same_sources(folder):
        for name,wanted in expected.items():
            found=entries((ROOT/folder/'downloads'/name).read_bytes())
            if name=='WolfGuard-Agent-Windows.zip' and found.pop('WolfGuard-Agent.exe',None)!=(ROOT/folder/'downloads'/EXE.name).read_bytes():return False
            if found!=wanted:return False
        return True
    if check:
        for folder in ['app','docs']:
            if not published(folder):raise ValueError('Version publique agent invalide ou non signee : '+folder)
            if not same_sources(folder):raise ValueError('Archive agent differente des seules sources autorisees : '+folder)
        return
    if published('app') and same_sources('app'):
        print('Agent publie inchange : archives et signature conservees.')
        return
    binary=executable(payload,False)
    buffer=io.BytesIO()
    with ZipFile(io.BytesIO(payload)) as source,ZipFile(buffer,'w',compression=ZIP_DEFLATED,compresslevel=9) as archive:
        for info in source.infolist():archive.writestr(info,source.read(info))
        info=ZipInfo('WolfGuard-Agent.exe',date_time=(2026,1,1,0,0,0));info.compress_type=ZIP_DEFLATED;info.external_attr=0o644<<16
        archive.writestr(info,binary)
    data=buffer.getvalue()
    packages={'WolfGuard-Agent-Windows.zip':data,'WolfGuard-Agent-Linux.zip':source_archive(POSIX_FILES),'WolfGuard-Agent-macOS.zip':source_archive(POSIX_FILES)}
    integrity={name:hashlib.sha256(data).hexdigest() for name,data in packages.items()};integrity[EXE.name]=hashlib.sha256(binary).hexdigest()
    release={'version':version,'files':integrity}
    # The release is signed with the owner's key (scripts/agent-release-key.mjs).
    pending=ROOT/'app/downloads/agent-release.unsigned.json'
    pending.write_text(json.dumps(release,sort_keys=True),encoding='utf8')
    try:result=subprocess.run(['node',str(ROOT/'scripts/agent-release-key.mjs'),'sign',str(pending)],cwd=ROOT,capture_output=True,text=True)
    finally:pending.unlink()
    if result.returncode!=0 or not result.stdout.strip():raise ValueError('Signature de la version agent impossible : '+result.stderr.strip()[-300:])
    release['signature']=result.stdout.strip()
    for filename,payload in packages.items():
        output=ROOT/'app/downloads'/filename
        output.parent.mkdir(parents=True,exist_ok=True)
        if not output.exists() or output.read_bytes()!=payload:output.write_bytes(payload)
    (ROOT/'app/downloads/agent-integrity.json').write_text(json.dumps(integrity,sort_keys=True)+'\n',encoding='utf8')
    (ROOT/'app/downloads/agent-release.json').write_text(json.dumps(release,sort_keys=True)+'\n',encoding='utf8')
    print('Agent Windows, Linux et macOS prepare depuis les seuls fichiers source autorises.')

if __name__=='__main__':package()
