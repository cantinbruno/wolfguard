const capability = /^[a-f0-9]{64}$/.test(location.hash.slice(1)) ? location.hash.slice(1) : '';
history.replaceState(null, '', '/');
const form = document.querySelector('#login'), status = document.querySelector('#status');
const submit = document.querySelector('#submit'), close = document.querySelector('#close');
submit.disabled = !capability;
status.textContent = capability ? 'Saisissez vos deux codes, puis lancez le test.' : 'Rouvrez le lien complet fourni pour ce test local.';
async function post(route, data) {
  const response = await fetch(route, {method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error',
    headers: {'Content-Type': 'application/json', 'X-Local-Test': capability}, body: JSON.stringify(data)});
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Le test a échoué.');
  return result;
}
form.addEventListener('submit', async event => {
  event.preventDefault(); if (submit.disabled) return;
  submit.disabled = true; close.disabled = true;
  document.querySelector('#result').hidden = true;
  status.textContent = 'Vérification de la connexion et déchiffrement…';
  const credentials = {code: form.elements.code.value, otp: form.elements.otp.value, username: form.elements.username.value};
  form.reset();
  try {
    const result = await post('/test', credentials);
    document.querySelector('#counts').textContent = result.items + ' fiches et ' + result.folders + ' dossiers accessibles.';
    document.querySelector('#session').textContent = result.sessionClosed ? 'La session de test a été refermée.' : 'La fermeture de la session de test reste à confirmer.';
    document.querySelector('#result').hidden = false;
    status.textContent = 'Test réussi. Vous pouvez terminer le test local.';
  } catch (error) {status.textContent = error instanceof TypeError ? 'Le test local est fermé ou la connexion est indisponible.' : error.message;}
  finally {credentials.code = ''; credentials.otp = ''; credentials.username = ''; submit.disabled = false; close.disabled = false;}
});
close.addEventListener('click', async () => {
  close.disabled = true; submit.disabled = true; form.reset();
  try {await post('/close', {}); status.textContent = 'Test local terminé. Vous pouvez fermer cet onglet.';}
  catch {status.textContent = 'Le test local est déjà fermé.';}
});
