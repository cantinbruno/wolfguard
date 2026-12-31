import {test} from 'node:test';
import assert from 'node:assert/strict';
import {collectPosixInventory,parseDrives,parseMemoryModules,parseDisks,parseGateway,parseDns,parseOsRelease} from '../../agent/inventory-posix.mjs';
import {endpointSnapshot} from '../../server/lib/wolfguard/endpoint-spec.mjs';

const system={
  hostname:()=> 'api',release:()=> '5.15.0-130-generic',arch:()=> 'x64',totalmem:()=>8*1073741824,uptime:()=>3600,
  cpus:()=>[{model:'Intel(R) Xeon(R) CPU'},{model:'Intel(R) Xeon(R) CPU'}],userInfo:()=>({username:'api'}),
  networkInterfaces:()=>({lo:[{address:'127.0.0.1',internal:true,mac:'00:00:00:00:00:00'}],ens18:[{address:'192.168.1.20',internal:false,mac:'bc:24:11:aa:bb:cc'},{address:'fe80::1',internal:false,mac:'bc:24:11:aa:bb:cc'}]})
};
const files={
  '/etc/os-release':'NAME="Ubuntu"\nPRETTY_NAME="Ubuntu 22.04.5 LTS"\n',
  '/sys/class/dmi/id/sys_vendor':'QEMU\n','/sys/class/dmi/id/product_name':'Standard PC (Q35 + ICH9, 2009)\n','/sys/class/dmi/id/chassis_type':'1\n',
  '/sys/class/dmi/id/bios_vendor':'SeaBIOS\n','/sys/class/dmi/id/bios_version':'rel-1.16.3\n','/sys/class/dmi/id/bios_date':'04/01/2014\n',
  '/sys/class/net/ens18/speed':'10000\n','/proc/cpuinfo':'processor\t: 0\nmodel name\t: Intel(R) Xeon(R) Gold 6130\n','/etc/resolv.conf':'nameserver 192.168.1.1\nnameserver 1.1.1.1\n'
};
const outputs={
  '/usr/bin/who':'api pts/0 2026-11-30 01:00 (192.168.1.5)\n','/bin/hostname':'lan\n','/usr/bin/systemd-detect-virt':'kvm\n',
  '/bin/df':'Filesystem 1-blocks Used Available Capacity Mounted on\n/dev/sda2 107374182400 21474836480 85899345920 20% /\n/dev/sda1 1073741824 5242880 1068498944 1% /boot/efi\nsnapfs 100 100 0 100% /snap/core/1\n',
  '/usr/bin/lsblk':JSON.stringify({blockdevices:[{name:'sda',size:'107374182400',rota:false,model:'QEMU HARDDISK',type:'disk'},{name:'loop0',size:'1000',rota:false,model:null,type:'loop'}]}),
  '/usr/bin/lspci':'00:01.0 "VGA compatible controller" "Red Hat, Inc." "QXL paravirtual graphic card" -r04 "Red Hat, Inc." "QEMU"\n',
  '/usr/sbin/dmidecode':'Memory Device\n\tSize: 8192 MB\n\tSpeed: 3200 MT/s\n\tManufacturer: Kingston\n\nMemory Device\n\tSize: No Module Installed\n',
  '/usr/sbin/ip':'default via 192.168.1.1 dev ens18 proto dhcp\n'
};
const run=async file=>{if(file in outputs)return outputs[file];throw new Error('absent');};
const read=async file=>{if(file in files)return files[file];throw Object.assign(new Error('absent'),{code:'ENOENT'});};
const metadata=async file=>{if(file==='/sys/firmware/efi')throw new Error('legacy');return {birthtimeMs:Date.parse('2026-10-01T10:00:00Z')};};

test('a Linux poste reports its identity, system, hardware, network and disks',async()=>{
  const inventory=await collectPosixInventory({platform:'linux',run,read,metadata,system});
  assert.equal(inventory.hostname,'api');
  assert.equal(inventory.os,'Ubuntu 22.04.5 LTS');
  assert.equal(inventory.osVersion,'5.15.0-130-generic');
  assert.equal(inventory.architecture,'64 bits · x86_64');
  assert.equal(inventory.username,'api');
  assert.equal(inventory.domain,'lan');
  assert.equal(inventory.manufacturer,'QEMU');
  assert.equal(inventory.chassis,'Machine virtuelle (kvm)');
  assert.equal(inventory.firmware,'BIOS · SeaBIOS');
  assert.equal(inventory.biosDate,'2014-04-01');
  assert.equal(inventory.cpu,'Intel(R) Xeon(R) Gold 6130');
  assert.equal(inventory.logicalProcessors,2);
  assert.equal(inventory.memoryBytes,8*1073741824);
  assert.deepEqual(inventory.addresses,['192.168.1.20'],'loopback and link-local addresses are left out');
  assert.deepEqual(inventory.adapters,[{name:'ens18',mac:'bc:24:11:aa:bb:cc',speed:'10000 Mbps'}]);
  assert.equal(inventory.gateway,'192.168.1.1');
  assert.deepEqual(inventory.dnsServers,['192.168.1.1','1.1.1.1']);
  assert.deepEqual(inventory.drives,[{name:'/',size:107374182400,free:85899345920},{name:'/boot/efi',size:1073741824,free:1068498944}],'snap and virtual mounts are ignored');
  assert.equal(inventory.physicalDisks[0].kind,'SSD');
  assert.equal(inventory.gpus[0].name,'Red Hat QXL paravirtual graphic card');
  assert.equal(inventory.memorySlots,2);assert.deepEqual(inventory.memoryModules,[{capacity:8*1073741824,speed:3200,manufacturer:'Kingston'}]);
  assert.equal(inventory.installDate,'2026-10-01');
  // The server accepts the whole inventory as is.
  const snapshot=endpointSnapshot({collectedAt:Date.now(),platform:'linux',supported:true,inventory,events:[],warnings:[]});
  assert.equal(snapshot.inventory.cpu,'Intel(R) Xeon(R) Gold 6130');assert.equal(snapshot.inventory.drives.length,2);
});

test('a poste whose system files cannot be read still reports what it can, never invented values',async()=>{
  const nothing=async()=>{throw new Error('absent');};
  const inventory=await collectPosixInventory({platform:'linux',run:nothing,read:nothing,metadata:nothing,system});
  assert.equal(inventory.hostname,'api');assert.equal(inventory.manufacturer,'');assert.equal(inventory.model,'');
  assert.deepEqual(inventory.drives,[]);assert.deepEqual(inventory.memoryModules,[]);assert.equal(inventory.gateway,'');
  assert.equal(inventory.os,'Linux');
});

test('macOS reports its version, model and battery',async()=>{
  const mac={
    '/usr/bin/sw_vers':'14.5\n','/usr/sbin/sysctl':'MacBookPro18,3\n','/bin/df':'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/disk3s1 488245288 200000000 250000000 45% /\n',
    '/usr/sbin/netstat':'default 192.168.0.1 UGScg en0\n','/usr/bin/pmset':"Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1) 87%; discharging; 4:12 remaining\n"
  };
  const inventory=await collectPosixInventory({platform:'darwin',run:async file=>{if(file in mac)return mac[file];throw new Error('absent');},read,metadata,system});
  assert.equal(inventory.os,'macOS 14.5');assert.equal(inventory.manufacturer,'Apple');assert.equal(inventory.chassis,'Portable');
  assert.equal(inventory.gateway,'192.168.0.1');assert.deepEqual(inventory.battery,{percent:87,status:'discharging'});
  assert.equal(inventory.drives[0].size,488245288*1024);
});

test('the small parsers read the formats of the system tools',()=>{
  assert.equal(parseOsRelease('PRETTY_NAME="Debian GNU/Linux 12"\nID=debian\n').PRETTY_NAME,'Debian GNU/Linux 12');
  assert.equal(parseGateway('default via 10.0.0.1 dev eth0\n'),'10.0.0.1');
  assert.deepEqual(parseDns('# comment\nnameserver 9.9.9.9\n'),['9.9.9.9']);
  assert.deepEqual(parseDrives('Filesystem 1-blocks Used Available Capacity Mounted on\n/dev/sdb1 10 4 6 40% /mnt/data disk\n'),[{name:'/mnt/data disk',size:10,free:6}]);
  assert.deepEqual(parseMemoryModules('Memory Device\n\tSize: 16 GB\n\tSpeed: 2666 MT/s\n\tManufacturer: Unknown\n'),{slots:1,modules:[{capacity:16*1073741824,speed:2666,manufacturer:''}]});
  assert.deepEqual(parseDisks('not json'),[]);
});
