import {readFile,stat} from 'node:fs/promises';
import os from 'node:os';

// Inventory of a Linux or macOS poste: identity, system, hardware, network and disks, read without administrator
// rights wherever the system allows it (details that need them, such as memory modules, are added when available).
// Every field is optional: what cannot be read stays empty and is shown as "Non renseigné", never guessed.
const text=(value,max=200)=>String(value??'').replace(/[\u0000-\u001f]/g,' ').trim().slice(0,max);
async function command(run,file,args,signal,timeout=10000){try{return String(await run(file,args,{signal,timeout,maxBytes:400000}));}catch{return '';}}
async function readText(read,file){try{return String(await read(file,'utf8'));}catch{return '';}}
const CHASSIS={3:'Poste fixe',4:'Poste compact',5:'Poste compact',6:'Mini tour',7:'Tour',8:'Portable',9:'Portable',10:'Portable',11:'Portable',13:'Tout-en-un',14:'Portable',15:'Poste compact',16:'Poste compact',17:'Serveur',23:'Serveur en rack',24:'Serveur',25:'Serveur lame',30:'Tablette',31:'Portable convertible',32:'Portable'};
const size=value=>Number.isSafeInteger(value)&&value>=0?value:0;

export function parseOsRelease(content){
  const values={};
  for(const line of String(content).split('\n')){const match=/^([A-Z_]+)=(.*)$/.exec(line.trim());if(match)values[match[1]]=match[2].replace(/^"|"$/g,'');}
  return values;
}
export function parseDrives(output){
  const rows=[];
  for(const line of String(output).split('\n').slice(1)){
    const match=/^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+\d+%\s+(.+)$/.exec(line.trim());
    if(!match||match[5].startsWith('/snap/')||match[5].startsWith('/var/lib/docker')||match[5].startsWith('/run'))continue;
    rows.push({name:text(match[5],80),size:size(Number(match[2])),free:size(Number(match[4]))});
  }
  return rows.slice(0,26);
}
export function parseMemoryModules(output){
  const modules=[];let slots=0;
  for(const block of String(output).split(/\n(?=Memory Device)/)){
    if(!/^Memory Device/.test(block))continue;
    slots++;
    const sizeMatch=/^\s*Size:\s*(\d+)\s*(MB|GB|kB)\s*$/m.exec(block);if(!sizeMatch)continue;
    const factor={kB:1024,MB:1048576,GB:1073741824}[sizeMatch[2]],speed=/^\s*(?:Configured Memory Speed|Speed):\s*(\d+)\s*MT\/s/m.exec(block),maker=/^\s*Manufacturer:\s*(.+)$/m.exec(block);
    modules.push({capacity:size(Number(sizeMatch[1])*factor),speed:speed?Number(speed[1]):0,manufacturer:text(maker&&!/^(unknown|not specified|0x)/i.test(maker[1])?maker[1]:'',60)});
  }
  return {slots,modules:modules.slice(0,16)};
}
export function parseDisks(output){
  let data;try{data=JSON.parse(output);}catch{return [];}
  return (Array.isArray(data?.blockdevices)?data.blockdevices:[]).filter(row=>row.type==='disk'&&!/^(loop|ram|zram|sr)/.test(row.name||'')).slice(0,8).map(row=>({
    name:text(row.model||row.name,120),kind:/^nvme/.test(row.name||'')?'NVMe':row.rota===true||row.rota==='1'||row.rota===1?'HDD':'SSD',size:size(Number(row.size)||0),health:''
  }));
}
export function parseGateway(output){return /^default via (\S+)/m.exec(String(output))?.[1]||'';}
export function parseDns(content){return [...String(content).matchAll(/^nameserver\s+(\S+)/gm)].map(match=>match[1]);}

export async function collectPosixInventory({platform=process.platform,run,read=readFile,metadata=stat,signal,system=os}={}){
  const inventory={hostname:text(system.hostname(),120),os:platform==='darwin'?'macOS':'Linux',osVersion:text(system.release(),80)};
  try{inventory.agentUser=text(system.userInfo().username,80);}catch{/* no account name */}
  inventory.architecture=({x64:'64 bits · x86_64',arm64:'64 bits · ARM64',ia32:'32 bits',arm:'32 bits · ARM'})[system.arch()]||system.arch();
  inventory.memoryBytes=size(system.totalmem());
  const cpus=system.cpus();inventory.logicalProcessors=cpus.length;inventory.cpu=text(cpus[0]?.model,120);
  inventory.bootTime=new Date(Date.now()-system.uptime()*1000).toISOString();
  try{inventory.timeZone=text(Intl.DateTimeFormat().resolvedOptions().timeZone,80);}catch{/* unknown */}
  // Network: addresses, adapters, gateway, DNS.
  const addresses=[],adapters=[],interfaces=system.networkInterfaces();
  for(const [name,list] of Object.entries(interfaces)){
    const external=(list||[]).filter(item=>!item.internal&&!/^fe80/i.test(item.address));
    for(const item of external)if(addresses.length<20)addresses.push(item.address);
    if(external[0]&&adapters.length<10){
      const speed=Number((await readText(read,'/sys/class/net/'+name+'/speed')).trim());
      adapters.push({name:text(name,80),mac:text(external[0].mac,40),speed:speed>0?speed+' Mbps':''});
    }
  }
  inventory.addresses=addresses;inventory.adapters=adapters;
  if(platform==='darwin'){
    const [version,model,brand,drives,route,battery]=await Promise.all([
      command(run,'/usr/bin/sw_vers',['-productVersion'],signal),command(run,'/usr/sbin/sysctl',['-n','hw.model'],signal),command(run,'/usr/sbin/sysctl',['-n','machdep.cpu.brand_string'],signal),
      command(run,'/bin/df',['-P','-k'],signal),command(run,'/usr/sbin/netstat',['-rn','-f','inet'],signal),command(run,'/usr/bin/pmset',['-g','batt'],signal)
    ]);
    inventory.os='macOS '+text(version,40);inventory.osVersion=text(version,40);inventory.manufacturer='Apple';inventory.model=text(model,80);if(brand.trim())inventory.cpu=text(brand,120);
    inventory.chassis=/MacBook/i.test(model)?'Portable':/Mac(mini|Pro|Studio)|iMac/i.test(model)?'Poste fixe':'';
    inventory.drives=parseDrives(drives).map(row=>({...row,size:row.size*1024,free:row.free*1024}));
    inventory.gateway=/^default\s+(\S+)/m.exec(route)?.[1]||'';
    const percent=/(\d+)%;\s*([a-z ]+);/i.exec(battery);if(percent)inventory.battery={percent:Number(percent[1]),status:text(percent[2],40)};
    return inventory;
  }
  // Linux: operating system and identity.
  const release=parseOsRelease(await readText(read,'/etc/os-release'));
  inventory.os=text(release.PRETTY_NAME||release.NAME||'Linux',120);
  const who=await command(run,'/usr/bin/who',[],signal);inventory.username=text(who.split('\n')[0]?.split(/\s+/)[0],80);
  inventory.domain=text((await command(run,'/bin/hostname',['-d'],signal)).trim(),120);inventory.domainJoined=false;
  const dmi=async name=>text(await readText(read,'/sys/class/dmi/id/'+name),120);
  const [vendor,product,chassisType,boardVendor,boardName,biosVendor,biosVersion,biosDate,serial]=await Promise.all(['sys_vendor','product_name','chassis_type','board_vendor','board_name','bios_vendor','bios_version','bios_date','product_serial'].map(dmi));
  inventory.manufacturer=vendor;inventory.model=product;inventory.chassis=CHASSIS[Number(chassisType)]||'';
  const virtual=(await command(run,'/usr/bin/systemd-detect-virt',[],signal)).trim();
  if(virtual&&virtual!=='none')inventory.chassis='Machine virtuelle ('+text(virtual,30)+')';
  inventory.boardModel=text([boardVendor,boardName].filter(Boolean).join(' '),120);
  let efi=false;try{await metadata('/sys/firmware/efi');efi=true;}catch{/* legacy BIOS or container */}
  inventory.firmware=text([efi?'UEFI':'BIOS',biosVendor].filter(Boolean).join(' · '),120);inventory.biosVersion=biosVersion;
  inventory.biosDate=/^(\d{2})\/(\d{2})\/(\d{4})$/.test(biosDate)?biosDate.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/,'$3-$1-$2'):biosDate;
  inventory.serialNumber=serial;
  try{const info=await metadata('/etc/machine-id');if(info.birthtimeMs>0)inventory.installDate=new Date(info.birthtimeMs).toISOString().slice(0,10);}catch{/* unknown */}
  const cpuinfo=await readText(read,'/proc/cpuinfo');const model=/^model name\s*:\s*(.+)$/m.exec(cpuinfo)?.[1];if(model)inventory.cpu=text(model,120);
  // Storage, display adapters, memory modules (the last one needs administrator rights), network details.
  const [drives,disks,pci,memory,route,resolv]=await Promise.all([
    command(run,'/bin/df',['-P','-B1','-x','tmpfs','-x','devtmpfs','-x','squashfs','-x','overlay','-x','efivarfs'],signal),
    command(run,'/usr/bin/lsblk',['-J','-d','-b','-o','NAME,SIZE,ROTA,MODEL,TYPE'],signal),
    command(run,'/usr/bin/lspci',['-mm'],signal),
    command(run,'/usr/sbin/dmidecode',['-t','memory'],signal),
    command(run,'/usr/sbin/ip',['route','show','default'],signal).then(value=>value||command(run,'/sbin/ip',['route','show','default'],signal)),
    readText(read,'/etc/resolv.conf')
  ]);
  inventory.drives=parseDrives(drives);inventory.physicalDisks=parseDisks(disks);
  inventory.gpus=[...String(pci).matchAll(/"(?:VGA compatible controller|3D controller|Display controller)" "([^"]*)" "([^"]*)"/g)].slice(0,4).map(match=>({name:text(match[1].replace(/,?\s*(?:Corporation|Inc\.?)/g,'')+' '+match[2],120),memoryBytes:0,driver:''}));
  const modules=parseMemoryModules(memory);inventory.memorySlots=Math.min(64,modules.slots);inventory.memoryModules=modules.modules;
  inventory.gateway=text(parseGateway(route),80);
  let dns=parseDns(resolv);if(dns.length&&dns.every(value=>/^127\./.test(value)))dns=parseDns(await readText(read,'/run/systemd/resolve/resolv.conf'));
  inventory.dnsServers=dns.slice(0,4).map(value=>text(value,80));
  try{
    const entries=(await command(run,'/usr/bin/ls',['/sys/class/power_supply'],signal)).split('\n').filter(name=>/^BAT/.test(name));
    if(entries[0]){const percent=Number((await readText(read,'/sys/class/power_supply/'+entries[0]+'/capacity')).trim()),status=(await readText(read,'/sys/class/power_supply/'+entries[0]+'/status')).trim();if(Number.isFinite(percent))inventory.battery={percent:Math.min(100,Math.max(0,Math.round(percent))),status:text(status,40)};}
  }catch{/* no battery */}
  return inventory;
}
