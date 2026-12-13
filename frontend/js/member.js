const $m = (selector) => document.querySelector(selector);
const escM = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tokenM = localStorage.getItem('library_token');
let dashboardData;
let toastTimer;

function showToast(message, error = false) {
  const el = $m('#portal-toast');
  el.textContent = message;
  el.classList.toggle('error', error);
  el.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('visible'), 3000);
}
function signOut() {
  localStorage.removeItem('library_token');
  localStorage.removeItem('library_user');
  location.href = 'login.html';
}
const fmtM = (date) => date ? new Date(`${date.slice(0, 10)}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

async function loadDashboard() {
  if (!tokenM) return signOut();
  try {
    dashboardData = await get('/api/member/dashboard');
    $m('#member-name').textContent = dashboardData.member.name.split(' ')[0];
    $m('#member-id').textContent = dashboardData.member.id;
    $m('#profile-id').textContent = dashboardData.member.id;
    $m('#profile-department').textContent = dashboardData.member.department || 'General';
    $m('#profile-status').textContent = dashboardData.member.status;
    $m('#profile-joined').textContent = fmtM(dashboardData.member.joinedAt);
    $m('#active-count').textContent = dashboardData.issues.filter((i) => !i.returned).length;
    $m('#pending-count').textContent = dashboardData.requests.filter((r) => r.status === 'Pending').length;
    $m('#available-count').textContent = dashboardData.books.filter((b) => b.available > 0).length;
    renderCatalog(); renderActivity();
  } catch (error) {
    if (error.message.includes('log in') || error.message.includes('unavailable')) signOut();
    else showToast(error.message, true);
  }
}

function renderCatalog() {
  const term = $m('#book-search').value.trim().toLowerCase();
  const pending = new Set(dashboardData.requests.filter((r) => r.status === 'Pending').map((r) => r.bookId));
  const books = dashboardData.books.filter((book) => book.available > 0 && `${book.title} ${book.author} ${book.category}`.toLowerCase().includes(term));
  $m('#catalog-list').innerHTML = books.map((book, i) => {
    const hasPending = pending.has(book.id);
    const unavailable = book.available < 1;
    return `<article class="catalog-card">
      <div class="catalog-cover tone-${i % 4}"><span>${escM(book.category.toUpperCase())}</span><strong>${escM(book.title.split(/\s+/).slice(0, 3).join(' '))}</strong><small>${escM(book.id)}</small></div>
      <div class="catalog-info"><div class="catalog-topline"><span>${escM(book.category)}</span><b class="availability ${unavailable ? 'sold-out' : ''}">${unavailable ? 'Unavailable' : `${book.available} available`}</b></div>
        <h3>${escM(book.title)}</h3><p class="catalog-author">by ${escM(book.author)}</p><p class="catalog-description">${escM(book.description || 'A title from the library collection.')}</p>
        <button class="request-button" data-book="${escM(book.id)}" ${unavailable || hasPending ? 'disabled' : ''}>${hasPending ? 'Request pending' : unavailable ? 'Currently unavailable' : 'Request this book'} <span>→</span></button></div>
    </article>`;
  }).join('') || '<div class="portal-empty">No books match that search. Try another title or author.</div>';
}

function renderActivity() {
  const requests = dashboardData.requests;
  $m('#request-list').innerHTML = requests.map((request) => `<article class="activity-row"><div><strong>${escM(request.bookTitle)}</strong><small>${escM(request.bookAuthor)} · ${fmtM(request.createdAt)}</small></div><span class="request-status status-${request.status.toLowerCase()}">${escM(request.status)}</span></article>`).join('') || '<p class="activity-empty">Your book requests will appear here.</p>';
  const issues = dashboardData.issues;
  $m('#issue-list').innerHTML = issues.map((issue) => `<article class="activity-row"><div><strong>${escM(issue.bookTitle)}</strong><small>Due ${fmtM(issue.due)}</small></div><span class="request-status ${issue.returned ? 'status-returned' : 'status-accepted'}">${issue.returned ? 'Returned' : 'Borrowed'}</span></article>`).join('') || '<p class="activity-empty">No borrowed books at the moment.</p>';
}

$m('#book-search').addEventListener('input', renderCatalog);
$m('#catalog-list').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-book]');
  if (!button || button.disabled) return;
  button.disabled = true;
  try {
    const result = await send('POST', '/api/requests', { bookId: button.dataset.book });
    showToast(result.message);
    await loadDashboard();
  } catch (error) { showToast(error.message, true); button.disabled = false; }
});
$m('#logout').addEventListener('click', signOut);
$m('#change-password-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  try {
    const result = await send('POST', '/api/member/password', values);
    showToast(result.message);
    form.reset();
  } catch (error) { showToast(error.message, true); }
});
async function startMember() {
  if (!tokenM) return signOut();
  try {
    const user = await get('/api/auth/me');
    if (user.role !== 'member') return signOut();
    await loadDashboard();
  } catch (_error) { signOut(); }
}

startMember();
