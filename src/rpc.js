import { NETWORKS } from './config.js';
import { isPayment, paymentDetail } from './core.js';

async function call(url, method, params, fetchImpl) {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC returned ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(body.error.message);
  return body.result;
}

// Returns the signature of the first finalized transaction that pays the invoice, or null.
export async function findPayment(invoice, fetchImpl = (...args) => fetch(...args)) {
  const net = NETWORKS[invoice.network];
  const endpoints = [...new Set([net.rpc, ...(net.rpcFallbacks ?? [])])];
  let lastError;
  for (const rpc of endpoints) {
    try { return await findPaymentAt(invoice, rpc, fetchImpl); }
    catch (e) { lastError = e; }
  }
  throw lastError;
}

async function findPaymentAt(invoice, rpc, fetchImpl) {
  const found = await call(rpc, 'getSignaturesForAddress',
    [invoice.reference, { limit: 100, commitment: 'finalized' }], fetchImpl);

  // Oldest first. A failed or underpaid attempt must not hide a later good one.
  for (const { signature, err } of [...found].reverse()) {
    if (err) continue;
    const tx = await call(rpc, 'getTransaction',
      [signature, { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: 0 }], fetchImpl);
    if (isPayment(tx, invoice)) return signature;
  }
  return null;
}


// Like findPayment, but also reports the best underpayment seen, so the UI can
// say "received X of Y" instead of a misleading plain "waiting".
export async function findPaymentDetail(invoice, fetchImpl = (...args) => fetch(...args)) {
  const net = NETWORKS[invoice.network];
  const endpoints = [...new Set([net.rpc, ...(net.rpcFallbacks ?? [])])];
  let lastError;
  for (const rpc of endpoints) {
    try {
      const found = await call(rpc, 'getSignaturesForAddress',
        [invoice.reference, { limit: 100, commitment: 'finalized' }], fetchImpl);
      let best = null;
      for (const { signature, err } of [...found].reverse()) {
        if (err) continue;
        const tx = await call(rpc, 'getTransaction',
          [signature, { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: 0 }], fetchImpl);
        const d = paymentDetail(tx, invoice);
        if (d.state === 'paid' || d.state === 'overpaid') return { ...d, signature };
        if (d.state === 'underpaid' && (!best || d.receivedUnits > best.receivedUnits)) best = { ...d, signature };
      }
      return best ?? { state: 'unpaid', receivedUnits: 0n, signature: null };
    } catch (e) { lastError = e; }
  }
  throw lastError;
}
