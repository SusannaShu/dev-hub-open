import { API, $ } from './utils.js';

export function initAuth(onSuccess) {
  function checkAuth() {
    fetch(`${API}/api/sources`, { credentials: 'include' })
      .then(r => { if (r.ok) return r.json(); throw new Error(); })
      .then(() => { showMain(); })
      .catch(() => { $('#auth-screen').style.display = 'flex'; $('#main-screen').style.display = 'none'; });
  }

  function showMain() {
    $('#auth-screen').style.display = 'none';
    $('#main-screen').style.display = 'flex';
    if (onSuccess) onSuccess();
  }

  function authenticate() {
    const id = $('#auth-identifier').value.trim();
    const pw = $('#auth-password').value;
    if (!id || !pw) { $('#auth-error').textContent = 'Both fields required'; return; }
    $('#auth-error').textContent = '';
    fetch(`${API}/api/auth`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: id, password: pw }), credentials: 'include',
    }).then(async r => {
      const d = await r.json();
      if (r.ok) showMain();
      else { $('#auth-error').textContent = d.error || 'Login failed'; $('#auth-password').value = ''; }
    }).catch(() => { $('#auth-error').textContent = 'Cannot reach server'; });
  }

  $('#auth-btn')?.addEventListener('click', authenticate);
  $('#auth-password')?.addEventListener('keydown', e => { if (e.key === 'Enter') authenticate(); });
  $('#auth-identifier')?.addEventListener('keydown', e => { if (e.key === 'Enter') $('#auth-password').focus(); });

  checkAuth();
}
