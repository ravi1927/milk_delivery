import * as TaskManager from 'expo-task-manager';
import { pingTrip } from './trips';

export const TRIP_GPS_TASK = 'dhaara-trip-gps';

if (!globalThis.__dhaaraTripTask) {
  globalThis.__dhaaraTripTask = true;
  TaskManager.defineTask(TRIP_GPS_TASK, async ({ data, error }) => {
    if (error || !data?.locations?.length) return;
    const loc = data.locations[data.locations.length - 1];
    const coords = loc?.coords;
    if (!coords) return;
    try {
      await pingTrip({ latitude: coords.latitude, longitude: coords.longitude });
    } catch { /* keep tracking even if one ping fails */ }
  });
}
