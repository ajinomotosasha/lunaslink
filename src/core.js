// Pure invoice logic: no DOM, no network. Covered by test/core.test.js.
import { NETWORKS } from './config.js';
import { verifyEd25519 } from '../vendor/ed25519.js';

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

// Exact bytes a wallet signs. Canonical, line-oriented, domain-separated and
// cluster-bound: a devnet signature can never replay on mainnet, and every
// free-text value is JSON-escaped so field boundaries cannot be shifted
// (amount "10" + memo "5" can never collide with amount "1" + memo "05").
// Amount is bound as integer micro-USDC, mint and reference are explicit.
export function invoiceSigningBytes(invoice) {
  const inv = validateInvoice(invoice);
  const cluster = inv.network === 'mainnet' ? 'mainnet-beta' : 'devnet';
  const lines = [
    'LUNASLINK_INVOICE_V1',
    `cluster: ${cluster}`,
    `reference: ${inv.reference}`,
    `recipient: ${inv.recipient}`,
    `mint: ${NETWORKS[inv.network].usdcMint}`,
    `amount_micro: ${toUnits(inv.amount)}`,
    `expires_at: ${inv.expiresAt ?? 0}`,
    `created_at: ${inv.createdAt ?? 0}`,
    `from: ${JSON.stringify(inv.from)}`,
    `memo: ${JSON.stringify(inv.memo)}`,
  ];
  return new TextEncoder().encode(lines.join('\n'));
}

// True/false when this runtime can check Ed25519, null when it cannot
// (caller must say "not verified here", never claim signed). No private key
// is ever handled: signing happens inside the user's wallet.
export async function verifyInvoiceSignature(invoice) {
  const inv = validateInvoice(invoice);
  if (!inv.sig) return false;
  const sig = base58Decode(inv.sig), pub = base58Decode(inv.signer), msg = invoiceSigningBytes(inv);
  try {
    const key = await crypto.subtle.importKey('raw', pub, { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'Ed25519' }, key, sig, msg);
  } catch {
    // Older Safari / wallet in-app browsers lack WebCrypto Ed25519: fall back
    // to the pure-JS verifier instead of leaving the invoice unverified.
    return verifyEd25519(sig, msg, pub);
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
export function payUrl(invoice, amount = invoice.amount) {
  const params = [
    ['amount', amount],
    ['spl-token', NETWORKS[invoice.network].usdcMint],
    ['reference', invoice.reference],
    ['label', invoice.from],
    ['message', invoice.memo],
  ];
  return `solana:${invoice.recipient}?` + params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
}

// Sum of the recipient's official-USDC balance in one balance list. Both
// mint AND owner are locked, decimals must be 6, and the raw amount string
// must be a plain integer: a fake "USDC" mint, another owner's account, or a
// malformed entry contributes exactly zero, never an exception.
function recipientUsdcUnits(balances, invoice) {
  const mint = NETWORKS[invoice.network].usdcMint;
  let sum = 0n;
  for (const b of balances ?? []) {
    if (b?.mint !== mint || b?.owner !== invoice.recipient) continue;
    const raw = b.uiTokenAmount?.amount;
    if (b.uiTokenAmount?.decimals !== undefined && b.uiTokenAmount.decimals !== USDC_DECIMALS) continue;
    if (typeof raw !== 'string' || !/^\d+$/.test(raw)) continue;
    sum += BigInt(raw);
  }
  return sum;
}

function carriesReference(tx, invoice) {
  const loaded = tx.meta.loadedAddresses;
  const keys = [...(tx.transaction?.message?.accountKeys ?? []),
    ...(loaded?.writable ?? []), ...(loaded?.readonly ?? [])];
  return keys.some((k) => (typeof k === 'string' ? k : k?.pubkey) === invoice.reference);
}

// True only if this transaction succeeded, carries the invoice reference, and
// raised the recipient's official USDC balance by at least the invoiced amount.
export function isPayment(tx, invoice) {
  return paymentDetail(tx, invoice).state === 'paid' || paymentDetail(tx, invoice).state === 'overpaid';
}

export function isExpired(invoice, now = Date.now()) {
  return Boolean(invoice.expiresAt && now > invoice.expiresAt);
}

// Detailed verdict for one transaction. Never calls an underpayment "paid".
// Failed (meta.err) and wrong-reference transactions contribute zero.
export function paymentDetail(tx, invoice) {
  const dueUnits = toUnits(invoice.amount);
  if (!tx?.meta || tx.meta.err !== null) return { state: 'failed', receivedUnits: 0n, dueUnits, shortUnits: dueUnits };
  if (!carriesReference(tx, invoice)) return { state: 'wrong-reference', receivedUnits: 0n, dueUnits, shortUnits: dueUnits };
  const receivedUnits = recipientUsdcUnits(tx.meta.postTokenBalances, invoice)
    - recipientUsdcUnits(tx.meta.preTokenBalances, invoice);
  const state = receivedUnits >= dueUnits ? (receivedUnits > dueUnits ? 'overpaid' : 'paid')
    : receivedUnits > 0n ? 'underpaid' : 'unpaid';
  return { state, receivedUnits, dueUnits, shortUnits: receivedUnits < dueUnits ? dueUnits - receivedUnits : 0n };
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

// Sum every installment that carries this reference. Partial payments add up:
// two transfers of 10 against a 25.5 invoice are "received 20 of 25.5", and a
// third transfer of 5.5 settles it. All arithmetic is BigInt base units.
// entries: [{ signature, tx }] oldest first.
export function aggregatePayments(entries, invoice) {
  const dueUnits = toUnits(invoice.amount);
  let receivedUnits = 0n;
  const signatures = [];
  let completingSignature = null;
  for (const { signature, tx } of entries) {
    const d = paymentDetail(tx, invoice);
    if (d.receivedUnits <= 0n) continue; // failed, wrong reference, fake token, or a debit
    receivedUnits += d.receivedUnits;
    signatures.push(signature);
    if (receivedUnits >= dueUnits && !completingSignature) completingSignature = signature;
  }
  const state = receivedUnits >= dueUnits
    ? (receivedUnits > dueUnits ? 'overpaid' : 'paid')
    : receivedUnits > 0n ? 'underpaid' : 'unpaid';
  return {
    state, receivedUnits, dueUnits,
    shortUnits: receivedUnits < dueUnits ? dueUnits - receivedUnits : 0n,
    signatures, signature: completingSignature ?? signatures.at(-1) ?? null,
  };
}

// Associated Token Account derivation (PDA), so the app can warn before a
// payer scans the QR if the recipient has no USDC account yet. Some mobile
// wallets fail on that instead of creating the account.
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const FIELD_P = 2n ** 255n - 19n;
const FIELD_D = (() => { // d = -121665/121666 mod p
  let [or, r, os, t] = [121666n, FIELD_P, 1n, 0n];
  while (r) { const q = or / r; [or, r] = [r, or - q * r]; [os, t] = [t, os - q * t]; }
  return ((FIELD_P - (121665n * (((os % FIELD_P) + FIELD_P) % FIELD_P)) % FIELD_P) % FIELD_P);
})();
function onCurve(bytes) {
  let y = 0n;
  for (let i = 31; i >= 0; i--) y = y * 256n + BigInt(bytes[i]);
  y &= (1n << 255n) - 1n;
  if (y >= FIELD_P) return false;
  const y2 = (y * y) % FIELD_P;
  // x^2 = (y^2-1)/(d*y^2+1); on-curve iff x^2 is a quadratic residue.
  let [or, r, os, t] = [(FIELD_D * y2 + 1n) % FIELD_P, FIELD_P, 1n, 0n];
  while (r) { const q = or / r; [or, r] = [r, or - q * r]; [os, t] = [t, os - q * t]; }
  const x2 = (((y2 - 1n + FIELD_P) % FIELD_P) * (((os % FIELD_P) + FIELD_P) % FIELD_P)) % FIELD_P;
  if (x2 === 0n) return true;
  let e = (FIELD_P - 1n) / 2n, base = x2, res = 1n;
  while (e) { if (e & 1n) res = res * base % FIELD_P; base = base * base % FIELD_P; e >>= 1n; }
  return res === 1n;
}

export async function associatedTokenAddress(owner, mint) {
  const seeds = [base58Decode(owner), base58Decode(TOKEN_PROGRAM), base58Decode(mint)];
  for (let bump = 255; bump >= 0; bump--) {
    const data = new Uint8Array(32 * 3 + 1 + 32 + 21);
    let off = 0;
    for (const seed of seeds) { data.set(seed, off); off += 32; }
    data[off++] = bump;
    data.set(base58Decode(ATA_PROGRAM), off); off += 32;
    data.set(new TextEncoder().encode('ProgramDerivedAddress'), off);
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
    if (!onCurve(hash)) return base58Encode(hash);
  }
  throw new Error('Could not derive the token account address.');
}
