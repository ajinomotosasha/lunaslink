import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPaymentTransaction, detectWallets, payWithBrowserWallet, TOKEN_PROGRAM, ATA_PROGRAM } from '../src/wallet.js';
import { base58Encode, associatedTokenAddress } from '../src/core.js';
import { NETWORKS } from '../src/config.js';

const invoice = {
  v: 1, network: 'devnet',
  recipient: 'Bfh1xG5VdepQTmtvD859xKzejQX7UmwJEUb2AhAi698E',
  reference: 'GvALc6WZhKAefndHQxFpVFV3vfav7Uj7cMmfKuXxib1Y',
  amount: '25.5', from: 'Deviruchi', memo: 'Landing page',
};
const payer = 'EaTc31MZ9NEi6AsqBe7LCi5wqCrqWGnFeVaa8eEYZdqp';
const blockhash = '11111111111111111111111111111111';

test('browser-wallet tx: empty sig slot, reference readonly, transferChecked exact units', async () => {
  const mint = NETWORKS.devnet.usdcMint;
  const [sourceAta, destAta] = await Promise.all([
    associatedTokenAddress(payer, mint), associatedTokenAddress(invoice.recipient, mint)]);
  const tx = buildPaymentTransaction({ invoice, payer, sourceAta, destAta, amount: '5.5', blockhash });
  assert.equal(tx[0], 1); // one signature
  assert.ok(tx.slice(1, 65).every((b) => b === 0)); // slot left for the wallet
  const msg = tx.slice(65);
  assert.deepEqual([...msg.slice(0, 3)], [1, 0, 6]); // signer / readonly signer / readonly unsigned
  assert.equal(msg[3], 9); // account keys
  const keys = Array.from({ length: 9 }, (_, i) => base58Encode(msg.slice(4 + i * 32, 4 + (i + 1) * 32)));
  assert.deepEqual(keys.slice(0, 6), [payer, sourceAta, destAta, mint, invoice.recipient, invoice.reference]);
  assert.equal(keys[6], TOKEN_PROGRAM);
  assert.equal(keys[8], ATA_PROGRAM);
  const tail = Buffer.from(msg.slice(4 + 9 * 32 + 32)); // after blockhash
  assert.equal(tail[0], 2); // two instructions
  // ix1 createIdempotent, ix2 transferChecked 5_500_000 units, 6 decimals
  const ix2 = tail.subarray(tail.length - 18);
  assert.equal(ix2[0], 6); // token program index
  assert.deepEqual([...ix2.subarray(2, 7)], [1, 3, 2, 0, 5]); // source, mint, dest, payer, reference
  assert.equal(ix2[7], 10); // data length
  assert.equal(ix2[8], 12); // transferChecked
  assert.equal(ix2.readBigUInt64LE(9), 5_500_000n);
  assert.equal(ix2[17], 6);
});

test('detectWallets dedupes Phantom window.solana and skips empty providers', () => {
  const phantom = { signAndSendTransaction() {} };
  const solflare = { signTransaction() {} };
  const wallets = detectWallets({ phantom: { solana: phantom }, solana: phantom, solflare, backpack: {} });
  assert.deepEqual(wallets.map((w) => w.name), ['Phantom', 'Solflare']);
});

test('payWithBrowserWallet sends via injected provider and returns signature', async () => {
  let seen;
  const provider = {
    connect: async () => ({ publicKey: { toString: () => payer } }),
    signAndSendTransaction: async (tx) => { seen = tx.serialize(); return { signature: 'sig123' }; },
  };
  const fetchImpl = async (url, opts) => {
    const { method } = JSON.parse(opts.body);
    const result = method === 'getTokenAccountBalance'
      ? { value: { amount: '100000000' } }
      : { value: { blockhash } };
    return { json: async () => ({ result }) };
  };
  const sig = await payWithBrowserWallet(invoice, '25.5', { provider, fetchImpl });
  assert.equal(sig, 'sig123');
  assert.ok(seen.length > 65);
});

test('payWithBrowserWallet refuses when wallet USDC balance is too low', async () => {
  const provider = {
    connect: async () => ({ publicKey: { toString: () => payer } }),
    signAndSendTransaction: async () => { throw new Error('must not send'); },
  };
  const fetchImpl = async () => ({ json: async () => ({ error: { message: 'account not found' } }) });
  await assert.rejects(payWithBrowserWallet(invoice, '25.5', { provider, fetchImpl }), /no devnet USDC/);
});
