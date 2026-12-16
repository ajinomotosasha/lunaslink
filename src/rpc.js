import { NETWORKS } from './config.js';
import { aggregatePayments, associatedTokenAddress } from './core.js';

const TIMEOUT_MS = 8000;

async function call(url, method, params, fetchImpl) {
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
        ? AbortSignal.timeout(TIMEOUT_MS) : undefined,
    });
  } catch (e) {
    throw new Error(e?.name === 'TimeoutError' || e?.name === 'AbortError'
      ? `RPC timed out after ${TIMEOUT_MS / 1000}s` : `RPC unreachable (${e?.message ?? e})`);
  }
  if (!res.ok) throw new Error(`RPC returned ${res.status}${res.status === 429 ? ' (rate limited)' : ''}`);
  const body = await res.json();
  if (body.error) throw new Error(body.error.message);
  return body.result;
}

export const endpointsFor = (invoice) => {
  const net = NETWORKS[invoice.network];
  return [...new Set([net.rpc, ...(net.rpcFallbacks ?? [])])];
};

const hostOf = (url) => { try { return new URL(url).host; } catch { return url; } };

// Try each endpoint in order. The result (or thrown error) always carries
// which endpoint answered and what failed before it, so the UI can show
// "checking via X" / "RPC down, retrying" instead of a silent "waiting"
// that looks identical whether nothing was paid or the node is unreachable.
async function withFallback(invoice, fetchImpl, endpoints, work) {
  const attempts = [];
  for (const rpc of endpoints) {
    try {
      const value = await work(rpc);
      return { ...value, rpc, rpcHost: hostOf(rpc), attempts };
    } catch (e) {
      attempts.push({ rpc, rpcHost: hostOf(rpc), error: e.message });
    }
  }
  const err = new Error(attempts.map((a) => `${a.rpcHost}: ${a.error}`).join('; '));
  err.attempts = attempts;
  throw err;
}

// Aggregate verdict across every finalized transaction carrying the
// reference: installments add up (BigInt base units), underpayment is never
// called paid, and the completing signature is reported for the explorer link.
export async function findPaymentDetail(invoice, fetchImpl = (...args) => fetch(...args), endpoints = endpointsFor(invoice)) {
  return withFallback(invoice, fetchImpl, endpoints, async (rpc) => {
    const found = await call(rpc, 'getSignaturesForAddress',
      [invoice.reference, { limit: 100, commitment: 'finalized' }], fetchImpl);
    const entries = [];
    // Oldest first, so the completing installment is identified correctly.
    for (const { signature, err } of [...found].reverse()) {
      if (err) continue;
      const tx = await call(rpc, 'getTransaction',
        [signature, { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: 0 }], fetchImpl);
      if (tx) entries.push({ signature, tx });
    }
    return aggregatePayments(entries, invoice);
  });
}

// Signature that completed payment (possibly the last installment), or null.
export async function findPayment(invoice, fetchImpl = (...args) => fetch(...args), endpoints = endpointsFor(invoice)) {
  const detail = await findPaymentDetail(invoice, fetchImpl, endpoints);
  return detail.state === 'paid' || detail.state === 'overpaid' ? detail.signature : null;
}

// Does the recipient already have a USDC Associated Token Account? If not,
// some mobile wallets fail scanning the QR instead of creating it, so the
// pay page warns and the freelancer can receive a tiny amount first (or the
// payer's wallet creates it, which costs the payer a small rent deposit).
export async function checkRecipientAta(invoice, fetchImpl = (...args) => fetch(...args), endpoints = endpointsFor(invoice)) {
  const ata = await associatedTokenAddress(invoice.recipient, NETWORKS[invoice.network].usdcMint);
  return withFallback(invoice, fetchImpl, endpoints, async (rpc) => {
    const info = await call(rpc, 'getAccountInfo', [ata, { encoding: 'base64' }], fetchImpl);
    return { ata, exists: Boolean(info?.value) };
  });
}
