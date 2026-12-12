// API access layer. The token (if the server demands one) lives in sessionStorage only.
const KEY = "femida.token";
export const getToken = () => sessionStorage.getItem(KEY) || "";
export const setToken = (t) => (t ? sessionStorage.setItem(KEY, t) : sessionStorage.removeItem(KEY));

export class ApiError extends Error {
  constructor(status, code, message, problems, body) {
    super(message);
    this.status = status; this.code = code; this.problems = problems || []; this.body = body;
  }
}

let authHandler = null;
export const onAuthRequired = (fn) => { authHandler = fn; };

async function request(method, path, body, headers = {}) {
  const init = { method, headers: { accept: "application/json", ...headers } };
  const t = getToken();
  if (t) init.headers.authorization = `Bearer ${t}`;
  if (body !== undefined) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(path, init); }
  catch (e) { throw new ApiError(0, "network", "Cannot reach the FEMIDA server"); }
  if (res.status === 401 && authHandler) {
    await authHandler();
    return request(method, path, body, headers);
  }
  return res;
}

async function parseError(res) {
  let b = null;
  try { b = await res.json(); } catch { /* not json */ }
  const e = b && b.error ? b.error : {};
  return new ApiError(res.status, e.code || "http_error", e.message || `HTTP ${res.status}`, e.problems, b);
}

export async function api(method, path, body, headers) {
  const res = await request(method, path, body, headers);
  if (!res.ok) throw await parseError(res);
  return res.json();
}

/** Downloads through fetch so the bearer token is sent; then saves via an object URL. */
export async function download(path, filename) {
  const res = await request("GET", path);
  if (!res.ok) throw await parseError(res);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export const cache = {};
export async function meta() {
  if (!cache.meta) cache.meta = await api("GET", "/api/meta");
  return cache.meta;
}
