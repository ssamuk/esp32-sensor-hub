const form = document.getElementById('login');
const message = document.getElementById('message');
const button = form.querySelector('button');
form.addEventListener('submit', async event => {
  event.preventDefault();
  button.disabled = true;
  message.textContent = 'Kirjaudutaan…';
  try {
    const result = await fetch('/api/v1/auth/login', { method: 'POST', credentials: 'same-origin',
      signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: form.elements.namedItem('username').value,
        password: form.elements.namedItem('password').value }) });
    form.elements.namedItem('password').value = '';
    if (result.ok) { window.location.replace('/'); return; }
    message.textContent = result.status === 401 ? 'Käyttäjätunnus tai salasana on väärä.' :
      result.status === 429 ? 'Liian monta yritystä. Odota minuutti ennen uutta yritystä.' :
        'Kirjautuminen ei onnistunut. Yritä hetken kuluttua uudelleen.';
  } catch { message.textContent = 'Palvelimeen ei saada yhteyttä. Yritä hetken kuluttua uudelleen.'; }
  finally { form.elements.namedItem('password').value = ''; button.disabled = false; }
});
