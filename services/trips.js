import * as api from './apiClient';

export const tripKm = (trip) => `${Number(trip?.km || 0).toFixed(2)} km`;

export async function listTrips() {
  if (!api.apiEnabled()) return [];
  const body = await api.listTrips();
  return Array.isArray(body.items) ? body.items : [];
}

export async function myTrip() {
  if (!api.apiEnabled()) return null;
  const body = await api.listTrips();
  return body.item || (Array.isArray(body.items) ? body.items.find((t) => t.status === 'active') || body.items[0] : null) || null;
}

export async function liveTrip() {
  if (!api.apiEnabled()) return null;
  const body = await api.listTrips();
  return body.item || null;
}

export async function startTrip() {
  if (!api.apiEnabled()) throw new Error('The tracking server is not configured.');
  const body = await api.startTrip();
  return body.item;
}

export async function pingTrip(coords) {
  if (!api.apiEnabled()) return null;
  const body = await api.pingTrip(coords);
  return body.item;
}

export async function stopTrip() {
  if (!api.apiEnabled()) return null;
  const body = await api.stopTrip();
  return body.item;
}
