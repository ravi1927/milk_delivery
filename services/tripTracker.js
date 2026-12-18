import * as Location from 'expo-location';
import { pingTrip, startTrip, stopTrip } from './trips';
import { TRIP_GPS_TASK } from './tripTask';

let watch = null;
let listeners = new Set();

function emit(trip) {
  listeners.forEach((fn) => {
    try { fn(trip); } catch { /* ignore listener errors */ }
  });
}

export function onTripUpdate(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

async function send(coords) {
  if (!coords) return;
  const trip = await pingTrip({ latitude: coords.latitude, longitude: coords.longitude });
  emit(trip);
  return trip;
}

export async function beginTracking() {
  const foreground = await Location.requestForegroundPermissionsAsync();
  if (!foreground.granted) throw new Error('Location permission is needed to start the milk collection trip.');
  const trip = await startTrip();
  emit(trip);
  if (!watch) {
    watch = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.Balanced, timeInterval: 8000, distanceInterval: 12 },
      (loc) => { send(loc.coords).catch(() => {}); },
    );
  }
  try {
    const background = await Location.requestBackgroundPermissionsAsync();
    if (background.granted) {
      const started = await Location.hasStartedLocationUpdatesAsync(TRIP_GPS_TASK).catch(() => false);
      if (!started) {
        await Location.startLocationUpdatesAsync(TRIP_GPS_TASK, {
          accuracy: Location.Accuracy.Balanced,
          timeInterval: 15000,
          distanceInterval: 20,
          foregroundService: {
            notificationTitle: 'Dhaara A2 Milk',
            notificationBody: 'Tracking the milk collection route.',
          },
          pausesUpdatesAutomatically: false,
        });
      }
    }
  } catch { /* foreground tracking still runs */ }
  try {
    const now = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    await send(now.coords);
  } catch { /* first ping can wait */ }
  return trip;
}

export async function endTracking() {
  try { watch?.remove(); } catch { /* already gone */ }
  watch = null;
  try {
    const started = await Location.hasStartedLocationUpdatesAsync(TRIP_GPS_TASK).catch(() => false);
    if (started) await Location.stopLocationUpdatesAsync(TRIP_GPS_TASK);
  } catch { /* ignore */ }
  const trip = await stopTrip();
  emit(trip);
  return trip;
}
