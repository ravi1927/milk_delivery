import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import Header from '../components/Header';
import { Field, PrimaryButton, SectionTitle } from '../components/Field';
import { ResponsiveContainer } from '../components/ResponsiveScreen';
import { useAuth } from '../context/AuthContext';
import * as s from '../services/store';
import { exportPdf } from '../services/pdf';
import { invoiceHtml } from '../services/pdfHtml';
import { billWindow, computeBill, daysInMonth, fmtAmount, fmtLitres, niceDate, normalizePhone, skippedDatesInPeriod } from '../services/billing';
import { colors } from '../constants/theme';
import { BUSINESS } from '../constants/business';
import { businessPhoneLabel, businessWaUrl } from '../services/whatsapp';
import ProofImage from '../components/ProofImage';
import LiveTripMap from '../components/LiveTripMap';
import { liveTrip } from '../services/trips';

const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function monthLabel(year, month) {
  return new Date(year, month, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
}

function cellsFor(year, month) {
  const first = new Date(year, month, 1).getDay();
  const count = new Date(year, month + 1, 0).getDate();
  const cells = Array(first).fill(null);
  for (let day = 1; day <= count; day += 1) cells.push(day);
  while (cells.length % 7) cells.push(null);
  return cells;
}

function dateFor(year, month, day) {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export default function CustomerProfile() {
  const { user } = useAuth();
  const now = new Date();
  const [cursor, setCursor] = useState({ year: now.getFullYear(), month: now.getMonth() });
  const [customer, setCustomer] = useState(null);
  const [skips, setSkips] = useState([]);
  const [bills, setBills] = useState([]);
  const [selected, setSelected] = useState('');
  const [showSkip, setShowSkip] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [nextPassword, setNextPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [litres, setLitres] = useState('');
  const [milkBusy, setMilkBusy] = useState(false);
  const [deliveries, setDeliveries] = useState([]);
  const [payRef, setPayRef] = useState({});
  const [payBusy, setPayBusy] = useState('');
  const [trip, setTrip] = useState(null);

  const load = async () => {
    try {
      const [customers, skipRows, billRows, deliveryRows] = await Promise.all([s.getCustomers(), s.getSkipRequests(), s.getBills(), s.getDeliveries()]);
      const linked = customers.find((c) => String(c.id) === String(user?.customerRecordId));
      const mine = linked || (customers.length === 1 ? customers[0] : null);
      setCustomer(mine);
      setSkips(skipRows);
      setBills(billRows);
      setDeliveries(deliveryRows);
    } catch (e) { Alert.alert('Could not load profile', e.message); }
  };
  useFocusEffect(useCallback(() => {
    load();
    let timer;
    const refreshTrip = async () => {
      try { setTrip(await liveTrip()); } catch { setTrip(null); }
    };
    refreshTrip();
    timer = setInterval(refreshTrip, 8000);
    return () => clearInterval(timer);
  }, [user?.customerRecordId]));

  useEffect(() => {
    const match = String(customer?.milkQuantity || '').match(/[\d.]+/);
    setLitres(match ? match[0] : '');
  }, [customer?.id, customer?.milkQuantity]);

  const mySkips = useMemo(() => {
    const mine = String(user?.customerRecordId || customer?.id || '');
    const rows = mine ? skips.filter((row) => String(row.customerRecordId || '') === mine) : skips;
    return [...rows].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  }, [skips, user?.customerRecordId, customer?.id]);
  const skipByDate = useMemo(() => {
    const map = new Map();
    mySkips.forEach((row) => map.set(String(row.date || '').slice(0, 10), row));
    return map;
  }, [mySkips]);

  const shiftMonth = (amount) => {
    const next = new Date(cursor.year, cursor.month + amount, 1);
    setCursor({ year: next.getFullYear(), month: next.getMonth() });
  };

  const submit = async () => {
    if (busy) return;
    if (!selected || !s.canSkipDate(selected)) {
      Alert.alert('Skip closed', s.SKIP_DATE_MESSAGE);
      return;
    }
    setBusy(true);
    try {
      await s.requestSkip({ date: selected, reason });
      setReason('');
      await load();
      Alert.alert('Skip sent', `${selected} is no longer a delivery day. The dairy has been alerted, and you will not be on the delivery route that morning.`);
    } catch (e) { Alert.alert('Could not skip', e.message); }
    finally { setBusy(false); }
  };

  const runUndo = async (row) => {
    setBusy(true);
    try {
      await s.undoSkip(row.id);
      await load();
      Alert.alert('Skip removed', `${String(row.date || '').slice(0, 10)} is a delivery day again.`);
    } catch (e) { Alert.alert('Could not undo', e.message); }
    finally { setBusy(false); }
  };

  const undo = (row) => {
    if (busy || !row) return;
    const day = String(row.date || '').slice(0, 10);
    if (!day || !s.canSkipDate(day)) {
      Alert.alert('Cannot undo', s.UNDO_SKIP_MESSAGE);
      return;
    }
    Alert.alert('Undo this skip?', `${day} goes back on the delivery route. The dairy will no longer see this skip.`, [
      { text: 'Keep skip', style: 'cancel' },
      { text: 'Undo', onPress: () => runUndo(row) },
    ]);
  };

  const monthBill = useMemo(() => {
    if (!customer) return null;
    const start = dateFor(cursor.year, cursor.month, 1);
    const end = dateFor(cursor.year, cursor.month, daysInMonth(cursor.year, cursor.month));
    const window = billWindow(customer, start, end);
    const calc = computeBill({ customer, start: window.start, end: window.end, skips, mode: 'period' });
    return {
      periodStart: window.start,
      periodEnd: window.end > window.start ? window.end : window.start,
      empty: window.start > window.end,
      calc,
      pdf: {
        customerName: customer.name || user?.name || 'Customer',
        phone: normalizePhone(customer.phone),
        periodStart: window.start,
        periodEnd: window.end > window.start ? window.end : window.start,
        milkQuantity: customer.milkQuantity || '',
        days: calc.days,
        skippedDays: calc.skippedDays,
        litres: calc.litres,
        ratePerLitre: calc.rate,
        amount: calc.amount,
        basis: 'period',
      },
    };
  }, [customer, cursor, skips, user?.name]);
  const myBills = useMemo(() => {
    const id = String(customer?.id || user?.customerRecordId || '');
    return bills.filter((b) => String(b.customerId) === id).sort((a, b) => String(b.periodEnd || '').localeCompare(String(a.periodEnd || '')));
  }, [bills, customer?.id, user?.customerRecordId]);

  const skipCount = (bill) => (
    bill.skippedDays != null && bill.skippedDays !== ''
      ? Number(bill.skippedDays)
      : skippedDatesInPeriod(skips, bill.customerId || customer?.id, bill.periodStart, bill.periodEnd).length
  );

  const reportPay = async (bill) => {
    if (payBusy) return;
    setPayBusy(bill.id);
    try {
      await s.reportPayment(bill.id, payRef[bill.id] || '');
      await load();
      Alert.alert('Payment sent to the dairy', 'The admin will confirm it after the GPay payment is received.');
    } catch (e) { Alert.alert('Could not report payment', e.message); }
    finally { setPayBusy(''); }
  };

  const savePdf = async (bill, title) => {
    try { await exportPdf(invoiceHtml(bill), title); }
    catch (e) { Alert.alert('PDF failed', e.message); }
  };

  const changePassword = async () => {
    if (pwBusy) return;
    if (!currentPassword || !nextPassword) {
      Alert.alert('Password', 'Enter your current password and a new password.');
      return;
    }
    if (nextPassword.length < 8) {
      Alert.alert('Password', 'The new password must be at least 8 characters.');
      return;
    }
    if (nextPassword !== confirmPassword) {
      Alert.alert('Password', 'The new password and confirmation do not match.');
      return;
    }
    setPwBusy(true);
    try {
      await s.changeOwnPassword(currentPassword, nextPassword);
      setCurrentPassword('');
      setNextPassword('');
      setConfirmPassword('');
      Alert.alert('Password updated', 'Use the new password the next time you sign in.');
    } catch (e) {
      Alert.alert('Could not change password', e?.message || 'Try again.');
    } finally { setPwBusy(false); }
  };

  const saveLitres = async () => {
    if (milkBusy) return;
    const amount = String(litres || '').trim();
    if (!amount || Number(amount) <= 0) {
      Alert.alert('Litres', 'Enter how many litres you want each day.');
      return;
    }
    setMilkBusy(true);
    try {
      await s.updateMyLitres(`${amount} L`);
      await load();
      Alert.alert('Litres updated', `Daily milk is now ${amount} L. The rate is unchanged.`);
    } catch (e) { Alert.alert('Could not update litres', e.message); }
    finally { setMilkBusy(false); }
  };

  const chatDairy = async () => {
    const url = businessWaUrl(`Hello ${BUSINESS.name},`);
    if (!url) return;
    try { await Linking.openURL(url); }
    catch { Alert.alert('WhatsApp', 'Could not open WhatsApp. Is it installed on this phone?'); }
  };

  const selectedSkip = skipByDate.get(selected);
  const cells = cellsFor(cursor.year, cursor.month);

  const closeSkip = () => {
    if (busy) return;
    setShowSkip(false);
    setReason('');
  };

  const skipForm = (
    <View style={styles.card}>
      <View style={styles.skipHead}>
        <Text style={styles.selectedLabel}>{selected}</Text>
        <Pressable onPress={closeSkip} disabled={busy} accessibilityRole="button" accessibilityLabel="Close skip" hitSlop={8} style={styles.closeBtn}>
          <Text style={styles.closeText}>Close</Text>
        </Pressable>
      </View>
      <Text style={styles.hint}>{selected > s.dateKey(s.addDays(s.dateKey(), 1)) ? s.LATER_SKIP_MESSAGE : s.SKIP_DATE_MESSAGE}</Text>
      {selectedSkip ? (
        <>
          <Text style={styles.line}>Already skipped. Reason: {selectedSkip.reason}</Text>
          {s.canSkipDate(selected) ? (
            <PrimaryButton title={busy ? 'Undoing...' : 'Undo skip'} secondary onPress={() => undo(selectedSkip)} disabled={busy} />
          ) : (
            <Text style={styles.locked}>{s.UNDO_SKIP_MESSAGE}</Text>
          )}
        </>
      ) : !s.canSkipDate(selected) ? (
        <Text style={styles.locked}>{s.SKIP_DATE_MESSAGE}</Text>
      ) : (
        <>
          <Field label="Reason for skipping this date" value={reason} onChangeText={setReason} placeholder="Example: Out of town" multiline inputStyle={styles.reasonInput} />
          <PrimaryButton title={busy ? 'Sending...' : 'Submit skip'} onPress={submit} disabled={busy || !reason.trim()} />
        </>
      )}
    </View>
  );

  return (
    <ResponsiveContainer avoidKeyboard footer={showSkip && selected ? skipForm : null}>
      <Header title="My profile" subtitle="Your account" />
      <LiveTripMap
        trip={trip}
        home={customer}
        title="Track your delivery"
        subtitle={trip?.status === 'active' ? `${trip.boyName || 'Your delivery boy'} is on the way.` : 'When the delivery boy taps Start, you will see him on this map, like Rapido.'}
      />
      <View style={styles.card}>
        <Text style={styles.name}>{customer?.name || user?.name || 'Customer'}</Text>
        <Text style={styles.line}>Phone: {customer?.phone || 'Not set'}</Text>
        <Text style={styles.line}>Address: {customer?.address || 'Not set'}</Text>
        <Text style={styles.line}>Milk: {customer?.milkQuantity || 'Not set'}</Text>
        <Text style={styles.line}>Rate: {customer ? `${s.money(customer.ratePerLitre)} per litre` : 'Not set'}</Text>
        <Field label="Litres per day" value={litres} onChangeText={(value) => setLitres(value.replace(/[^0-9.]/g, ''))} keyboardType="decimal-pad" placeholder="1" />
        <Text style={styles.note}>You can change the litres only. The rate stays the same.</Text>
        <PrimaryButton title={milkBusy ? 'Saving...' : 'Save litres'} onPress={saveLitres} disabled={milkBusy} />
        {!!businessPhoneLabel() && <PrimaryButton title={`WhatsApp ${businessPhoneLabel()}`} secondary onPress={chatDairy} />}
      </View>

      <SectionTitle title="Change password" subtitle={user?.email ? `Signed in as ${user.email}` : 'Update the password for this login.'} />
      <View style={styles.card}>
        <Field label="Current password" value={currentPassword} onChangeText={setCurrentPassword} secureTextEntry autoComplete="password" textContentType="password" placeholder="Current password" />
        <Field label="New password" value={nextPassword} onChangeText={setNextPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" placeholder="At least 8 characters" />
        <Field label="Confirm new password" value={confirmPassword} onChangeText={setConfirmPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" placeholder="Repeat the new password" />
        <PrimaryButton title={pwBusy ? 'Updating...' : 'Update password'} onPress={changePassword} disabled={pwBusy} />
      </View>

      <SectionTitle title={`Bill for ${monthLabel(cursor.year, cursor.month)}`} subtitle="Amount = billed days × daily litres × rate. A date you skip is not charged." />
      {monthBill && (
        <View style={styles.card}>
          <Text style={styles.line}>{monthBill.empty ? 'No delivery days in this month.' : `${niceDate(monthBill.periodStart)} to ${niceDate(monthBill.periodEnd)}`}</Text>
          <Text style={styles.line}>Billed days: {monthBill.calc.days}</Text>
          <Text style={styles.line}>Skipped days: {monthBill.calc.skippedDays}</Text>
          <Text style={styles.line}>Litres consumed: {fmtLitres(monthBill.calc.litres)}</Text>
          <Text style={styles.line}>Rate: {fmtAmount(monthBill.calc.rate)} per litre</Text>
          <Text style={styles.amount}>Amount: {fmtAmount(monthBill.calc.amount)}</Text>
          {!monthBill.empty && <PrimaryButton title="Download PDF" secondary onPress={() => savePdf(monthBill.pdf, `Bill ${monthBill.periodStart}`)} />}
        </View>
      )}

      <SectionTitle title="Saved bills" subtitle={`Pay by GPay to ${BUSINESS.whatsappNumber}. After you pay, tap I have paid so the dairy can confirm it.`} />
      {!myBills.length && <Text style={styles.empty}>No saved bill yet. The month above is what this period comes to.</Text>}
      {myBills.map((bill) => (
        <View key={bill.id} style={styles.card}>
          <Text style={styles.skipDate}>{niceDate(bill.periodStart)} to {niceDate(bill.periodEnd)}</Text>
          <Text style={styles.line}>Billed days: {bill.days}</Text>
          <Text style={styles.line}>Skipped days: {skipCount(bill)}</Text>
          <Text style={styles.line}>Litres consumed: {fmtLitres(bill.litres)}</Text>
          <Text style={styles.line}>Rate: {fmtAmount(bill.ratePerLitre)} per litre</Text>
          <Text style={styles.amount}>Amount: {fmtAmount(bill.amount)}</Text>
          <Text style={styles.line}>GPay to {BUSINESS.whatsappNumber}</Text>
          {bill.skippedDays == null && skipCount(bill) > 0 && (
            <Text style={styles.locked}>These skipped days come from your skip requests. This saved amount was worked out before skipped days were taken off.</Text>
          )}
          {bill.paid ? (
            <Text style={styles.note}>Paid{bill.paidAt ? ` on ${new Date(bill.paidAt).toLocaleDateString('en-IN')}` : ''}. The dairy has confirmed this bill.</Text>
          ) : bill.paymentStatus === 'reported' ? (
            <Text style={styles.note}>You told the dairy this is paid{bill.paymentReference ? ` (reference ${bill.paymentReference})` : ''}. Waiting for confirmation.</Text>
          ) : (
            <>
              <Field label="GPay reference (optional)" value={payRef[bill.id] || ''} onChangeText={(value) => setPayRef((cur) => ({ ...cur, [bill.id]: value.slice(0, 40) }))} placeholder="UPI reference number" />
              <PrimaryButton title={payBusy === bill.id ? 'Sending...' : 'I have paid'} onPress={() => reportPay(bill)} disabled={!!payBusy} />
            </>
          )}
          <PrimaryButton title="Download PDF" secondary onPress={() => savePdf({ ...bill, skippedDays: skipCount(bill) }, `Bill ${bill.periodStart}`)} />
        </View>
      ))}

      <SectionTitle title="Delivery photos" subtitle="Each photo shows the litres and the date and time of delivery." />
      {!deliveries.some((row) => String(row.customerId) === String(customer?.id || user?.customerRecordId) && row.proofUri) && <Text style={styles.empty}>No delivery photo yet.</Text>}
      {deliveries.filter((row) => String(row.customerId) === String(customer?.id || user?.customerRecordId) && row.proofUri).slice(-12).reverse().map((row) => (
        <View key={row.id} style={styles.card}>
          <Text style={styles.skipDate}>{row.date}{row.deliveredAt ? ` • ${new Date(row.deliveredAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}</Text>
          <ProofImage uri={row.proofUri} style={styles.proof} />
        </View>
      ))}

      <SectionTitle title="Delivery calendar" subtitle="Tap a date to skip. Tomorrow must be skipped by 8:00 PM today. Later dates can be skipped anytime." />
      <View style={styles.monthRow}>
        <Pressable style={styles.monthBtn} onPress={() => shiftMonth(-1)}><Text style={styles.monthBtnText}>‹</Text></Pressable>
        <Text style={styles.month}>{monthLabel(cursor.year, cursor.month)}</Text>
        <Pressable style={styles.monthBtn} onPress={() => shiftMonth(1)}><Text style={styles.monthBtnText}>›</Text></Pressable>
      </View>
      <View style={styles.week}>{WEEK.map((label) => <Text key={label} style={styles.weekDay}>{label}</Text>)}</View>
      <View style={styles.grid}>
        {cells.map((day, index) => {
          if (!day) return <View key={`empty-${index}`} style={styles.cell} />;
          const date = dateFor(cursor.year, cursor.month, day);
          const skipped = skipByDate.has(date);
          const isSelected = date === selected;
          return (
            <Pressable key={date} style={[styles.cell, styles.day, skipped ? styles.skipped : styles.delivery, isSelected && styles.selected]} onPress={() => { setSelected(date); setShowSkip(true); }}>
              <Text style={styles.dayNum}>{day}</Text>
              <Text style={styles.dayTag}>{skipped ? 'Skip' : 'Milk'}</Text>
            </Pressable>
          );
        })}
      </View>

      <SectionTitle title="Your skips" subtitle="Undo a future skip to put that morning back on the delivery route." />
      {!mySkips.length && <Text style={styles.empty}>You have not skipped any dates.</Text>}
      {mySkips.map((row) => {
        const day = String(row.date || '').slice(0, 10);
        const future = s.canSkipDate(day);
        return (
          <View key={row.id || day} style={styles.skipRow}>
            <View style={styles.skipCopy}>
              <Text style={styles.skipDate}>{/^\d{4}-\d{2}-\d{2}$/.test(day) ? niceDate(day) : day}</Text>
              <Text style={styles.line}>{row.reason || 'No reason given'}</Text>
              {!future && <Text style={styles.locked}>{s.UNDO_SKIP_MESSAGE}</Text>}
            </View>
            {future && (
              <Pressable style={styles.undo} onPress={() => undo(row)} disabled={busy} accessibilityRole="button" accessibilityLabel={`Undo skip for ${day}`}>
                <Text style={styles.undoText}>{busy ? '...' : 'Undo'}</Text>
              </Pressable>
            )}
          </View>
        );
      })}

    </ResponsiveContainer>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: 17, padding: 16, borderWidth: 1, borderColor: colors.border, marginBottom: 8 },
  name: { fontSize: 22, fontWeight: '900', color: colors.text },
  line: { color: colors.muted, marginTop: 8, lineHeight: 20 },
  note: { color: colors.primaryDark, marginTop: 12, fontSize: 12, fontWeight: '700' },
  monthRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  month: { fontWeight: '900', color: colors.text, fontSize: 16 },
  monthBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.infoBg, alignItems: 'center', justifyContent: 'center' },
  monthBtnText: { fontSize: 22, color: colors.primaryDark, fontWeight: '900' },
  week: { flexDirection: 'row' },
  weekDay: { flex: 1, textAlign: 'center', color: colors.muted, fontSize: 11, fontWeight: '800', marginBottom: 6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: '14.28%', minHeight: 52, padding: 2 },
  day: { borderRadius: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'transparent' },
  delivery: { backgroundColor: colors.successBg },
  skipped: { backgroundColor: colors.warningBg },
  dayNum: { fontWeight: '900', color: colors.text },
  dayTag: { fontSize: 9, fontWeight: '800', color: colors.muted, marginTop: 2 },
  selected: { borderColor: colors.primary, borderWidth: 2 },
  selectedLabel: { fontWeight: '900', color: colors.text, fontSize: 16, flex: 1 },
  skipHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  closeBtn: { backgroundColor: colors.infoBg, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  closeText: { color: colors.primaryDark, fontWeight: '900', fontSize: 13 },
  hint: { color: colors.primaryDark, marginTop: 6, marginBottom: 8, fontSize: 12, fontWeight: '700', lineHeight: 18 },
  reasonInput: { maxHeight: 120 },
  empty: { color: colors.muted, marginBottom: 8 },
  skipRow: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.card, borderRadius: 14, padding: 12, borderWidth: 1, borderColor: colors.border, marginBottom: 8 },
  skipCopy: { flex: 1 },
  amount: { color: colors.secondaryDark, fontWeight: '900', fontSize: 18, marginTop: 10, marginBottom: 8 },
  skipDate: { fontWeight: '900', color: colors.text, fontSize: 15 },
  locked: { color: colors.warning, marginTop: 6, fontSize: 12, fontWeight: '700', lineHeight: 18 },
  undo: { backgroundColor: colors.infoBg, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  undoText: { color: colors.primaryDark, fontWeight: '900', fontSize: 13 },
  proof: { width: 120, height: 90, borderRadius: 12, marginTop: 10, backgroundColor: '#E7F1F8' },
});
