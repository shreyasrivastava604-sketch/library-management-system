const form = document.querySelector('#login-form');
const errorBox = document.querySelector('#login-error');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorBox.textContent = '';
  const button = form.querySelector('button');
  button.disabled = true;
  button.innerHTML = 'Signing in…';
  try {
    const values = Object.fromEntries(new FormData(form));
    const result = await send('POST', '/api/auth/login', values);
    localStorage.setItem('library_token', result.token);
    localStorage.setItem('library_user', JSON.stringify(result.user));
    location.href = result.user.role === 'admin' ? 'admin.html' : 'dashboard.html';
  } catch (error) {
    errorBox.textContent = error.message === 'Incorrect ID or password' ? 'That ID and password do not match. Please try again.' : error.message;
    button.disabled = false;
    button.innerHTML = 'Sign in <span>→</span>';
  }
});
