import { billWindow, computeBill, defaultStart, fromKey, normalizePhone, toKey } from './billing';
import * as store from './store';
import { sendBill } from './whatsapp';

let running = null;

async function run() {
  const today = store.dateKey();
  const cursor = fromKey(today);
  const endOfMonth = toKey(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0));
  const dayNum = Number(today.slice(8, 10));
  let created = 0;
  let sent = 0;
  let reminded = 0;

  if (today === endOfMonth) {
    const [customers, bills, deliveries, skips] = await Promise.all([
      store.getCustomers(), store.getBills(), store.getDeliveries(), store.getSkipRequests(),
    ]);
    const drafts = [];
    for (const customer of customers) {
      if (customer.active === false || customer.active === 0 || customer.active === '0') continue;
      if (!Number(customer.ratePerLitre)) continue;
      const start = defaultStart(bills, customer, endOfMonth);
      const window = billWindow(customer, start, endOfMonth);
      if (window.start > window.end) continue;
      const calc = computeBill({ customer, start: window.start, end: window.end, deliveries, skips, mode: 'period' });
      if (!calc.days || !calc.litres) continue;
      drafts.push({
        customerId: customer.id,
        customerName: customer.name,
        phone: normalizePhone(customer.phone),
        milkQuantity: customer.milkQuantity,
        ratePerLitre: Number(customer.ratePerLitre),
        periodStart: window.start,
        periodEnd: window.end,
        days: calc.days,
        skippedDays: calc.skippedDays,
        litres: calc.litres,
        amount: calc.amount,
        basis: 'period',
      });
    }
    if (drafts.length) {
      const result = await store.createBills(drafts, 'monthly');
      created = result.created.length;
      for (const bill of result.created) {
        const updated = await sendBill(bill);
        if (['sent', 'delivered', 'read', 'opened'].includes(updated?.wa?.status)) sent += 1;
      }
    }
  }

  if (dayNum >= 1 && dayNum <= 10) {
    const bills = await store.getBills();
    for (const bill of bills) {
      if (bill.paid || bill.paymentStatus === 'reported') continue;
      if (bill.lastReminderOn === today) continue;
      if (!bill.phone) continue;
      const updated = await sendBill(bill, { reminder: true });
      if (['sent', 'delivered', 'read', 'opened'].includes(updated?.wa?.status)) {
        reminded += 1;
        await store.updateBill(bill.id, { lastReminderOn: today, reminderCount: Number(bill.reminderCount || 0) + 1 });
      }
    }
  }

  return { created, sent, reminded };
}

export function runBillingSchedule() {
  if (!running) running = run().finally(() => { running = null; });
  return running;
}
