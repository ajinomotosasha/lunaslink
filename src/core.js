// Pure invoice logic: no DOM, no network. Covered by test/core.test.js.
import { NETWORKS } from './config.js';

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export const USDC_DECIMALS = 6;
const MAX_UNITS = 1_000_000_000n * 1_000_000n; // 1 billion USDC

export function base58Encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = '';
  while (n > 0n) { out = ALPHABET[Number(n % 58n)] + out; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; out = '1' + out; }
  return out;
}

export function base58Decode(text) {
  let n = 0n;
  for (const c of text) {
    const i = ALPHABET.indexOf(c);
    if (i < 0) throw new Error('not base58');
    n = n * 58n + BigInt(i);
  }
  const bytes = [];
  while (n > 0n) { bytes.unshift(Number(n % 256n)); n /= 256n; }
  for (const c of text) { if (c !== '1') break; bytes.unshift(0); }
  return Uint8Array.from(bytes);
}

export function isAddress(text) {
  if (typeof text !== 'string' || text.length < 32 || text.length > 44) return false;
  try { return base58Decode(text).length === 32; } catch { return false; }
}

// Money is handled as integer base units (BigInt), never as floating point.
export function toUnits(amount) {
  const m = /^(\d{1,10})(?:\.(\d{1,6}))?$/.exec(String(amount).trim());
  if (!m) throw new Error('Enter an amount like 25 or 25.50 (up to 6 decimals).');
  const units = BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? '').padEnd(USDC_DECIMALS, '0'));
  if (units <= 0n) throw new Error('Amount must be more than zero.');
  if (units > MAX_UNITS) throw new Error('Amount is too large.');
  return units;
}

export function fromUnits(units) {
  const whole = units / 1_000_000n;
  const frac = (units % 1_000_000n).toString().padStart(USDC_DECIMALS, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

export function newReference() {
  return base58Encode(crypto.getRandomValues(new Uint8Array(32)));
}

export function validateInvoice(raw) {
  if (!raw || raw.v !== 1) throw new Error('This link is not a LunasLink invoice.');
  if (!Object.hasOwn(NETWORKS, raw.network)) throw new Error('Unknown network.');
  if (!isAddress(raw.recipient)) throw new Error('Enter a valid Solana wallet address.');
  if (!isAddress(raw.reference)) throw new Error('The invoice reference is damaged.');
  const from = String(raw.from ?? '').trim();
  const memo = String(raw.memo ?? '').trim();
  if (!from || from.length > 60) throw new Error('Add your name (up to 60 characters).');
  if (!memo || memo.length > 140) throw new Error('Describe the work (up to 140 characters).');
  const out = {
    v: 1,
    network: raw.network,
    recipient: raw.recipient,
    reference: raw.reference,
    amount: fromUnits(toUnits(raw.amount)),
    from,
    memo,
  };
  for (const k of ['createdAt','expiresAt']) {
    if (raw[k] !== undefined) {
      if (!Number.isSafeInteger(raw[k]) || raw[k] < 0) throw new Error('Invoice date is damaged.');
      out[k] = raw[k];
    }
  }
  if (out.createdAt && out.expiresAt && out.expiresAt <= out.createdAt) throw new Error('Invoice expiry is damaged.');
  // Optional wallet signature: signer must be the recipient, signature is
  // 64-byte Ed25519 (base58). Presence alone proves nothing; see
  // verifyInvoiceSignature. Unsigned invoices stay valid for compatibility.
  if (raw.sig !== undefined || raw.signer !== undefined) {
    if (raw.signer !== out.recipient) throw new Error('Invoice signer is not the recipient.');
    let sig;
    try { sig = base58Decode(String(raw.sig ?? '')); } catch { throw new Error('Invoice signature is damaged.'); }
    if (sig.length !== 64) throw new Error('Invoice signature is damaged.');
    out.signer = raw.signer;
    out.sig = raw.sig;
  }
  return out;
}

// Exact bytes a wallet signs. Domain-prefixed so this signature can never be
// replayed as a Solana transaction or another app's message. Built only from
// the validated, unsigned fields in a fixed order.
export function invoiceSigningBytes(invoice) {
  const { v, network, recipient, reference, amount, from, memo, createdAt, expiresAt } = validateInvoice(invoice);
  const body = { v, network, recipient, reference, amount, from, memo };
  if (createdAt !== undefined) body.createdAt = createdAt;
  if (expiresAt !== undefined) body.expiresAt = expiresAt;
  return new TextEncoder().encode(`LunasLink invoice v1\n${JSON.stringify(body)}`);
}

// True/false when this runtime can check Ed25519, null when it cannot
// (caller must say "not verified here", never claim signed). No private key
// is ever handled: signing happens inside the user's wallet.
export async function verifyInvoiceSignature(invoice) {
  const inv = validateInvoice(invoice);
  if (!inv.sig) return false;
  try {
    const key = await crypto.subtle.importKey('raw', base58Decode(inv.signer), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'Ed25519' }, key, base58Decode(inv.sig), invoiceSigningBytes(inv));
  } catch {
    return null;
  }
}

export function encodeInvoice(invoice) {
  const bytes = new TextEncoder().encode(JSON.stringify(invoice));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeInvoice(data) {
  let raw;
  try {
    const bin = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
    raw = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
  } catch {
    throw new Error('This invoice link is incomplete. Ask for the link again.');
  }
  return validateInvoice(raw);
}

// Solana Pay transfer request URL.
export function payUrl(invoice) {
  const params = [
    ['amount', invoice.amount],
    ['spl-token', NETWORKS[invoice.network].usdcMint],
    ['reference', invoice.reference],
    ['label', invoice.from],
    ['message', invoice.memo],
  ];
  return `solana:${invoice.recipient}?` + params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
}

// True only if this transaction succeeded, carries the invoice reference, and
// raised the recipient's USDC balance by at least the invoiced amount.
export function isPayment(tx, invoice) {
  if (!tx?.meta || tx.meta.err !== null) return false;
  const loaded = tx.meta.loadedAddresses;
  const keys = [
    ...tx.transaction.message.accountKeys,
    ...(loaded?.writable ?? []),
    ...(loaded?.readonly ?? []),
  ];
  if (!keys.includes(invoice.reference)) return false;

  const mint = NETWORKS[invoice.network].usdcMint;
  const total = (balances = []) => balances
    .filter((b) => b.mint === mint && b.owner === invoice.recipient)
    .reduce((sum, b) => sum + BigInt(b.uiTokenAmount.amount), 0n);

  return total(tx.meta.postTokenBalances) - total(tx.meta.preTokenBalances) >= toUnits(invoice.amount);
}


export function isExpired(invoice, now = Date.now()) {
  return Boolean(invoice.expiresAt && now > invoice.expiresAt);
}

// Detailed verdict for one transaction. Never calls an underpayment "paid".
export function paymentDetail(tx, invoice) {
  if (!tx?.meta || tx.meta.err !== null) return { state: 'failed', receivedUnits: 0n };
  const loaded = tx.meta.loadedAddresses;
  const keys = [...tx.transaction.message.accountKeys, ...(loaded?.writable ?? []), ...(loaded?.readonly ?? [])];
  if (!keys.includes(invoice.reference)) return { state: 'wrong-reference', receivedUnits: 0n };
  const mint = NETWORKS[invoice.network].usdcMint;
  const total = (balances = []) => balances.filter((b) => b.mint === mint && b.owner === invoice.recipient)
    .reduce((s, b) => s + BigInt(b.uiTokenAmount.amount), 0n);
  const receivedUnits = total(tx.meta.postTokenBalances) - total(tx.meta.preTokenBalances);
  const due = toUnits(invoice.amount);
  const state = receivedUnits >= due ? (receivedUnits > due ? 'overpaid' : 'paid')
    : receivedUnits > 0n ? 'underpaid' : 'unpaid';
  return { state, receivedUnits, dueUnits: due, shortUnits: receivedUnits < due ? due - receivedUnits : 0n };
}

const csvCell = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
export function invoicesCsv(items) {
  const rows = [['created_at','expires_at','network','from','memo','amount_usdc','recipient','reference','status','signature']];
  for (const { invoice, signature } of items) rows.push([
    invoice.createdAt ? new Date(invoice.createdAt).toISOString() : '',
    invoice.expiresAt ? new Date(invoice.expiresAt).toISOString() : '',
    invoice.network, invoice.from, invoice.memo, invoice.amount, invoice.recipient, invoice.reference,
    signature ? 'paid' : 'open', signature ?? '',
  ]);
  return rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
}
