import React, { useCallback, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import Header from '../../components/Header';
import { Field, PrimaryButton, SectionTitle, SelectField } from '../../components/Field';
import { ResponsiveContainer, useResponsiveColumns } from '../../components/ResponsiveScreen';
import SheetModal from '../../components/SheetModal';
import * as s from '../../services/store';
import { colors } from '../../constants/theme';

const inactive = (u) => u.active === false || u.active === 0 || u.active === '0';

export default function DeliveryBoys() {
  const [boys, setBoys] = useState([]);
  const [areas, setAreas] = useState([]);
  const [leaveToday, setLeaveToday] = useState({});
  const [modal, setModal] = useState(false);
  const [editing, setEditing] = useState(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [areaId, setAreaId] = useState('');
  const [saving, setSaving] = useState(false);
  const cols = useResponsiveColumns(300);

  const load = async () => {
    try {
      const today = s.dateKey();
      const [users, areaRows, leaveRows] = await Promise.all([s.getUsers(), s.getAreas(), s.getLeaveRequests()]);
      const onLeave = {};
      for (const row of leaveRows) {
        if (row.date === today && row.status === 'approved' && row.boyId) onLeave[String(row.boyId)] = true;
      }
      setLeaveToday(onLeave);
      setAreas(areaRows.filter((a) => a.active !== false && a.active !== 0 && a.active !== '0'));
      setBoys(users.filter((u) => String(u.role || '').toLowerCase() === 'delivery').sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))));
    } catch (e) {
      Alert.alert('Could not load delivery boys', e.message);
    }
  };

  useFocusEffect(useCallback(() => { load(); }, []));

  const open = (boy = null) => {
    setEditing(boy);
    setName(boy?.name || '');
    setEmail(boy?.email || '');
    setPassword('');
    setAreaId(boy?.areaId || '');
    setModal(true);
  };

  const chooseArea = () => {
    if (!areas.length) return Alert.alert('Add an area first', 'Create a delivery area, then choose it for this boy.');
    Alert.alert('Select area', '', areas.map((a) => ({ text: a.name, onPress: () => setAreaId(a.id) })));
  };

  const save = async () => {
    if (saving) return;
    if (!areas.length) return Alert.alert('Add an area first', 'Create a delivery area before adding a delivery boy.');
    if (!areaId) return Alert.alert('Area required', 'Choose the area this boy delivers in.');
    setSaving(true);
    try {
      if (editing) await s.updateDeliveryBoy(editing.id, { name, email, password, areaId, active: !inactive(editing) });
      else await s.createDeliveryBoy({ name, email, password, areaId });
      setModal(false);
      await load();
      Alert.alert(editing ? 'Delivery boy updated' : 'Delivery boy added', editing ? 'The boy can sign in with the same email.' : 'The boy can sign in with this email and password.');
    } catch (e) {
      Alert.alert('Could not save', e.message);
    } finally {
      setSaving(false);
    }
  };

  const areaName = (id) => areas.find((a) => String(a.id) === String(id))?.name || 'No area';

  return (
    <ResponsiveContainer>
      <Header title="Delivery Boys" subtitle="Add a boy, then assign customers" />
      <SectionTitle title="Delivery boys" subtitle="A new boy signs in with the email and password you set here. Assign customers from Assignments." />
      <PrimaryButton title="+ Add delivery boy" onPress={() => open()} />
      <View style={styles.grid}>
        {boys.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyTitle}>No delivery boys yet</Text>
            <Text style={styles.meta}>Add a boy with a name, email, password and area.</Text>
          </View>
        ) : boys.map((boy) => {
          const away = !!leaveToday[String(boy.id)] || !!boy.onLeave;
          const off = inactive(boy);
          return (
            <View key={boy.id} style={[styles.card, { width: cols === 1 ? '100%' : cols === 2 ? '48%' : '31%' }]}>
              <View style={styles.icon}><Text>🚴</Text></View>
              <Text style={styles.name}>{boy.name}</Text>
              <Text style={styles.meta}>{boy.email}</Text>
              <Text style={styles.meta}>{areaName(boy.areaId)}</Text>
              <Text style={[styles.status, away ? styles.away : styles.ready]}>{off ? 'Inactive' : away ? 'On leave today' : 'Available'}</Text>
              <Pressable style={styles.edit} onPress={() => open(boy)}><Text style={styles.editText}>Edit</Text></Pressable>
            </View>
          );
        })}
      </View>
      <SheetModal visible={modal} title={editing ? 'Update delivery boy' : 'Add delivery boy'} onClose={() => !saving && setModal(false)}>
        <Field label="Name" value={name} onChangeText={setName} placeholder="Boy's name" autoComplete="off" />
        <Field label="Email" value={email} onChangeText={setEmail} placeholder="boy@dhaara.com" keyboardType="email-address" autoComplete="off" />
        <Field label={editing ? 'New password' : 'Password'} value={password} onChangeText={setPassword} placeholder={editing ? 'Leave blank to keep the current password' : 'At least 8 characters'} secureTextEntry autoComplete="off" />
        <SelectField label="Area" valueLabel={areaName(areaId) === 'No area' ? '' : areaName(areaId)} placeholder="Select area" onPress={chooseArea} />
        <PrimaryButton title={saving ? 'Saving…' : editing ? 'Update boy' : 'Save boy'} onPress={save} disabled={saving} />
        <PrimaryButton title="Cancel" secondary onPress={() => setModal(false)} disabled={saving} />
      </SheetModal>
    </ResponsiveContainer>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 14 },
  card: { backgroundColor: colors.card, borderRadius: 17, padding: 18, borderWidth: 1, borderColor: colors.border },
  icon: { width: 42, height: 42, borderRadius: 12, backgroundColor: colors.infoBg, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  name: { fontSize: 18, fontWeight: '900', color: colors.text },
  meta: { color: colors.muted, marginTop: 6, fontSize: 13 },
  status: { marginTop: 8, fontSize: 12, fontWeight: '800' },
  ready: { color: colors.secondaryDark },
  away: { color: colors.warning },
  edit: { marginTop: 14, padding: 10, borderRadius: 10, backgroundColor: colors.infoBg, alignItems: 'center' },
  editText: { fontWeight: '900', color: colors.primaryDark },
  empty: { width: '100%', backgroundColor: colors.card, borderRadius: 14, padding: 18, borderWidth: 1, borderColor: colors.border },
  emptyTitle: { fontWeight: '900', color: colors.text, marginBottom: 4 },
});
