import { NETWORKS } from './config.js';
import { aggregatePayments, associatedTokenAddress } from './core.js';

// Aggressive per-request timeout: a hung endpoint must not stall polling.
const TIMEOUT_MS = 3500;
const DEGRADED_MS = 60_000; // circuit-breaker cool-down after 429/503/timeout
const PAGE_SIZE = 1000; // Solana's max signatures per page
const MAX_PAGES = 20; // 20k signatures scanned before declaring "unknown"
const TX_CONCURRENCY = 8;

// endpoint -> { degradedUntil, failures }
const circuit = new Map();
export function resetRpcCircuit() { circuit.clear(); }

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
    const err = new Error(e?.name === 'TimeoutError' || e?.name === 'AbortError'
      ? `RPC timed out after ${TIMEOUT_MS / 1000}s` : `RPC unreachable (${e?.message ?? e})`);
    err.retryable = true;
    throw err;
  }
  if (!res.ok) {
    const err = new Error(`RPC returned ${res.status}${res.status === 429 ? ' (rate limited)' : ''}`);
    err.status = res.status;
    err.retryable = res.status === 429 || res.status === 503;
    throw err;
  }
  const body = await res.json();
  if (body.error) throw new Error(body.error.message);
  return body.result;
}

export const endpointsFor = (invoice) => {
  const net = NETWORKS[invoice.network];
  return [...new Set([net.rpc, ...(net.rpcFallbacks ?? [])])];
};

const hostOf = (url) => { try { return new URL(url).host; } catch { return url; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Try healthy endpoints first; a degraded endpoint (429/503/timeout in the
// last minute) is skipped to the back so polling jumps straight to a healthy
// node instead of re-waiting on the same timeout. Between attempts, back off
// exponentially with jitter. If every endpoint is degraded we still try them
// (status unknown beats silently saying "unpaid"). The result or thrown error
// always carries which endpoint answered and what failed before it.
async function withFallback(invoice, fetchImpl, endpoints, work, opts = {}) {
  const now = opts.now ?? Date.now;
  const wait = opts.sleep ?? sleep;
  const random = opts.random ?? Math.random;
  const ordered = [...endpoints].sort((a, b) =>
    ((circuit.get(a)?.degradedUntil ?? 0) > now() ? 1 : 0)
    - ((circuit.get(b)?.degradedUntil ?? 0) > now() ? 1 : 0));
  const attempts = [];
  for (const [i, rpc] of ordered.entries()) {
    if (i > 0) await wait(Math.min(250 * 2 ** (i - 1), 2000) + random() * 250);
    try {
      const value = await work(rpc);
      circuit.delete(rpc);
      return { ...value, rpc, rpcHost: hostOf(rpc), attempts };
    } catch (e) {
      attempts.push({ rpc, rpcHost: hostOf(rpc), error: e.message });
      if (e.retryable) {
        const failures = (circuit.get(rpc)?.failures ?? 0) + 1;
        circuit.set(rpc, { failures, degradedUntil: now() + DEGRADED_MS });
      }
    }
  }
  const err = new Error(attempts.map((a) => `${a.rpcHost}: ${a.error}`).join('; '));
  err.attempts = attempts;
  throw err;
}

// Every finalized signature carrying the reference, newest first, paginated
// with the `before` cursor. Reference-spam (junk transactions reusing the
// reference to bury the real payment) cannot push the payment out of view:
// we scan the whole history, not just signatures[0] or the first page.
async function allSignatures(rpc, reference, fetchImpl) {
  const seen = new Set();
  const out = [];
  let before;
  for (let page = 0; page < MAX_PAGES; page++) {
    const found = await call(rpc, 'getSignaturesForAddress',
      [reference, { limit: PAGE_SIZE, commitment: 'finalized', ...(before ? { before } : {}) }], fetchImpl);
    if (!Array.isArray(found) || found.length === 0) return out;
    for (const item of found) {
      if (!item?.signature || seen.has(item.signature)) continue;
      seen.add(item.signature);
      // Only finalized, successful transactions can settle an invoice.
      if (item.err == null && (item.confirmationStatus === undefined || item.confirmationStatus === 'finalized')) {
        out.push(item.signature);
      }
    }
    if (found.length < PAGE_SIZE) return out;
    before = found.at(-1).signature;
  }
  // History deeper than we scanned and still no verdict: say so, never guess.
  const err = new Error(`more than ${MAX_PAGES * PAGE_SIZE} transactions carry this reference; payment status unknown`);
  err.retryable = false;
  throw err;
}

// Aggregate verdict across every finalized transaction carrying the
// reference: installments add up (BigInt base units), underpayment is never
// called paid, and the completing signature is reported for the explorer link.
export async function findPaymentDetail(invoice, fetchImpl = (...args) => fetch(...args), endpoints = endpointsFor(invoice), opts = {}) {
  return withFallback(invoice, fetchImpl, endpoints, async (rpc) => {
    const signatures = (await allSignatures(rpc, invoice.reference, fetchImpl)).reverse(); // oldest first
    const entries = new Array(signatures.length);
    for (let i = 0; i < signatures.length; i += TX_CONCURRENCY) {
      await Promise.all(signatures.slice(i, i + TX_CONCURRENCY).map(async (signature, j) => {
        const tx = await call(rpc, 'getTransaction',
          [signature, { encoding: 'json', commitment: 'finalized', maxSupportedTransactionVersion: 0 }], fetchImpl);
        if (tx) entries[i + j] = { signature, tx };
      }));
    }
    let slot = null;
    try { slot = await call(rpc, 'getSlot', [{ commitment: 'finalized' }], fetchImpl); } catch { /* telemetry only */ }
    return { ...aggregatePayments(entries.filter(Boolean), invoice), slot, scanned: signatures.length };
  }, opts);
}

// Signature that completed payment (possibly the last installment), or null.
export async function findPayment(invoice, fetchImpl = (...args) => fetch(...args), endpoints = endpointsFor(invoice), opts = {}) {
  const detail = await findPaymentDetail(invoice, fetchImpl, endpoints, opts);
  return detail.state === 'paid' || detail.state === 'overpaid' ? detail.signature : null;
}

// Does the recipient already have a USDC Associated Token Account? If not,
// some mobile wallets fail scanning the QR instead of creating it, so the
// app warns at creation time and on the pay page. The account must be a real
// SPL token account for this mint+owner, not just any account at that address.
export async function checkRecipientAta(invoice, fetchImpl = (...args) => fetch(...args), endpoints = endpointsFor(invoice), opts = {}) {
  const mint = NETWORKS[invoice.network].usdcMint;
  const ata = await associatedTokenAddress(invoice.recipient, mint);
  return withFallback(invoice, fetchImpl, endpoints, async (rpc) => {
    const info = await call(rpc, 'getAccountInfo', [ata, { encoding: 'jsonParsed' }], fetchImpl);
    const value = info?.value;
    const parsed = value?.data?.parsed?.info;
    const exists = Boolean(value) && value.owner === 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
      && parsed?.mint === mint && parsed?.owner === invoice.recipient;
    return { ata, exists, malformed: Boolean(value) && !exists };
  }, opts);
}
