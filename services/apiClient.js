// Optional PHP REST API client. Set API_BASE_URL in constants/business.js to enable it.
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { API_BASE_URL } from '../constants/business';

const TOKEN_KEY = 'milk_api_token';
export const apiEnabled = () => Boolean(String(API_BASE_URL || '').trim());
export const getToken = () => AsyncStorage.getItem(TOKEN_KEY);
export const clearToken = () => AsyncStorage.removeItem(TOKEN_KEY);

const emptyBootstrap = () => ({
  areas: [], customers: [], deliveries: [], substitutions: [], leave_requests: [], bills: [], users: [],
});

function parseBody(text) {
  if (!text || !String(text).trim()) return {};
  try { return JSON.parse(text); } catch { return {}; }
}

export function isAuthError(err) {
  return /authentication required|session expired/i.test(String(err?.message || ''));
}

async function request(path, options = {}) {
  if (!apiEnabled()) throw new Error('PHP API is not configured. Set API_BASE_URL in constants/business.js.');
  const token = await getToken();
  let bodyText = options.body;
  if (token && bodyText) {
    try {
      const parsed = JSON.parse(bodyText);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsed.access_token = token;
        bodyText = JSON.stringify(parsed);
      }
    } catch { /* keep original body */ }
  }
  const sep = path.includes('?') ? '&' : '?';
  const url = `${API_BASE_URL.replace(/\/$/, '')}${path}${token ? `${sep}access_token=${encodeURIComponent(token)}` : ''}`;
  let response;
  try {
    response = await fetch(url, {
      ...options,
      body: bodyText,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}`, 'X-Authorization': `Bearer ${token}` } : {}),
        ...(options.headers || {}),
      },
    });
  } catch {
    throw new Error('Cannot reach the API server. Check the phone network and API_BASE_URL.');
  }
  const text = await response.text().catch(() => '');
  const body = parseBody(text);
  if (response.status === 401) {
    const msg = body.error || 'Authentication required';
    if (/session expired/i.test(msg)) await clearToken();
    throw new Error(msg);
  }
  if (!response.ok) throw new Error(body.error || body.detail || `API request failed (${response.status})`);
  return body;
}

export async function loginApi(email, password) {
  const result = await request('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  if (!result?.token) throw new Error(result?.error || 'Login did not return a token.');
  await AsyncStorage.setItem(TOKEN_KEY, result.token);
  return result.user;
}
export async function logoutApi() {
  try { await request('/auth/logout', { method: 'POST', body: '{}' }); }
  catch { /* still clear local token */ }
  finally { await clearToken(); }
}
export async function getBootstrap() {
  const body = await request('/bootstrap');
  const data = body?.data && typeof body.data === 'object' ? body.data : {};
  return { ...emptyBootstrap(), ...data };
}
export async function list(resource) {
  const body = await request(`/${resource}`);
  return Array.isArray(body.items) ? body.items : [];
}
export async function save(resource, item) {
  const body = await request(`/${resource}`, { method: 'POST', body: JSON.stringify({ item }) });
  return body.item || item;
}
export async function remove(resource, id) {
  return request(`/${resource}/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
// JSON fallback. A phone photo uses uploadDeliveryProof, which posts /delivery-photos and marks the stop delivered.
export async function markDelivered(id, proofUri) {
  const body = await request('/deliveries', { method: 'POST', body: JSON.stringify({ item: { id, status: 'delivered', proofUri } }) });
  return body.item;
}

async function proofDataUrl(uri) {
  const value = String(uri || '');
  if (value.startsWith('data:')) return value;
  if (!value) throw new Error('Could not read the delivery photo.');
  try {
    const b64 = await FileSystem.readAsStringAsync(value, { encoding: 'base64' });
    if (!b64) throw new Error('empty');
    return `data:image/jpeg;base64,${b64}`;
  } catch {
    throw new Error('Could not read the delivery photo.');
  }
}

// POST {API_BASE_URL}/delivery-photos as JSON. The server stores the photo and marks that delivery delivered.
export async function uploadDeliveryProof(deliveryId, uri, extra = {}) {
  const imageBase64 = await proofDataUrl(uri);
  return request('/delivery-photos', {
    method: 'POST',
    body: JSON.stringify({
      deliveryId,
      imageBase64,
      litresLabel: extra.litresLabel || '',
      deliveredAt: extra.deliveredAt || new Date().toISOString(),
      alreadyStamped: !!extra.alreadyStamped,
    }),
  });
}

export async function updateMyLitres(milkQuantity) {
  return request('/my-milk', { method: 'POST', body: JSON.stringify({ milkQuantity }) });
}

export async function reportPayment(billId, reference = '') {
  return request('/my-payment', { method: 'POST', body: JSON.stringify({ billId, reference }) });
}

export async function listTrips() {
  return request('/trips');
}
export async function startTrip() {
  return request('/trips/start', { method: 'POST', body: '{}' });
}
export async function pingTrip({ latitude, longitude }) {
  return request('/trips/ping', { method: 'POST', body: JSON.stringify({ latitude, longitude }) });
}
export async function stopTrip() {
  return request('/trips/stop', { method: 'POST', body: '{}' });
}

export async function cleanupOldPhotos() {
  return request('/delivery-photos/cleanup', { method: 'POST', body: '{}' });
}

export async function ackSkip(id) {
  return request(`/skip_requests/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ seen: true }) });
}
export async function undoSkip(id) {
  return request(`/skip_requests/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ undo: true }) });
}
export async function createUser(user) {
  return request('/users', { method: 'POST', body: JSON.stringify(user) });
}
export async function updateUser(id, user) {
  const body = { ...user, id, _update: true };
  if (body.areaId === '' || body.areaId === undefined) body.areaId = null;
  if (!body.password) delete body.password;
  return request(`/users/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify(body) });
}
export async function changePassword(currentPassword, password) {
  return request('/auth/password', { method: 'POST', body: JSON.stringify({ currentPassword, password }) });
}
export async function me() { return (await request('/me')).user || null; }
