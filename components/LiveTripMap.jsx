import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import CustomerMap from './CustomerMap';
import { colors } from '../constants/theme';
import { tripKm } from '../services/trips';
import { hasCoords } from '../services/geo';

export default function LiveTripMap({ trip, home, title = 'Live tracking', subtitle }) {
  const boyPoint = trip && trip.latitude != null && trip.longitude != null
    ? { latitude: Number(trip.latitude), longitude: Number(trip.longitude), title: trip.boyName ? `${trip.boyName} • ${tripKm(trip)}` : 'Delivery boy', color: '#2D8A36' }
    : null;
  const homePoint = hasCoords(home)
    ? { latitude: Number(home.latitude), longitude: Number(home.longitude), title: home.title || 'Your house', color: '#1578C8' }
    : null;
  const points = [boyPoint, homePoint].filter(Boolean);
  const live = trip?.status === 'active';
  return (
    <View style={styles.card}>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.sub}>{subtitle || (live ? `${trip.boyName || 'Delivery boy'} is on the route • ${tripKm(trip)}` : 'The delivery boy has not started yet.')}</Text>
      {points.length ? <View style={styles.map}><CustomerMap points={points} height={220} /></View> : null}
      {live && trip.lastAt ? <Text style={styles.meta}>Last update {new Date(trip.lastAt).toLocaleTimeString('en-IN')}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: colors.border, marginBottom: 10 },
  title: { fontWeight: '900', color: colors.text, fontSize: 16 },
  sub: { color: colors.muted, marginTop: 4, lineHeight: 18, fontSize: 13 },
  map: { marginTop: 10 },
  meta: { color: colors.muted, fontSize: 12, marginTop: 8 },
});
