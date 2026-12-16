// Adversarial settlement tests: zero false-positive LUNAS, zero false-negative
// under reference spam. Mock JSON-RPC payloads mirror a real Solana node.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign as edSign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { NETWORKS } from '../src/config.js';
import { base58Encode, fromUnits, invoiceSigningBytes, newReference, paymentDetail,
  toUnits, validateInvoice, verifyInvoiceSignature } from '../src/core.js';
import { findPaymentDetail, resetRpcCircuit } from '../src/rpc.js';

const wallet = newReference();
const invoice = validateInvoice({ v: 1, network: 'devnet', recipient: wallet,
  reference: newReference(), amount: '50', from: 'Sari Studio', memo: 'Logo kit' });
const mint = NETWORKS.devnet.usdcMint;
const bal = (amount, over = {}) => ({ owner: wallet, mint,
  uiTokenAmount: { amount, decimals: 6 }, ...over });
const tx = ({ pre = [], post = [], err = null, keys = [invoice.reference] } = {}) => ({
  meta: { err, preTokenBalances: pre, postTokenBalances: post },
  transaction: { message: { accountKeys: keys } },
});
function mockRpc(routes) {
  return async (url, { body }) => {
    const { method, params } = JSON.parse(body);
    const route = routes[method];
    if (!route) return { ok: false, status: 404 };
    const out = typeof route === 'function' ? route(params, url) : route;
    if (out?.httpStatus) return { ok: false, status: out.httpStatus };
    return { ok: true, json: async () => ({ result: out }) };
  };
}
const sig = (signature, over = {}) => ({ signature, err: null, confirmationStatus: 'finalized', ...over });
const noWait = { sleep: async () => {}, random: () => 0 };

test('adversarial 1: fake mint spoofing is rejected', () => {
  const fake = tx({ post: [bal('100000000', { mint: newReference() })] }); // 100 fake "USDC"
  assert.notEqual(paymentDetail(fake, invoice).state, 'paid');
  assert.equal(paymentDetail(fake, invoice).receivedUnits, 0n);
  // Right mint, wrong owner, and wrong decimals also contribute zero.
  assert.equal(paymentDetail(tx({ post: [bal('100000000', { owner: newReference() })] }), invoice).receivedUnits, 0n);
  assert.equal(paymentDetail(tx({ post: [{ owner: wallet, mint, uiTokenAmount: { amount: '100000000', decimals: 9 } }] }), invoice).receivedUnits, 0n);
});

test('adversarial 2: failed tx with valid reference is ignored, stays waiting', async () => {
  resetRpcCircuit();
  const fetchImpl = mockRpc({
    getSignaturesForAddress: [sig('failed', { err: { InstructionError: [0, 'Custom'] } })],
    getTransaction: tx({ err: { InstructionError: [0, 'Custom'] }, post: [bal('50000000')] }),
    getSlot: 123,
  });
  const detail = await findPaymentDetail(invoice, fetchImpl, ['https://rpc.example'], noWait);
  assert.equal(detail.state, 'unpaid');
  assert.equal(detail.receivedUnits, 0n);
  // Non-finalized signatures never settle either.
  const fetch2 = mockRpc({
    getSignaturesForAddress: [sig('pending', { confirmationStatus: 'confirmed' })],
    getTransaction: tx({ post: [bal('50000000')] }), getSlot: 124,
  });
  assert.equal((await findPaymentDetail(invoice, fetch2, ['https://rpc.example'], noWait)).state, 'unpaid');
});

test('adversarial 3: reference-spam prefix cannot bury the real payment', async () => {
  resetRpcCircuit();
  const txs = {
    spam1: tx(), spam2: tx(), spam3: tx(), // 0-USDC junk, newest first
    real: tx({ post: [bal('50000000')] }),
  };
  const fetchImpl = mockRpc({
    getSignaturesForAddress: [sig('spam1'), sig('spam2'), sig('spam3'), sig('real')],
    getTransaction: ([s]) => txs[s], getSlot: 125,
  });
  const detail = await findPaymentDetail(invoice, fetchImpl, ['https://rpc.example'], noWait);
  assert.equal(detail.state, 'paid');
  assert.equal(detail.signature, 'real');
  assert.equal(detail.scanned, 4);
});

test('adversarial 4: multi-tx partial payments accumulate to LUNAS', async () => {
  resetRpcCircuit();
  const txs = {
    part1: tx({ post: [bal('30000000')] }),
    part2: tx({ pre: [bal('30000000')], post: [bal('50000000')] }),
  };
  const fetchImpl = mockRpc({
    getSignaturesForAddress: [sig('part2'), sig('part1')],
    getTransaction: ([s]) => txs[s], getSlot: 126,
  });
  const detail = await findPaymentDetail(invoice, fetchImpl, ['https://rpc.example'], noWait);
  assert.equal(detail.state, 'paid');
  assert.equal(detail.receivedUnits, 50000000n);
  assert.deepEqual(detail.signatures, ['part1', 'part2']);
});

test('adversarial 5: cross-cluster signature replay fails verification', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const recipient = base58Encode(Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url'));
  const devnet = validateInvoice({ ...invoice, recipient, network: 'devnet' });
  const signed = validateInvoice({ ...devnet, signer: recipient,
    sig: base58Encode(edSign(null, invoiceSigningBytes(devnet), privateKey)) });
  assert.equal(await verifyInvoiceSignature(signed), true);
  // Same signature replayed as a mainnet invoice: cluster+mint are signed.
  assert.equal(await verifyInvoiceSignature({ ...signed, network: 'mainnet' }), false);
  // Field-boundary shift cannot collide either.
  const a = invoiceSigningBytes({ ...devnet, amount: '10', memo: '5' });
  const b = invoiceSigningBytes({ ...devnet, amount: '1', memo: '05' });
  assert.notDeepEqual(Buffer.from(a), Buffer.from(b));
  assert.match(new TextDecoder().decode(invoiceSigningBytes(devnet)), /cluster: devnet/);
  assert.match(new TextDecoder().decode(invoiceSigningBytes({ ...devnet, network: 'mainnet' })), /cluster: mainnet-beta/);
});

test('adversarial 6: BigInt float-boundary precision is exact', () => {
  assert.equal(toUnits('0.000001'), 1n);
  assert.equal(toUnits('999999.999999'), 999999999999n);
  assert.equal(fromUnits(999999999999n), '999999.999999');
  assert.equal(toUnits('19.99'), 19990000n); // 19.99 * 1e6 in float is 19989999.99…
  const tiny = validateInvoice({ ...invoice, amount: '0.000001' });
  assert.equal(paymentDetail(tx({ post: [bal('1')] }), tiny).state, 'paid');
  const huge = validateInvoice({ ...invoice, amount: '999999.999999' });
  assert.equal(paymentDetail(tx({ post: [bal('999999999998')] }), huge).state, 'underpaid');
  assert.equal(paymentDetail(tx({ post: [bal('999999999999')] }), huge).state, 'paid');
});

test('RPC circuit breaker: degraded endpoint is skipped on the next poll', async () => {
  resetRpcCircuit();
  const hits = [];
  const fetchImpl = async (url, { body }) => {
    const { method } = JSON.parse(body);
    hits.push(url);
    if (url === 'https://down.example') return { ok: false, status: 429 };
    const result = method === 'getSignaturesForAddress' ? [sig('real')]
      : method === 'getSlot' ? 127 : tx({ post: [bal('50000000')] });
    return { ok: true, json: async () => ({ result }) };
  };
  const endpoints = ['https://down.example', 'https://up.example'];
  assert.equal((await findPaymentDetail(invoice, fetchImpl, endpoints, noWait)).state, 'paid');
  hits.length = 0;
  assert.equal((await findPaymentDetail(invoice, fetchImpl, endpoints, noWait)).state, 'paid');
  assert.ok(!hits.includes('https://down.example'), 'degraded endpoint skipped within cool-down');
  resetRpcCircuit();
});

test('vendor supply chain: SHA-256 checksums match the pinned manifest', async () => {
  const manifest = await readFile(new URL('../vendor/SHA256SUMS', import.meta.url), 'utf8');
  for (const line of manifest.trim().split('\n')) {
    const [expected, file] = line.split(/\s+/);
    const bytes = await readFile(new URL(`../${file}`, import.meta.url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), expected, file);
  }
});
