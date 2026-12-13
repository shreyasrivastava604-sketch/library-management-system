const $p = (s) => document.querySelector(s);
const escP = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tokenP = localStorage.getItem('library_token');
let memberData;
const logoutMember = () => { localStorage.removeItem('library_token'); localStorage.removeItem('library_user'); location.href = 'login.html'; };
const dateP = (s) => s ? new Date(s.slice(0, 10) + 'T12:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';
const isLate = (i) => !i.returned && i.due < new Date().toISOString().slice(0, 10);
function toastP(message, error = false) { const box = $p('#portal-toast'); if (!box) return; box.textContent = message; box.classList.toggle('error', error); box.classList.add('visible'); setTimeout(() => box.classList.remove('visible'), 2800); }
async function startMemberPage() {
  if (!tokenP) return logoutMember();
  try {
    const me = await get('/api/auth/me');
    if (me.role !== 'member') return location.replace('admin.html');
    memberData = await get('/api/member/dashboard');
    const name = memberData.member.name || 'Member';
    if ($p('#user-name')) $p('#user-name').textContent = name;
    if ($p('#user-avatar')) $p('#user-avatar').textContent = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
    const page = location.pathname.split('/').pop();
    if (page === 'member-profile.html') renderProfile();
    if (page === 'member-browse.html') renderBooks();
    if (page === 'member-issued.html') renderIssues();
    if (page === 'member-due.html') renderDues();
  } catch (_error) { logoutMember(); }
}
function renderProfile() {
  const m = memberData.member;
  [['profile-id', m.id], ['profile-name', m.name], ['profile-email', m.email || ''], ['profile-phone', m.phone || ''], ['profile-department', m.department || 'General'], ['profile-status', m.status]].forEach(([id, value]) => { $p('#' + id).value = value; });
  const form = $p('#profile-form'), inputs = [...form.querySelectorAll('input[name]')], edit = $p('#edit-profile'), cancel = $p('#cancel-profile'), save = $p('#save-profile');
  edit.onclick = () => { inputs.forEach((input) => input.disabled = false); edit.hidden = true; cancel.hidden = false; save.hidden = false; };
  cancel.onclick = renderProfile;
  form.onsubmit = async (event) => { event.preventDefault(); try { const result = await send('PATCH', '/api/member/profile', Object.fromEntries(new FormData(form))); toastP(result.message); memberData = await get('/api/member/dashboard'); renderProfile(); } catch (error) { toastP(error.message, true); } };
}
function renderBooks() {
  const filter = $p('#category-filter');
  [...new Set(memberData.books.map((book) => book.category))].forEach((category) => { const option = document.createElement('option'); option.value = category; option.textContent = category; filter.append(option); });
  const draw = () => { const term = $p('#book-search').value.toLowerCase(), category = filter.value; const books = memberData.books.filter((book) => (!category || book.category === category) && (book.title + ' ' + book.author).toLowerCase().includes(term)); $p('#books-body').innerHTML = books.map((book) => '<tr><td>' + escP(book.id) + '</td><td>' + escP(book.title) + '</td><td>' + escP(book.author) + '</td><td>1</td><td>' + escP(book.category) + '</td><td><span class="badge">' + book.available + ' Available</span></td></tr>').join('') || '<tr><td colspan="6" class="empty-row">No books match your search.</td></tr>'; };
  $p('#book-search').oninput = draw; filter.onchange = draw; draw();
}
function issueRow(issue, extended = true) {
  const status = issue.returned ? 'RETURNED' : isLate(issue) ? 'OVERDUE' : 'ISSUED';
  const fine = isLate(issue) ? Math.max(0, Math.ceil((Date.now() - new Date(issue.due + 'T12:00:00')) / 86400000)) * 5 : 0;
  return extended ? '<tr><td>' + escP(issue.bookId) + '</td><td>' + escP(issue.bookTitle) + '</td><td>' + dateP(issue.issued) + '</td><td>' + dateP(issue.due) + '</td><td>' + (issue.returned ? dateP(issue.issued) : '—') + '</td><td><span class="badge">' + status + '</span></td><td>₹' + fine.toFixed(2) + '</td></tr>' : '<tr><td>' + escP(issue.bookTitle) + '</td><td>' + dateP(issue.issued) + '</td><td>' + dateP(issue.due) + '</td><td><span class="badge">' + status + '</span></td><td>₹' + fine.toFixed(2) + '</td></tr>';
}
function renderIssues() {
  const all = memberData.issues, open = all.filter((issue) => !issue.returned), late = open.filter(isLate);
  const soon = open.filter((issue) => !isLate(issue) && new Date(issue.due + 'T12:00:00') - Date.now() < 7 * 86400000);
  $p('#stat-total').textContent = open.length; $p('#stat-soon').textContent = soon.length; $p('#stat-overdue').textContent = late.length;
  $p('#stat-fine').textContent = '₹' + late.reduce((sum, issue) => sum + Math.max(0, Math.ceil((Date.now() - new Date(issue.due + 'T12:00:00')) / 86400000)) * 5, 0).toFixed(2);
  $p('#issued-body').innerHTML = all.map((issue) => issueRow(issue)).join('') || '<tr><td colspan="7" class="empty-row">No issue history yet.</td></tr>';
}
function renderDues() { const open = memberData.issues.filter((issue) => !issue.returned); $p('#due-body').innerHTML = open.map((issue) => issueRow(issue, false)).join('') || '<tr><td colspan="5" class="empty-row">No books currently due.</td></tr>'; }
$p('#logout')?.addEventListener('click', logoutMember);
startMemberPage();
