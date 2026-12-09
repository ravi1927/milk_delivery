// ─────────────────────────────────────────────────────────────
// Business settings – edit these values for your dairy.
// ─────────────────────────────────────────────────────────────
export const BUSINESS = {
  name: 'Dhaara A2 Milk',
  tagline: 'We Make You Smile',
  // Country code added to 10-digit customer mobile numbers (India = 91).
  countryCode: '91',
  // Dairy WhatsApp. Link mode sends from whichever account is logged in on the admin phone,
  // so that phone must be signed in to WhatsApp with this number.
  whatsappNumber: '9848281866',
  // Last line of the WhatsApp bill.
  paymentNote: 'GPay to 9848281866',
  // Monthly billing day. If a month is shorter (February) the last day of that month is used.
  billingDay: 31,
};

// PHP REST API already used by this project. Paths are appended to index.php
// (for example /auth/login and /bootstrap). Health check: /ping and /health.
export const API_BASE_URL = 'http://168.144.223.138/api/index.php';

// ─────────────────────────────────────────────────────────────
// WhatsApp sending mode
//  • Leave BILLING_API_URL empty  → "WhatsApp link" mode. The app opens WhatsApp with the
//    bill message already typed; the admin presses Send. Works today, no server needed.
//  • Set BILLING_API_URL (see backend/README.md) → "Automatic" mode. The server sends the
//    message through the WhatsApp Business Cloud API and reports sent / delivered / failed.
// ─────────────────────────────────────────────────────────────
export const BILLING_API_URL = 'http://168.144.223.138/api/index.php';
export const BILLING_API_KEY = '';
