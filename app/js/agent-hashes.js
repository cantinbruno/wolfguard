'use strict';
// Lists the SHA-256 of every published agent file, read from the integrity file published with the site.
(()=>{
  const status=document.querySelector('#hashStatus'),table=document.querySelector('#hashTable');
  fetch('downloads/agent-integrity.json',{cache:'no-cache'}).then(response=>{
    if(!response.ok)throw new Error('Empreintes indisponibles.');
    return response.json();
  }).then(data=>{
    const rows=Object.entries(data).filter(([name,hash])=>/^[\w.-]+$/.test(name)&&/^[a-f0-9]{64}$/.test(String(hash)));
    if(!rows.length)throw new Error('Aucune empreinte publiée.');
    const body=table.querySelector('tbody');
    for(const [name,hash] of rows.sort(([a],[b])=>a.localeCompare(b))){
      const row=body.insertRow(),file=row.insertCell(),value=row.insertCell();
      file.textContent=name;const code=document.createElement('code');code.textContent=hash;value.append(code);
    }
    table.hidden=false;status.textContent=rows.length+' fichier'+(rows.length>1?'s':'')+' publié'+(rows.length>1?'s':'')+'.';
  }).catch(error=>{status.textContent=error.message;});
})();
