import { NETWORKS } from './config.js';
import { validateInvoice, encodeInvoice, decodeInvoice, newReference, payUrl, isExpired, invoicesCsv, fromUnits, base58Encode, invoiceSigningBytes, verifyInvoiceSignature } from './core.js';
import { findPayment, findPaymentDetail, checkRecipientAta } from './rpc.js';
import { detectWallets, payWithBrowserWallet } from './wallet.js';
import { QRCode, ECL } from '../vendor/qrcode.js';

const app = document.querySelector('#app');
const STORE = 'lunaslink.invoices';
let session = 0; // bumps on every navigation so old polling loops stop

// Builds DOM nodes; user text only ever goes in as text, never as HTML.
function h(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

function load() {
  try {
    const list = JSON.parse(localStorage.getItem(STORE) ?? '[]');
    return list.flatMap((item) => {
      try { return [{ ...item, invoice: validateInvoice(item.invoice) }]; } catch { return []; }
    });
  } catch { return []; }
}

function save(list) {
  try { localStorage.setItem(STORE, JSON.stringify(list)); return true; } catch { return false; }
}

// One-click verified demo: the real devnet proof invoice from DEVNET_PROOF.md,
// already paid 1 USDC, so a reviewer sees the LUNAS stamp + explorer proof
// without needing faucet funds of their own.
const DEMO_PAY_HASH = '#/pay/eyJ2IjoxLCJuZXR3b3JrIjoiZGV2bmV0IiwicmVjaXBpZW50IjoiQmZoMXhHNVZkZXBRVG10dkQ4NTl4S3plalFYN1Vtd0pFVWIyQWhBaTY5OEUiLCJyZWZlcmVuY2UiOiJHdkFMYzZXWmhLQWVmbmRIUXhGcFZGVjN2ZmF2N1VqN2NNbWZLdVh4aWIxWSIsImFtb3VudCI6IjEiLCJmcm9tIjoiRGV2aXJ1Y2hpIiwibWVtbyI6Ikx1bmFzTGluayBkZXZuZXQgcHJvb2YgaW52b2ljZSIsImNyZWF0ZWRBdCI6MTc5NzQ0MTc5NDk0MiwiZXhwaXJlc0F0IjoxODAwMDMzNzk0OTQyfQ';
const linkFor = (invoice) => `${location.origin}${location.pathname}#/pay/${encodeInvoice(invoice)}`;
const short = (a) => `${a.slice(0, 4)}…${a.slice(-4)}`;

function qrSvg(text) {
  const qr = new QRCode(-1, ECL.M);
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = '';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${n + 8} ${n + 8}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Payment QR code');
  svg.setAttribute('shape-rendering', 'crispEdges');
  const rect = document.createElementNS(NS, 'rect');
  rect.setAttribute('width', '100%'); rect.setAttribute('height', '100%'); rect.setAttribute('fill', '#fff');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', d); path.setAttribute('fill', '#000');
  svg.append(rect, path);
  const box = h('div', { className: 'qr' });
  box.append(svg);
  return box;
}

async function copy(text, button) {
  try { await navigator.clipboard.writeText(text); button.textContent = 'Link copied'; }
  catch { prompt('Copy this link', text); }
}

function field(label, input, hint) {
  return h('label', {}, h('span', { textContent: label }), input, hint && h('small', { textContent: hint }));
}

function homeView() {
  const from = h('input', { name: 'from', required: true, maxLength: 60, autocomplete: 'name' });
  const memo = h('input', { name: 'memo', required: true, maxLength: 140, placeholder: 'Landing page design, December' });
  const amount = h('input', { name: 'amount', required: true, inputMode: 'decimal', placeholder: '150' });
  const recipient = h('input', { name: 'recipient', required: true, spellcheck: false, className: 'mono', autocomplete: 'off' });
  const network = h('select', { name: 'network' },
    ...Object.entries(NETWORKS).map(([value, n]) => h('option', { value, textContent: n.label })));
  const expiry = h('select', { name: 'expiry' },
    h('option', { value: '0', textContent: 'No expiry' }),
    h('option', { value: '7', textContent: 'Expires in 7 days' }),
    h('option', { value: '30', textContent: 'Expires in 30 days' }));
  const sign = h('input', { type: 'checkbox', name: 'sign' });
  const error = h('p', { className: 'error', role: 'alert' });

  const form = h('form', { className: 'sheet' },
    field('Your name or studio', from),
    field('What is this for?', memo),
    field('Amount in USDC', amount),
    field('Your Solana wallet address', recipient, 'Money goes straight here. LunasLink never holds it.'),
    field('Network', network),
    field('Expiry', expiry),
    h('label', { className: 'check' }, sign,
      h('span', { textContent: 'Sign with my wallet (recommended: proves this invoice came from the recipient wallet; unsigned links show a warning)' })),
    error,
    h('button', { type: 'submit', textContent: 'Create invoice' }),
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.textContent = '';
    try {
      let invoice = validateInvoice({
        v: 1, network: network.value, recipient: recipient.value.trim(),
        reference: newReference(), amount: amount.value.replace(',', '.'),
        from: from.value, memo: memo.value,
        createdAt: Date.now(),
        ...(Number(expiry.value) ? { expiresAt: Date.now() + Number(expiry.value) * 86400000 } : {}),
      });
      // ATA pre-flight: warn before the link exists if the recipient has no
      // USDC account yet, instead of the payer's wallet failing at scan time.
      try {
        const { exists } = await checkRecipientAta(invoice);
        if (!exists && !confirm('This wallet has no USDC account yet. Some mobile wallets fail when paying it. Receive a tiny USDC amount first, or continue anyway?')) return;
      } catch { /* RPC unreachable: pay page re-checks; do not block creation */ }
      if (sign.checked) {
        // Signing happens inside the wallet; LunasLink never sees a key and
        // this is a message signature, not a transaction or payment.
        const provider = window.phantom?.solana ?? window.solana;
        if (!provider?.signMessage) throw new Error('No Solana wallet found in this browser. Untick signing, or open this page in your wallet browser.');
        const { publicKey } = await provider.connect();
        if (publicKey.toString() !== invoice.recipient) {
          throw new Error('Connected wallet is not the recipient address above. Switch wallet or fix the address.');
        }
        const signed = await provider.signMessage(invoiceSigningBytes(invoice), 'utf8');
        const sigBytes = signed?.signature ?? signed;
        invoice = validateInvoice({ ...invoice, signer: invoice.recipient, sig: base58Encode(Uint8Array.from(sigBytes)) });
      }
      const saved = save([{ invoice, signature: null }, ...load()]);
      if (!saved) alert('This browser blocks storage. Copy the invoice link before closing the page.');
      location.hash = `#/pay/${encodeInvoice(invoice)}`;
    } catch (e) {
      error.textContent = e.message;
    }
  });

  return [
    h('h1', { textContent: 'Send a bill. See it turn paid.' }),
    h('p', { className: 'lead', textContent: 'Create a USDC invoice link. Your client pays from any Solana Pay wallet, and the chain confirms it for you.' }),
    h('a', { className: 'button demo', href: DEMO_PAY_HASH, textContent: '▶ See a verified LUNAS demo (devnet, already paid)' }),
    h('p', { className: 'demo-note', textContent: 'Opens the real proof invoice: LUNAS stamp, signature check and Solana Explorer link. Test money only, nothing to pay.' }),
    form,
    historyView(),
  ];
}

function historyView() {
  const list = load();
  const section = h('section', { className: 'history' }, h('h2', { textContent: 'Your invoices' }));
  if (!list.length) {
    section.append(h('p', { textContent: 'Invoices you create in this browser appear here.' }));
    return section;
  }
  const mine = session;
  const rows = list.map((item) => {
    const status = h('span', { className: 'status', textContent: item.signature ? 'Paid' : 'Checking' });
    status.dataset.state = item.signature ? 'paid' : 'open';
    const row = h('li', {},
      h('a', { href: linkFor(item.invoice) },
        h('strong', { textContent: `${item.invoice.amount} USDC` }),
        h('span', { textContent: item.invoice.memo })),
      item.invoice.network === 'devnet' && h('span', { className: 'tag', textContent: 'test' }),
      status);
    return { item, status, row };
  });
  section.append(h('ul', {}, ...rows.map((r) => r.row)));
  const dl = (name, text, type) => { const u = URL.createObjectURL(new Blob([text], { type }));
    const x = h('a', { href: u, download: name }); x.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); };
  const csvBtn = h('button', { type: 'button', className: 'quiet', textContent: 'Download CSV' });
  csvBtn.addEventListener('click', () => dl('lunaslink-invoices.csv', invoicesCsv(load()), 'text/csv'));
  const bakBtn = h('button', { type: 'button', className: 'quiet', textContent: 'Backup invoices (JSON)' });
  bakBtn.addEventListener('click', () => dl('lunaslink-backup.json', JSON.stringify(load(), null, 2), 'application/json'));
  const file = h('input', { type: 'file', accept: 'application/json', hidden: true });
  file.addEventListener('change', async () => { try {
      const items = JSON.parse(await file.files[0].text());
      const clean = items.flatMap((i) => { try { return [{ invoice: validateInvoice(i.invoice), signature: i.signature ?? null }]; } catch { return []; } });
      const seen = new Set(load().map((i) => i.invoice.reference));
      save([...clean.filter((i) => !seen.has(i.invoice.reference)), ...load()]); render();
    } catch { alert('Backup file could not be read.'); } });
  const impBtn = h('button', { type: 'button', className: 'quiet', textContent: 'Restore backup' });
  impBtn.addEventListener('click', () => file.click());
  section.append(h('div', { className: 'tools' }, csvBtn, bakBtn, impBtn, file));

  (async () => {
    for (const { item, status } of rows.filter((r) => !r.item.signature).slice(0, 10)) {
      try {
        const signature = await findPayment(item.invoice);
        if (mine !== session) return;
        status.textContent = signature ? 'Paid' : 'Waiting';
        if (signature) {
          status.dataset.state = 'paid';
          markPaid(item.invoice.reference, signature);
        }
      } catch {
        status.textContent = 'Could not check';
      }
    }
  })();
  return section;
}

function markPaid(reference, signature) {
  save(load().map((i) => (i.invoice.reference === reference ? { ...i, signature } : i)));
}

function payView(invoice) {
  const network = NETWORKS[invoice.network];
  const link = linkFor(invoice);
  const status = h('p', { className: 'waiting', role: 'status', textContent: 'Waiting for payment' });
  const sigStatus = h('p', { className: invoice.sig ? 'sig' : 'banner-warn', role: 'alert',
    textContent: invoice.sig ? 'Checking invoice signature…'
      : '⚠ UNSIGNED invoice. Anyone can create a link with any name and their own wallet. Only pay if you confirmed this exact wallet address with the person billing you through a channel you trust.' });
  if (invoice.sig) verifyInvoiceSignature(invoice).then((ok) => {
    sigStatus.className = ok === true ? 'sig ok' : 'banner-warn';
    sigStatus.textContent = ok === true
      ? '✓ Signed by the recipient wallet. Amount, address and memo cannot be changed without breaking the signature.'
      : ok === false
        ? '⚠ Signature does NOT match this invoice. Do not pay; ask for a new link.'
        : '⚠ Signature present, but this browser cannot verify it. Confirm the wallet address before paying.';
  });
  const ataStatus = h('p', { className: 'rpc', role: 'status', textContent: 'Checking recipient USDC account…' });
  checkRecipientAta(invoice).then(({ exists, ata }) => {
    ataStatus.className = exists ? 'rpc' : 'banner-warn';
    ataStatus.textContent = exists
      ? 'Recipient USDC account exists.'
      : `⚠ Recipient has no USDC account yet (${short(ata)}). Some mobile wallets fail here instead of creating it; the payer wallet may need to create it (small rent deposit) or the recipient should receive a tiny USDC amount first.`;
  }).catch(() => { ataStatus.textContent = 'Could not check the recipient USDC account (RPC unreachable).'; });
  const rpcStatus = h('p', { className: 'rpc', role: 'status', textContent: 'Checking Solana…' });
  const walletStatus = h('p', { className: 'rpc', role: 'status' });
  // QR for phones, browser-wallet button for desktop reviewers who would
  // otherwise have to scan their own laptop screen. `amount` is the full
  // invoice first, then the exact remainder after a part payment.
  const makeActions = (amount, scanText) => {
    const url = payUrl(invoice, amount);
    const wallets = detectWallets(window);
    const walletBtn = h('button', { type: 'button',
      textContent: wallets.length
        ? `Pay with Browser Wallet (${wallets[0].name}) — ${amount} USDC`
        : `Pay with Browser Wallet — ${amount} USDC` });
    walletBtn.addEventListener('click', async () => {
      if (isExpired(invoice)) { walletStatus.textContent = 'This invoice has expired. Ask for a new link before paying.'; return; }
      walletBtn.disabled = true;
      walletStatus.textContent = 'Opening wallet… check the amount and network in the wallet prompt before approving.';
      try {
        const signature = await payWithBrowserWallet(invoice, amount, { provider: wallets[0]?.provider });
        walletStatus.replaceChildren(
          `Payment sent (${signature.slice(0, 8)}…). Waiting for Solana to finalize it below — do not pay again. `,
          h('a', { href: network.explorer(signature), target: '_blank', rel: 'noreferrer', textContent: 'View transaction' }));
      } catch (e) {
        walletStatus.textContent = e?.code === 4001 || /reject/i.test(e?.message ?? '')
          ? 'Wallet request rejected. Nothing was paid.'
          : `Browser wallet payment failed: ${e.message}`;
        walletBtn.disabled = false;
      }
    });
    return [qrSvg(url),
      h('p', { textContent: scanText }),
      walletBtn,
      h('p', { className: 'demo-note', textContent: invoice.network === 'devnet'
        ? 'Desktop: set your wallet network to Devnet first (test money). Or open the Solana Pay link:'
        : 'Desktop: make sure your wallet is on Mainnet (real USDC). Or open the Solana Pay link:' }),
      h('a', { className: 'button quiet-link', href: url, textContent: 'Open in wallet' }),
      walletStatus];
  };
  const actions = h('div', { className: 'pay' }, ...makeActions(invoice.amount, 'Scan with a Solana Pay wallet.')); 
  const share = h('button', { type: 'button', className: 'quiet', textContent: 'Copy invoice link' });
  share.addEventListener('click', () => copy(link, share));

  const sheet = h('article', { className: 'sheet' },
    h('p', { className: 'from', textContent: `${invoice.from} is asking for` }),
    h('p', { className: 'amount' }, invoice.amount, h('small', { textContent: ' USDC' })),
    h('p', { className: 'memo', textContent: invoice.memo }),
    h('dl', {},
      h('dt', { textContent: 'Paid to' }), h('dd', { className: 'mono', title: invoice.recipient, textContent: short(invoice.recipient) }),
      h('dt', { textContent: 'Network' }), h('dd', { textContent: network.label })),
    sigStatus, ataStatus, actions, status, rpcStatus,
  );

  const mine = session;
  (async function poll(delay = 4000) {
    if (mine !== session) return;
    let next = delay;
    try {
      const detail = await findPaymentDetail(invoice);
      const signature = detail.signature && (detail.state === 'paid' || detail.state === 'overpaid') ? detail.signature : null;
      if (mine !== session) return;
      rpcStatus.textContent = `RPC: connected · ${detail.rpcHost}${detail.slot ? ` · slot #${detail.slot}` : ''} · checked via ${detail.rpcHost}${detail.attempts.length ? ` (fallback after ${detail.attempts.map((a) => a.rpcHost).join(', ')} failed)` : ''} · ${new Date().toLocaleTimeString()}`;
      if (signature) {
        markPaid(invoice.reference, signature);
        actions.remove();
        ataStatus.remove();
        sheet.append(h('div', { className: 'stamp', textContent: 'LUNAS' }));
        status.className = 'done';
        const parts = [`Paid and confirmed on Solana (${fromUnits(detail.receivedUnits)} of ${invoice.amount} USDC${detail.signatures.length > 1 ? ` in ${detail.signatures.length} installments` : ''}). `];
        detail.signatures.forEach((sig, i) => {
          if (i) parts.push(' · ');
          parts.push(h('a', { href: network.explorer(sig), target: '_blank', rel: 'noreferrer',
            textContent: detail.signatures.length > 1 ? `Tx ${i + 1}` : 'View transaction' }));
        });
        status.replaceChildren(...parts);
        return;
      }
      if (detail.state === 'underpaid') {
        // Installments add up on the same reference; point the QR at the
        // remaining amount so a second scan settles exactly, not double-pays.
        const remaining = fromUnits(detail.shortUnits);
        actions.replaceChildren(...makeActions(remaining,
          `Scan to pay the remaining ${remaining} USDC (same invoice, installments add up).`));
        status.textContent = `Partly paid: received ${fromUnits(detail.receivedUnits)} of ${invoice.amount} USDC. Remaining ${remaining} USDC. Not LUNAS yet.`;
      } else {
        status.textContent = isExpired(invoice) ? 'This invoice has expired. Ask for a new link before paying.'
          : 'Waiting for payment';
      }
      next = 4000;
    } catch (e) {
      const tried = e.attempts?.map((a) => `${a.rpcHost} (${a.error})`).join('; ') ?? e.message;
      status.textContent = 'Payment status unknown — Solana RPC unreachable. This does NOT mean unpaid.';
      rpcStatus.textContent = `RPC down: ${tried}. Retrying in ${Math.round(Math.min(delay * 2, 30000) / 1000)}s. Do not pay twice.`;
      next = Math.min(delay * 2, 30000);
    }
    setTimeout(() => poll(next), next);
  })();

  return [sheet, share, h('a', { href: '#/', className: 'back', textContent: 'Create another invoice' })];
}

function render() {
  session += 1;
  const match = /^#\/pay\/(.+)$/.exec(location.hash);
  try {
    app.replaceChildren(...(match ? payView(decodeInvoice(match[1])) : homeView()));
  } catch (e) {
    app.replaceChildren(h('h1', { textContent: 'Invoice not opened' }), h('p', { textContent: e.message }),
      h('a', { href: '#/', textContent: 'Create an invoice' }));
  }
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', render);
render();
