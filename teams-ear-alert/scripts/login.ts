import { loginWithDeviceCode, authStatus } from "../bot/lib/graph-auth";

const status = authStatus();
if (!status.hasClientId) {
  console.error(
    "Missing AZURE_CLIENT_ID.\n1. Copy .env.example to .env\n2. Paste your Azure app Application (client) ID\n3. Run this again.",
  );
  process.exit(1);
}

console.log("Signing in to Microsoft Graph (device code)…");
await loginWithDeviceCode((info) => {
  console.log("\n" + info.message);
  console.log(`\nOpen: ${info.verificationUri}`);
  console.log(`Code: ${info.userCode}\n`);
});
console.log("Login saved. Next: npm run watch");
