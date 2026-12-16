import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign as edSign } from 'node:crypto';
import { NETWORKS } from '../src/config.js';
import { aggregatePayments, associatedTokenAddress, base58Encode, newReference,
  validateInvoice, invoiceSigningBytes, verifyInvoiceSignature } from '../src/core.js';
import { verifyEd25519 } from '../vendor/ed25519.js';
import { checkRecipientAta, findPayment, findPaymentDetail } from '../src/rpc.js';

const wallet = newReference();
const invoice = validateInvoice({ v: 1, network: 'devnet', recipient: wallet,
  reference: newReference(), amount: '25.5', from: 'Sari Studio', memo: 'Logo kit' });
const mint = NETWORKS.devnet.usdcMint;
const bal = (amount, over = {}) => ({ owner: wallet, mint, uiTokenAmount: { amount }, ...over });
const tx = ({ pre = [], post = [], err = null, keys = [invoice.reference] } = {}) => ({
  meta: { err, preTokenBalances: pre, postTokenBalances: post },
  transaction: { message: { accountKeys: keys } },
});

// Mock JSON-RPC: routes by endpoint + method, like getSignaturesForAddress /
// getTransaction / getAccountInfo payloads from a real node.
function mockRpc(routes) {
  const calls = [];
  const fetchImpl = async (url, { body }) => {
    const { method, params } = JSON.parse(body);
    calls.push({ url, method, params });
    const route = routes[`${url} ${method}`] ?? routes[method];
    if (!route) return { ok: false, status: 404 };
    const out = typeof route === 'function' ? route(params) : route;
    if (out?.httpStatus) return { ok: false, status: out.httpStatus };
    return { ok: true, json: async () => ({ result: out }) };
  };
  return { fetchImpl, calls };
}
const sigList = (...sigs) => sigs.map((signature) => ({ signature, err: null }));

test('installments add up in BigInt base units until LUNAS', async () => {
  const txs = {
    part1: tx({ post: [bal('10000000')] }),                                  // +10
    part2: tx({ pre: [bal('10000000')], post: [bal('20000000')] }),          // +10
    part3: tx({ pre: [bal('20000000')], post: [bal('25500000')] }),          // +5.5
  };
  const { fetchImpl } = mockRpc({
    getSignaturesForAddress: sigList('part3', 'part2', 'part1'), // newest first, like RPC
    getTransaction: ([sig]) => txs[sig],
  });
  const detail = await findPaymentDetail(invoice, fetchImpl, ['https://rpc.example']);
  assert.equal(detail.state, 'paid');
  assert.equal(detail.receivedUnits, 25500000n);
  assert.equal(detail.shortUnits, 0n);
  assert.deepEqual(detail.signatures, ['part1', 'part2', 'part3']);
  assert.equal(detail.signature, 'part3'); // completing installment
  assert.equal(await findPayment(invoice, fetchImpl, ['https://rpc.example']), 'part3');
});

test('aggregatePayments: underpaid, overpaid, fake token and debits never settle', () => {
  const under = aggregatePayments([
    { signature: 'a', tx: tx({ post: [bal('10000000')] }) },
    { signature: 'b', tx: tx({ pre: [bal('10000000')], post: [bal('20000000')] }) },
  ], invoice);
  assert.equal(under.state, 'underpaid');
  assert.equal(under.receivedUnits, 20000000n);
  assert.equal(under.shortUnits, 5500000n);

  const over = aggregatePayments([
    { signature: 'a', tx: tx({ post: [bal('30000000')] }) },
  ], invoice);
  assert.equal(over.state, 'overpaid');

  const junk = aggregatePayments([
    { signature: 'fake', tx: tx({ post: [bal('999000000', { mint: newReference() })] }) },
    { signature: 'other', tx: tx({ post: [bal('999000000', { owner: newReference() })] }) },
    { signature: 'failed', tx: tx({ err: { InstructionError: [0, 'Custom'] }, post: [bal('999000000')] }) },
    { signature: 'wrongref', tx: tx({ keys: [newReference()], post: [bal('999000000')] }) },
    { signature: 'debit', tx: tx({ pre: [bal('5000000')], post: [bal('0')] }) },
  ], invoice);
  assert.equal(junk.state, 'unpaid');
  assert.equal(junk.receivedUnits, 0n);
  assert.deepEqual(junk.signatures, []);
});

test('RPC fallback: 429 on first endpoint, second answers, attempts reported', async () => {
  const { fetchImpl, calls } = mockRpc({
    'https://down.example getSignaturesForAddress': { httpStatus: 429 },
    'https://up.example getSignaturesForAddress': sigList('good'),
    'https://up.example getTransaction': tx({ post: [bal('25500000')] }),
  });
  const detail = await findPaymentDetail(invoice, fetchImpl,
    ['https://down.example', 'https://up.example']);
  assert.equal(detail.state, 'paid');
  assert.equal(detail.rpcHost, 'up.example');
  assert.equal(detail.attempts.length, 1);
  assert.match(detail.attempts[0].error, /429/);
  assert.ok(calls.some((c) => c.url === 'https://down.example'));
});

test('RPC all down: throws with attempts, never reports unpaid', async () => {
  const { fetchImpl } = mockRpc({
    getSignaturesForAddress: { httpStatus: 503 },
  });
  await assert.rejects(
    findPaymentDetail(invoice, fetchImpl, ['https://a.example', 'https://b.example']),
    (e) => e.attempts.length === 2 && /a\.example/.test(e.message) && /503/.test(e.message));
});

test('recipient ATA: derivation matches the devnet proof wallet, existence checked', async () => {
  // Known-good: recipient of the paid devnet proof invoice and its USDC ATA
  // (verified against getTokenAccountsByOwner on devnet, 2026-12-16).
  assert.equal(
    await associatedTokenAddress('Bfh1xG5VdepQTmtvD859xKzejQX7UmwJEUb2AhAi698E', mint),
    '5qpFp5Cwejduk5XZzZp1dxkbuaKYf15j2DzW4vBeBT4j');

  const missing = mockRpc({ getAccountInfo: { value: null } });
  const a = await checkRecipientAta(invoice, missing.fetchImpl, ['https://rpc.example']);
  assert.equal(a.exists, false);
  assert.equal(a.ata, await associatedTokenAddress(wallet, mint));
  assert.equal(missing.calls[0].params[0], a.ata);

  const present = mockRpc({ getAccountInfo: { value: { lamports: 2039280,
    owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
    data: { parsed: { info: { mint, owner: wallet } } } } } });
  const b = await checkRecipientAta(invoice, present.fetchImpl, ['https://rpc.example']);
  assert.equal(b.exists, true);
});

test('pure-JS Ed25519 fallback verifies, and rejects tampered/bad signatures', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const recipient = base58Encode(Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url'));
  const unsigned = validateInvoice({ ...invoice, recipient });
  const msg = invoiceSigningBytes(unsigned);
  const sig = edSign(null, msg, privateKey);
  const pub = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');

  assert.equal(await verifyEd25519(sig, msg, pub), true);
  assert.equal(await verifyEd25519(sig, invoiceSigningBytes({ ...unsigned, amount: '1' }), pub), false);
  const corrupted = Buffer.from(sig); corrupted[40] ^= 1;
  assert.equal(await verifyEd25519(corrupted, msg, pub), false);
  assert.equal(await verifyEd25519(sig.subarray(0, 63), msg, pub), false);
  // Small-order public key (identity encoding) must not verify anything.
  const identity = new Uint8Array(32); identity[0] = 1;
  assert.equal(await verifyEd25519(sig, msg, identity), false);

  // And through the app path: signed invoice verifies, changed amount fails.
  const signed = validateInvoice({ ...unsigned, signer: recipient, sig: base58Encode(sig) });
  assert.equal(await verifyInvoiceSignature(signed), true);
  assert.equal(await verifyInvoiceSignature({ ...signed, amount: '1' }), false);
});
