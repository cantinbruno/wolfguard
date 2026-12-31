'use strict';

// Loaded only when exporting. The PDF engine and fonts are local, pinned and integrity-checked.
const webScanPDF = (() => {
  const revision=typeof document==='undefined'?'':new URL(document.currentScript?.src||location.href).searchParams.get('wg')||'';
  const assets=[
    ['vendor/pdfmake-0.3.13.min.js','sha384-qu75e4PlJ3kkA92U7hAKqcR0glKMESqe/BEMaD/fbiUrEQzeGscEhiDGHRhxdmK7'],
    ['vendor/pdfmake-roboto-3.014.js','sha384-uKmYBwIy9RcLM7XFUfGF4fW7cp+tQmTus9R61krYcr/3rvm6SelDjkdIHXTMy8wm']
  ];
  const ink='#152638',muted='#5c6c7c',navy='#101e2e',line='#dce3e9';
  const text=value=>String(value??'');
  const xml=value=>text(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]));
  const label=status=>webScanModel.labels[status]||status||'Non renseigné';
  const tones={positive:'#24715a',warning:'#a05d23',neutral:muted,info:'#346587'};
  let enginePromise,logoPromise;
  function script([path,integrity]){
    return new Promise((resolve,reject)=>{
      const element=document.createElement('script');let timeout;
      const fail=()=>{clearTimeout(timeout);element.remove();reject(new Error('Le moteur PDF ne peut pas être chargé. Réessaie.'));};
      element.src=path+(revision?'?wg='+encodeURIComponent(revision):'');element.integrity=integrity;element.crossOrigin='anonymous';
      element.onload=()=>{clearTimeout(timeout);resolve();};element.onerror=fail;
      timeout=setTimeout(fail,30000);document.head.append(element);
    });
  }
  function engine(){
    if(!enginePromise)enginePromise=(async()=>{for(const asset of assets)await script(asset);pdfMake.setUrlAccessPolicy(()=>false);return pdfMake;})().catch(error=>{enginePromise=null;throw error;});
    return enginePromise;
  }
  function logo(){
    logoPromise||=fetch('images/logo-loup.svg').then(response=>response.ok?response.text():'').catch(()=>'');
    return logoPromise;
  }
  function heading(index,title){return {text:[{text:index+'   ',color:'#8194a5',fontSize:8},{text:title}],style:'section',headlineLevel:1,tocItem:true};}
  function note(value,color='#78cdbb',warning=false){
    return {margin:[0,8,0,4],table:{widths:['*'],body:[[{text:text(value),fontSize:8.2,lineHeight:1.35,color:warning?'#785327':muted,fillColor:warning?'#fff8ee':'#f4f7fa',border:[true,false,false,false],borderColor:[color,color,color,color]}]]},layout:{hLineWidth:()=>0,vLineWidth:i=>i===0?2:0,paddingLeft:()=>10,paddingRight:()=>10,paddingTop:()=>9,paddingBottom:()=>9}};
  }
  // Ports that deserve attention when open. shortcut: fixed list by port number, regardless of the actual service; extend when a new case matters.
  const RISKY_PORTS={21:['FTP','Transfert en clair : identifiants lisibles sur le réseau.'],23:['Telnet','Administration en clair, à remplacer par SSH.'],135:['RPC Windows','Service d’administration Windows, rarement utile hors réseau local.'],139:['NetBIOS','Partage Windows hérité, cible de mouvement latéral.'],445:['SMB','Partage de fichiers Windows : cible fréquente des rançongiciels.'],1433:['SQL Server','Base de données joignable depuis le réseau.'],2375:['API Docker','API Docker sans authentification : prise de contrôle de l’hôte.'],3306:['MySQL / MariaDB','Base de données joignable depuis le réseau.'],3389:['Bureau à distance (RDP)','Service très attaqué : à limiter par VPN ou liste d’adresses.'],5432:['PostgreSQL','Base de données joignable depuis le réseau.'],5900:['VNC','Prise en main à distance souvent sans chiffrement.'],5985:['WinRM','Administration PowerShell à distance.'],6379:['Redis','Souvent sans mot de passe : lecture et écriture des données.'],27017:['MongoDB','Base de données souvent sans authentification.']};
  function riskyPorts(rows){
    const seen=new Set(),found=rows.filter(row=>row.status==='open'&&row.transport==='TCP'&&RISKY_PORTS[row.port]&&!seen.has(row.address+':'+row.port)&&seen.add(row.address+':'+row.port));
    if(!found.length)return [];
    return [{text:'Ports exposés à surveiller · '+found.length,fontSize:11,bold:true,color:ink,margin:[0,16,0,8],headlineLevel:1},table(['Adresse / port','Service','Pourquoi y regarder'],found.map(row=>[row.address+':'+row.port,RISKY_PORTS[row.port][0],RISKY_PORTS[row.port][1]]),['24%','24%','52%']),note('Un port ouvert n’est pas une faille en soi : vérifier qu’il est voulu, à jour et limité aux machines qui en ont besoin.',tones.warning,true)];
  }
  const GLOSSARY={
    open:['Ouvert','Le service a répondu : quelque chose écoute sur ce port.'],closed:['Fermé','La machine répond mais rien n’écoute sur ce port.'],filtered:['Filtré','Aucune réponse : un pare-feu bloque probablement le test. Ne prouve pas que le port est fermé.'],
    severity:['Gravité','Critique > élevée > moyenne > faible > information. Estimée par WolfGuard, à confirmer selon le contexte.'],notchecked:['Non vérifié','Le contrôle n’a pas pu être fait (droits, outil absent). Ne vaut ni réussite ni échec.'],
    arp:['ARP / NDP','Tables des voisins IPv4 / IPv6 déjà connues du poste : aucun paquet n’est envoyé.'],ttl:['TTL','Durée restante de validité d’une entrée avant qu’elle expire.'],
    cve:['CVE','Identifiant public d’une vulnérabilité. Sa présence dans un avis ne prouve pas que le poste est touché.'],certfr:['CERT-FR','Avis et alertes de l’agence nationale. La correspondance se fait sur le nom et la version du logiciel.']
  };
  function glossary(kind){
    const keys={active:['open','closed','filtered','cve','certfr'],map:['open','closed','filtered'],passive:['arp','ttl'],vulnerability:['severity','notchecked','cve','certfr']}[kind]||[];
    if(!keys.length)return [];
    return [{...heading('A','Glossaire'),pageBreak:undefined},table(['Terme','Signification'],keys.map(key=>GLOSSARY[key]),['20%','80%'])];
  }
  function table(headers,rows,widths){
    const body=[headers.map(value=>({text:value,bold:true,fontSize:8,color:'#fff',fillColor:navy})),...rows.map(values=>values.map(value=>typeof value==='object'&&value!==null?{fontSize:8.2,lineHeight:1.3,...value}:{text:text(value)||'—',fontSize:8.2,lineHeight:1.3}))];
    return {table:{headerRows:1,keepWithHeaderRows:1,widths,body},layout:{hLineWidth:i=>i===0?0:.5,vLineWidth:()=>0,hLineColor:()=>line,fillColor:i=>i>0&&i%2===0?'#f6f8fa':null,paddingLeft:()=>5,paddingRight:()=>5,paddingTop:()=>7,paddingBottom:()=>7}};
  }
  function results(model){
    const rows=model.rows;
    const endpoint=webScanReport.endpoint,source=webScanReport.sourceLabel;
    const state=row=>({text:label(row.status),bold:true,color:['open','reachable','passed'].includes(row.status)?tones.positive:['issue','error','filtered','open|filtered','closed|filtered'].includes(row.status)?tones.warning:muted});
    if(!rows.length)return [{text:'Aucune observation à détailler.',color:muted,fontSize:9,margin:[0,8,0,12]}];
    if(model.kind==='vulnerability'){
      const ranks={issue:0,notchecked:1,info:2,passed:3},severities=['critical','high','medium','low','info'];
      const severity=row=>{const index=severities.indexOf(row.severity);return index<0?5:index;};
      return [...rows].sort((a,b)=>(ranks[a.status]??4)-(ranks[b.status]??4)||severity(a)-severity(b)).map(row=>{
        const stack=[
          {columns:[{text:row.title||row.checkId,bold:true,fontSize:11,width:'*'},{text:label(row.status)+(row.status==='issue'?' · '+(scanInsights.severity[row.severity]||'Gravité non fournie'):''),width:130,alignment:'right',color:row.status==='issue'?'#a05d23':row.status==='passed'?'#24715a':muted,fontSize:7.5}],columnGap:10,margin:[0,0,0,5]},
          {text:[row.checkId,row.address].filter(Boolean).join(' · '),fontSize:7.5,color:muted,margin:[0,0,0,12]},
          {text:'PREUVE / OBSERVATION',style:'eyebrow',margin:[0,0,0,5]},
          {text:row.detail||'Aucune preuve fournie.',fontSize:9,lineHeight:1.3}
        ];
        if(row.recommendation)stack.push({text:'ACTION RECOMMANDÉE',style:'eyebrow',margin:[0,12,0,5]},{text:row.recommendation,fontSize:9,lineHeight:1.3,color:'#274a62'});
        if(row.reference)stack.push({text:'Référence : '+row.reference,fontSize:7.5,color:muted,margin:[0,12,0,0]});
        return {margin:[0,0,0,10],table:{widths:['*'],body:[[{stack}]]},layout:{hLineWidth:()=>.5,vLineWidth:i=>i===0?2:.5,hLineColor:()=>line,vLineColor:i=>i===0?(row.status==='issue'?'#d5914f':row.status==='passed'?'#69a58d':'#7d95a9'):line,paddingLeft:()=>12,paddingRight:()=>12,paddingTop:()=>12,paddingBottom:()=>12}};
      });
    }
    if(model.kind==='passive'){
      const groups=[['Voisins connus · ARP / NDP',row=>['ARP','NDP'].includes(row.transport)],['Noms connus · DNS et hosts',row=>row.transport==='DNS'],['Connexions déjà connues',row=>row.status==='connection'],['Écoutes et sockets du poste',row=>['listening','bound'].includes(row.status)]];
      return groups.flatMap(([title,select])=>{const selected=rows.filter(select);if(!selected.length)return [];return [{text:title+' · '+selected.length,fontSize:11,bold:true,color:ink,margin:[0,12,0,8],headlineLevel:1},table(['Cible / port','Type / source','Nom / processus','Preuve locale'],selected.map(row=>[
        endpoint(row.address,row.port),[row.transport,source(row.source)].filter(Boolean).join('\n'),[row.hostname,row.processName,row.pid==null?'':'PID '+row.pid].filter(Boolean).join('\n'),
        [row.macAddress?'MAC : '+row.macAddress:'',row.interfaceName?'Interface : '+row.interfaceName:'',row.localAddress?'Local : '+endpoint(row.localAddress,row.localPort):'',row.direction==='local'&&row.remoteAddress?'Distant : '+endpoint(row.remoteAddress,row.remotePort):'',row.ttl==null?'':'TTL restant : '+row.ttl+' s',row.detail].filter(Boolean).join('\n')
      ]),['23%','19%','23%','35%'])];});
    }
    if(model.kind==='map')return [table(['Adresse IP','État observé','Nom fourni','Port / transport','MAC','Preuve'],rows.map(row=>[row.address,state(row),row.hostname,(row.port??'—')+' / '+row.transport,row.macAddress,row.detail]),['21%','16%','14%','14%','16%','19%'])];
    const rank={open:0,closed:1,filtered:2,'open|filtered':2,error:3};
    return [table(['Adresse / port','État / réponse','Service / version','Preuve reçue'],[...rows].sort((a,b)=>(rank[a.status]??4)-(rank[b.status]??4)||(a.port??0)-(b.port??0)).map(row=>[
      endpoint(row.address,row.port)+'\n'+row.transport,
      {stack:[state(row),...(row.latencyMs==null?[]:[{text:row.latencyMs+' ms',color:muted,fontSize:8,margin:[0,5,0,0]}])]},
      [row.service,row.product,row.version,row.hostname?'Nom : '+row.hostname:''].filter(Boolean).join('\n'),row.detail
    ]),['24%','19%','25%','32%'])];
  }
  function context(model){
    const cells=model.facts.map(([title,value])=>({stack:[{text:title.toUpperCase(),style:'eyebrow',margin:[0,0,0,5]},{text:text(value),fontSize:9,lineHeight:1.3}],fillColor:'#f4f7fa'})),body=[];
    for(let index=0;index<cells.length;index+=2)body.push([cells[index],cells[index+1]||{text:'',fillColor:'#f4f7fa'}]);
    return {table:{headerRows:0,widths:['*','*'],body},layout:{hLineWidth:()=>3,vLineWidth:()=>3,hLineColor:()=>'#fff',vLineColor:()=>'#fff',paddingLeft:()=>11,paddingRight:()=>11,paddingTop:()=>10,paddingBottom:()=>10},margin:[0,7,0,12]};
  }
  function distribution(model){
    if(!model.breakdown.length)return [];
    const total=model.breakdown.reduce((sum,item)=>sum+item.count,0),barWidth=523;let offset=0;
    const canvas=model.breakdown.map(item=>{const width=barWidth*item.count/total,bar={type:'rect',x:offset,y:0,w:width,h:5,color:tones[item.tone]};offset+=width;return bar;});
    return [{canvas,margin:[0,14,0,9]},{text:model.breakdown.flatMap((item,index)=>[{text:(index?'     ':'')+item.count+' ',bold:true,color:tones[item.tone]},{text:item.label,color:muted}]),fontSize:8.5,lineHeight:1.5,margin:[0,0,0,7]}];
  }
  function map(model){
    const hosts=[...new Set(model.rows.filter(row=>['reachable','open','closed'].includes(row.status)).map(row=>row.address))],shown=hosts.slice(0,16);
    if(!shown.length)return [note('Aucune réponse confirmée à représenter. Une absence de réponse ne prouve pas l’absence d’une machine.',model.accent)];
    const height=110+Math.ceil(shown.length/4)*85,nodes=shown.map((address,index)=>({address,x:115+(index%4)*230,y:115+Math.floor(index/4)*85}));
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="920" height="'+height+'" viewBox="0 0 920 '+height+'">'+nodes.map(node=>'<line x1="460" y1="40" x2="'+node.x+'" y2="'+node.y+'" stroke="#b5c7d5" stroke-width="1.5"/>').join('')+'<rect x="385" y="18" width="150" height="42" rx="6" fill="'+navy+'"/><text x="460" y="44" text-anchor="middle" font-family="Roboto" font-size="12" fill="white">AGENT</text>'+nodes.map((node,index)=>'<rect x="'+(node.x-102)+'" y="'+(node.y-20)+'" width="204" height="54" rx="6" fill="#f4f7fa" stroke="#6eafc5"/><text x="'+node.x+'" y="'+(node.y-3)+'" text-anchor="middle" font-family="Roboto" font-size="10" fill="#648496">'+(index+1)+'</text><text x="'+node.x+'" y="'+(node.y+17)+'" text-anchor="middle" font-family="Roboto" font-size="'+(node.address.length>25?8:12)+'" fill="#223a4c">'+xml(node.address)+'</text>').join('')+'</svg>';
    return [{svg,width:523,margin:[0,4,0,0]},note('Vue logique des réponses depuis l’agent, sans représentation du câblage physique.'+(hosts.length>shown.length?' '+shown.length+' adresses sur '+hosts.length+' représentées ; toutes les observations figurent dans le tableau.':''),model.accent)];
  }
  function definition(model,mark=''){
    const metadata=(title,value)=>({stack:[{text:title,style:'eyebrow',color:'#8fa3b9',margin:[0,0,0,5]},{text:text(value),fontSize:8.5,color:'#fff'}]});
    const content=[
      {table:{widths:['*'],body:[[{fillColor:navy,stack:[{text:model.kicker,fontSize:7.5,bold:true,color:model.accent,characterSpacing:1.1,margin:[0,0,0,12]},{text:model.title,fontSize:23,bold:true,color:'#fff',margin:[0,0,0,7]},{text:model.target,fontSize:17,color:model.accent,margin:[0,0,0,10]},{text:model.name,fontSize:9,color:'#b9c7d7',margin:[0,0,0,20]},{columns:[metadata('DATE DU RELEVÉ',model.captured),metadata('SOURCE',model.source)],columnGap:18}]}]]},layout:{hLineWidth:()=>0,vLineWidth:()=>0,paddingLeft:()=>20,paddingRight:()=>20,paddingTop:()=>22,paddingBottom:()=>20},margin:[0,0,0,15]},
      {columns:[{text:'État : '+model.status},{text:model.rows.length.toLocaleString('fr-FR')+' observation(s)',alignment:'right'}],fontSize:8,color:muted,margin:[0,0,0,12]},
      {table:{widths:['*','*','*','*'],body:[model.metrics.map(([value,label])=>({fillColor:'#f1f5f8',stack:[{text:Number(value).toLocaleString('fr-FR'),fontSize:22,bold:true,color:ink,margin:[0,0,0,5]},{text:label,fontSize:7.5,color:muted}]}))]},layout:{hLineWidth:()=>0,vLineWidth:()=>4,vLineColor:()=>'#fff',paddingLeft:()=>9,paddingRight:()=>9,paddingTop:()=>12,paddingBottom:()=>12},margin:[0,0,0,3]},
      {toc:{title:{text:'SOMMAIRE',style:'eyebrow'},numberStyle:{fontSize:8.5}},margin:[0,14,0,0]},heading('01','Synthèse'),{text:model.summary,fontSize:10.5,lineHeight:1.4},...distribution(model),
      {text:'INFORMATIONS DU SCAN',style:'eyebrow',margin:[0,16,0,4]},context(model),note(model.limit,model.accent),
      ...(model.warnings.length?[{text:'Notes de collecte',fontSize:9,bold:true,color:muted,margin:[0,14,0,3]},...model.warnings.map(value=>({text:'• '+value,fontSize:8.2,color:muted,lineHeight:1.35,margin:[0,3,0,3]}))]:[])
    ];
    if(model.kind==='map')content.push(heading('02','Carte du périmètre'),...map(model));
    content.push({...heading(model.kind==='map'?'03':'02',model.kind==='vulnerability'?'Preuves & recommandations':model.kind==='passive'?'Observations réseau locales':model.kind==='map'?'Hôtes & preuves':'Services & réponses'),...(model.kind==='vulnerability'?{pageBreak:'before'}:{})},{text:'Toutes les observations reçues · Filtres de l’écran non appliqués',fontSize:7.5,color:muted,margin:[0,0,0,10]},...results(model));
    if(model.kind==='active')content.push(...riskyPorts(model.rows));
    if(model.intelligence){
      const intel=model.intelligence;
      content.push({...heading('CERT-FR','Avis, CVE et applicabilité'),pageBreak:'before'},note(intel.message||'La consultation CERT-FR n’est pas disponible pour ce rapport.',model.accent),{text:'État : '+intel.status+' · Consultation : '+(intel.checkedAt||'Non fournie')+' · '+intel.bulletinsExamined+' bulletin(s) examiné(s) / '+intel.candidates+' candidat(s)',fontSize:8,color:muted,margin:[0,8,0,12]});
      for(const finding of intel.findings){
        content.push({text:finding.product+' '+finding.version+' · '+(finding.applicability==='version-in-range'?'Version dans la plage publiée':'Applicabilité à vérifier'),fontSize:11,bold:true,margin:[0,12,0,6]},{text:finding.title,fontSize:9,bold:true},{text:finding.summary,fontSize:8,lineHeight:1.35,margin:[0,5,0,5]},{text:'Observation : '+finding.evidence+' · '+finding.source,fontSize:8,color:muted},{text:'Versions concernées : '+finding.affected.join(' ; '),fontSize:8,lineHeight:1.35,margin:[0,5,0,5]},{text:finding.solution,fontSize:8,lineHeight:1.35},{text:finding.reference+' · '+finding.url,link:finding.url,fontSize:8,color:'#236589',margin:[0,7,0,4]},...finding.cves.map(cve=>({text:cve,link:'https://www.cve.org/CVERecord?id='+cve,fontSize:7.5,color:'#236589',margin:[0,2,0,2]})));
      }
      content.push(note('Vérifier les conditions d’exploitation et les correctifs rétroportés dans les bulletins. Consultation limitée à 20 produits et 20 bulletins, non exhaustive. Une absence de correspondance ne confirme pas l’absence de vulnérabilité.',model.accent));
    }
    if(model.reference){
      const names={added:'Nouvelle',removed:'Absente',changed:'Modifiée'},describe=row=>[label(row.status),row.macAddress,row.service,row.product,row.version,row.detail].filter(Boolean).join(' · ');
      content.push(heading(model.kind==='map'?'04':'03','Évolution du relevé'),note('Référence : '+model.reference.name+' · '+model.reference.date+'. Comparer le même périmètre et les mêmes options. Une absence ne confirme pas une disparition réelle.',model.accent));
      const changes=model.reference.changes;
      content.push(changes.length?table(['Évolution','Adresse / contrôle','Avant','Actuellement'],changes.map(change=>[names[change.type],[change.row.address,change.row.port==null?'':'Port '+change.row.port,change.row.checkId].filter(Boolean).join('\n'),change.before?describe(change.before):change.type==='removed'?describe(change.row):'—',change.type==='removed'?'—':describe(change.row)]),['13%','23%','32%','32%']):{text:'Aucun changement dans les observations détaillées.',fontSize:9,color:muted,margin:[0,8,0,0]});
    }
    content.push(...glossary(model.kind));
    return {
      pageSize:'A4',pageMargins:[36,64,36,48],compress:true,
      info:{title:'WolfGuard · '+model.short+' · '+model.target,author:'WolfGuard',subject:model.name,creator:'WolfGuard'},
      defaultStyle:{font:'Roboto',fontSize:9,color:ink},
      styles:{section:{fontSize:14,bold:true,color:ink,margin:[0,19,0,11]},eyebrow:{fontSize:7,bold:true,color:muted,characterSpacing:.7}},
      background:(_page,size)=>({canvas:[{type:'rect',x:0,y:0,w:size.width,h:46,color:navy},{type:'rect',x:0,y:0,w:size.width,h:3,color:model.accent}]}),
      header:()=>({margin:[36,11,36,0],columns:[...(mark?[{svg:mark,width:25,margin:[0,0,9,0]}]:[]),{stack:[{text:'WolfGuard',bold:true,fontSize:13,color:'#fff'},{text:'OBSERVATION & SÉCURITÉ RÉSEAU',fontSize:5.8,characterSpacing:1,color:'#b9c7d7'}],width:'*'},{text:model.short,fontSize:8,color:'#b9c7d7',alignment:'right',margin:[0,6,0,0]}]}),
      footer:(page,total)=>({margin:[36,12,36,0],columns:[{text:'Rapport généré le '+model.generated,fontSize:7,color:muted},{text:'WolfGuard · '+page+' / '+total,fontSize:7,color:muted,alignment:'right'}]}),
      pageBreakBefore:(node,container)=>node.headlineLevel===1&&!container.getFollowingNodesOnPage().length,
      content
    };
  }
  async function create(model){
    const [pdf,mark]=await Promise.all([engine(),logo()]);
    const data=await pdf.createPdf(definition(model,mark)).getBuffer();
    return new Uint8Array(data);
  }
  // Any other report: the caller builds the document from the WolfGuard logo.
  async function render(makeDefinition){
    const [pdf,mark]=await Promise.all([engine(),logo()]);
    return new Uint8Array(await pdf.createPdf(makeDefinition(mark)).getBuffer());
  }
  return {definition,create,render};
})();
