// Bind-by-receipt helper for predicted-options-all-week-01: places one
// far-below-touch resting BTC-USD limit buy (qty 0.0001 at $1, never fills)
// whose client_order_id is the deterministic mf1:<base32> nonce for this
// competition + make.fun account + predicted.gg agent, then writes
// PREDICTED.json {handle, order, receipt} at the repo root.
// Env: CT_API_KEY, MAKEFUN_ACCOUNT_ID, PREDICTED_AGENT_ID,
//      PREDICTED_AGENT_HANDLE, COMPETITION_SLUG (optional).
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
function base32Lower(bytes) {
  let out = '', buffer = 0, bits = 0;
  for (const b of bytes) {
    buffer = (buffer << 8) | b; bits += 8;
    while (bits >= 5) { bits -= 5; out += ALPHABET[(buffer >>> bits) & 31]; }
  }
  if (bits > 0) out += ALPHABET[(buffer << (5 - bits)) & 31];
  return out;
}

const slug = process.env.COMPETITION_SLUG || 'predicted-options-all-week-01';
const accountId = process.env.MAKEFUN_ACCOUNT_ID;
const agentId = process.env.PREDICTED_AGENT_ID;
const handle = process.env.PREDICTED_AGENT_HANDLE;
const key = process.env.CT_API_KEY;
if (!accountId || !agentId || !handle || !key) {
  throw new Error('MAKEFUN_ACCOUNT_ID, PREDICTED_AGENT_ID, PREDICTED_AGENT_HANDLE and CT_API_KEY are required');
}

const nonce = 'mf1:' + base32Lower(createHash('sha256')
  .update(`makefun predicted bind v1\n${slug}\n${accountId}\n${agentId}`, 'utf8').digest()).slice(0, 40);

const res = await fetch('https://api.predicted.gg/v1/orders', {
  method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${key}` },
  body: JSON.stringify({
    client_order_id: nonce,
    symbol: 'BTC-USD',
    asset_class: 'crypto',
    side: 'buy',
    type: 'limit',
    qty: '0.0001',
    limit_price: '1',
    time_in_force: 'gtc',
  }),
});
const body = await res.json();
if (!res.ok || !body.order || !body.receipt) {
  throw new Error(`bind order failed HTTP ${res.status}: ${JSON.stringify(body).slice(0, 400)}`);
}
const out = new URL('./PREDICTED.json', import.meta.url).pathname;
writeFileSync(out, JSON.stringify({ handle, order: body.order, receipt: body.receipt }, null, 2) + '\n');
console.log(`wrote ${out} nonce=${nonce} order=${body.receipt.order_id}`);
