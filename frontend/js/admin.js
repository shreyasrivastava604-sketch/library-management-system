const $a = (selector) => document.querySelector(selector);
const escA = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let adminToastTimer;

function adminToast(message, error = false) {
  const el = $a('#portal-toast');
  el.textContent = message;
  el.classList.toggle('error', error);
  el.classList.add('visible');
  clearTimeout(adminToastTimer);
  adminToastTimer = setTimeout(() => el.classList.remove('visible'), 3000);
}
function adminSignOut() {
  localStorage.removeItem('library_token');
  localStorage.removeItem('library_user');
  location.href = 'login.html';
}
const fmtA = (value) => value ? new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

async function loadRequests() {
  const requests = await get('/api/requests');
  const pending = requests.filter((request) => request.status === 'Pending');
  $a('#pending-count').textContent = pending.length;
  $a('#admin-request-list').innerHTML = requests.map((request) => `<tr>
    <td><strong>${escA(request.bookTitle)}</strong><small>${escA(request.bookAuthor)} · ${escA(request.bookId)}</small></td>
    <td><strong>${escA(request.memberName)}</strong><small>${escA(request.memberId)}</small></td>
    <td>${fmtA(request.createdAt)}</td><td>${request.available} available</td>
    <td><span class="request-status status-${request.status.toLowerCase()}">${escA(request.status)}</span></td>
    <td>${request.status === 'Pending' ? `<div class="request-actions"><button class="accept-button" data-action="accept" data-id="${request.id}">Accept</button><button class="reject-button" data-action="reject" data-id="${request.id}">Decline</button></div>` : request.issueId ? `Issue #${request.issueId}` : '—'}</td>
  </tr>`).join('') || '<tr><td colspan="6" class="portal-empty">No book requests yet.</td></tr>';
}

async function startAdmin() {
  if (!localStorage.getItem('library_token')) return adminSignOut();
  try {
    const user = await get('/api/auth/me');
    if (user.role !== 'admin') return adminSignOut();
    await loadRequests();
  } catch (_error) { adminSignOut(); }
}

$a('#admin-request-list').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  button.disabled = true;
  try {
    const action = button.dataset.action;
    const result = await send('POST', `/api/requests/${button.dataset.id}/${action}`);
    adminToast(result.message);
    await loadRequests();
  } catch (error) { adminToast(error.message, true); button.disabled = false; }
});
$a('#refresh-requests').addEventListener('click', () => loadRequests().catch((error) => adminToast(error.message, true)));
$a('#logout').addEventListener('click', adminSignOut);
$a('#password-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  try {
    const result = await send('PATCH', `/api/members/${encodeURIComponent(values.id.trim().toUpperCase())}/password`, { password: values.password });
    adminToast(result.message);
    form.reset();
  } catch (error) { adminToast(error.message, true); }
});
startAdmin();
