import test from 'node:test';
import assert from 'node:assert/strict';
import { NETWORKS } from '../src/config.js';
import { base58Encode, base58Decode, isAddress, toUnits, fromUnits, newReference,
  validateInvoice, encodeInvoice, decodeInvoice, payUrl, isPayment, paymentDetail, isExpired, invoicesCsv,
  invoiceSigningBytes, verifyInvoiceSignature } from '../src/core.js';
import { findPayment } from '../src/rpc.js';
import { generateKeyPairSync, sign as edSign } from 'node:crypto';

const wallet = newReference();
const invoice = validateInvoice({ v: 1, network: 'devnet', recipient: wallet,
  reference: newReference(), amount: '25.5', from: 'Sari Studio', memo: 'Logo & “brand” kit 🎨' });
const mint = NETWORKS.devnet.usdcMint;
const bal = (amount, over = {}) => ({ owner: wallet, mint, uiTokenAmount: { amount }, ...over });
const tx = ({ pre = [], post = [bal('25500000')], err = null, keys = [invoice.reference] } = {}) => ({
  meta: { err, preTokenBalances: pre, postTokenBalances: post },
  transaction: { message: { accountKeys: keys } },
});

test('base58 keeps leading zeros and round-trips', () => {
  const bytes = Uint8Array.from([0, 0, 1, 255]);
  assert.deepEqual(base58Decode(base58Encode(bytes)), bytes);
  assert.equal(base58Encode(new Uint8Array(32)), '1'.repeat(32));
  assert.ok(isAddress(mint));
  assert.ok(!isAddress('0'.repeat(44)));
  assert.ok(!isAddress('abc'));
});

test('amounts are exact', () => {
  assert.equal(toUnits('0.1') + toUnits('0.2'), toUnits('0.3'));
  assert.equal(fromUnits(toUnits('007.500000')), '7.5');
  for (const bad of ['', '0', '-1', '1e3', '1.0000001', '1,5', 'NaN', '9999999999']) {
    assert.throws(() => toUnits(bad), bad);
  }
});

test('invoice link round-trips, including unicode', async () => {
  assert.deepEqual(decodeInvoice(encodeInvoice(invoice)), invoice);
  // Optional wallet signature: recipient signs the exact invoice bytes.
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const recipient = base58Encode(Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url'));
  const unsigned = validateInvoice({ ...invoice, recipient });
  const sig = base58Encode(edSign(null, invoiceSigningBytes(unsigned), privateKey));
  const signed = validateInvoice({ ...unsigned, signer: recipient, sig });
  assert.deepEqual(decodeInvoice(encodeInvoice(signed)), signed);
  assert.equal(await verifyInvoiceSignature(signed), true);
  // Changing any signed field breaks it; unsigned is never "verified".
  assert.equal(await verifyInvoiceSignature({ ...signed, amount: '1' }), false);
  assert.equal(await verifyInvoiceSignature({ ...signed, memo: 'other work' }), false);
  assert.equal(await verifyInvoiceSignature(unsigned), false);
});

test('damaged or hostile links are rejected', () => {
  assert.throws(() => decodeInvoice('!!!'));
  assert.throws(() => decodeInvoice(encodeInvoice({ ...invoice, network: 'constructor' })));
  assert.throws(() => decodeInvoice(encodeInvoice({ ...invoice, recipient: 'me' })));
  assert.throws(() => decodeInvoice(encodeInvoice({ ...invoice, memo: 'x'.repeat(141) })));
  // A signature from anyone but the recipient, or a damaged one, is rejected.
  assert.throws(() => validateInvoice({ ...invoice, signer: newReference(), sig: base58Encode(new Uint8Array(64)) }));
  assert.throws(() => validateInvoice({ ...invoice, signer: invoice.recipient, sig: 'abc' }));
});

test('Solana Pay URL carries token, reference and encoded text', () => {
  const url = payUrl(invoice);
  assert.ok(url.startsWith(`solana:${wallet}?amount=25.5&spl-token=${mint}&reference=${invoice.reference}`));
  assert.ok(url.includes('message=Logo%20%26%20'));
});

test('accepts an exact or larger payment', () => {
  assert.ok(isPayment(tx(), invoice));
  assert.ok(isPayment(tx({ pre: [bal('1000000')], post: [bal('30000000')] }), invoice));
});

test('rejects anything that is not a real payment of this invoice', () => {
  const cases = {
    underpaid: tx({ post: [bal('25499999')] }),
    'old balance only': tx({ pre: [bal('25500000')] }),
    'fake token': tx({ post: [bal('25500000', { mint: newReference() })] }),
    'other wallet': tx({ post: [bal('25500000', { owner: newReference() })] }),
    'failed transaction': tx({ err: { InstructionError: [0, 'Custom'] } }),
    'wrong reference': tx({ keys: [newReference()] }),
    missing: null,
  };
  for (const [name, t] of Object.entries(cases)) assert.equal(isPayment(t, invoice), false, name);
});

test('findPayment skips a bad attempt and returns the good one', async () => {
  const fake = async (_url, { body }) => {
    const { method, params } = JSON.parse(body);
    const result = method === 'getSignaturesForAddress'
      ? [{ signature: 'good', err: null }, { signature: 'underpaid', err: null }]
      : params[0] === 'good' ? tx() : tx({ post: [bal('1')] });
    return { ok: true, json: async () => ({ result }) };
  };
  assert.equal(await findPayment(invoice, fake), 'good');
});

test('findPayment surfaces RPC failures instead of saying unpaid', async () => {
  await assert.rejects(findPayment(invoice, async () => ({ ok: false, status: 429 })), /429/);
});


test('expiry round-trips and is enforced in display logic', () => {
  const inv = validateInvoice({ ...invoice, createdAt: 1000, expiresAt: 2000 });
  assert.deepEqual(decodeInvoice(encodeInvoice(inv)), inv);
  assert.equal(isExpired(inv, 2001), true);
  assert.equal(isExpired(inv, 1999), false);
  assert.throws(() => validateInvoice({ ...invoice, createdAt: 2000, expiresAt: 1000 }));
});

test('paymentDetail separates underpaid, paid and overpaid', () => {
  assert.equal(paymentDetail(tx({ post: [bal('1000000')] }), invoice).state, 'underpaid');
  assert.equal(paymentDetail(tx(), invoice).state, 'paid');
  assert.equal(paymentDetail(tx({ post: [bal('30000000')] }), invoice).state, 'overpaid');
  assert.equal(paymentDetail(tx({ post: [bal('1000000', { mint: newReference() })] }), invoice).state, 'unpaid');
});

test('CSV export escapes text and carries proof fields', () => {
  const csv = invoicesCsv([{ invoice, signature: 'sig123' }]);
  assert.ok(csv.startsWith('"created_at"'));
  assert.ok(csv.includes('"paid","sig123"'));
  assert.ok(csv.includes(invoice.reference));
});
