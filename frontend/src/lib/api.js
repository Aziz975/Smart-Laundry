const BASE = import.meta.env.VITE_API_URL ?? 'http://localhost:5000/api/v1';

let token = null; // kept in memory only, so injected scripts cannot read it from storage
let refreshing = null;
let onSignedOut = () => {};
export const setSignedOutHandler = (fn) => { onSignedOut = fn; };

export class ApiError extends Error {
  constructor(status, { message, fields } = {}) {
    super(message ?? 'Something went wrong. Please try again.');
    this.status = status;
    this.fields = fields ?? {};
  }
}

// Each tab remembers its role, so client, rider and admin tabs can run side by side.
const ROLE_KEY = 'laundry.role';
export const savedRole = () => sessionStorage.getItem(ROLE_KEY) ?? localStorage.getItem(ROLE_KEY);
const saveRole = (role) => {
  sessionStorage.setItem(ROLE_KEY, role);
  localStorage.setItem(ROLE_KEY, role);
};

async function send(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(BASE + path, {
      method,
      credentials: 'include',
      headers: { ...(body && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, { message: 'Cannot reach the server. Check your connection and try again.' });
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.error);
  return data;
}

function startSession({ accessToken, user }) {
  token = accessToken;
  saveRole(user.role);
  return user;
}

/** Gets a new access token from the refresh cookie. Calls made together share one request. */
export function refreshSession() {
  const role = savedRole();
  if (!role) return Promise.reject(new ApiError(401));
  refreshing ??= send('/auth/refresh', { method: 'POST', body: { role } }).then(startSession).finally(() => { refreshing = null; });
  return refreshing;
}

export async function api(path, options) {
  try {
    return await send(path, options);
  } catch (err) {
    if (err.status !== 401 || !token) throw err;
    try {
      await refreshSession();
    } catch (refreshErr) {
      if (refreshErr.status === 401) {
        token = null;
        onSignedOut();
      }
      throw refreshErr;
    }
    return send(path, options);
  }
}
export const post = (path, body = {}) => api(path, { method: 'POST', body });
export const put = (path, body) => api(path, { method: 'PUT', body });
export const patch = (path, body = {}) => api(path, { method: 'PATCH', body });
export const del = (path) => api(path, { method: 'DELETE' });

export const login = async (body) => startSession(await send('/auth/login', { method: 'POST', body }));
export const register = async (body) => startSession(await send('/auth/register', { method: 'POST', body }));
export const changePassword = async (body) => startSession(await post('/auth/change-password', body));
export async function logout() {
  await send('/auth/logout', { method: 'POST', body: { role: savedRole() } }).catch(() => {});
  token = null;
  sessionStorage.removeItem(ROLE_KEY);
  localStorage.removeItem(ROLE_KEY);
}

/** A token with at least 30 seconds left, for opening the socket. */
export async function freshToken() {
  const exp = token ? JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).exp : 0;
  if (exp * 1000 < Date.now() + 30000) await refreshSession();
  return token;
}
