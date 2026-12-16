// Minimal Ed25519 *verification* fallback (RFC 8032), no dependencies.
// Used only when WebCrypto Ed25519 is unavailable (older Safari and some
// wallet in-app browsers). Verification needs no secret material; signing
// still happens inside the user's wallet. SHA-512 comes from WebCrypto,
// which those browsers do support. Returns true/false, or null when this
// runtime cannot hash (caller must say "not verified here").
const P = 2n ** 255n - 19n;
const L = 2n ** 252n + 27742317777372353535851937790883648493n;
const mod = (a) => ((a % P) + P) % P;
function modPow(base, exp) {
  let r = 1n, b = mod(base), e = exp;
  while (e > 0n) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; e >>= 1n; }
  return r;
}
const inv = (a) => modPow(a, P - 2n);
const D = mod(-121665n * inv(121666n)); // curve constant d = -121665/121666
const I = modPow(2n, (P - 1n) / 4n); // sqrt(-1)

// Extended twisted-Edwards coordinates (a = -1), Hisil et al. formulas.
const IDENTITY = { X: 0n, Y: 1n, Z: 1n, T: 0n };
function add(p, q) {
  const A = mod((p.Y - p.X) * (q.Y - q.X));
  const B = mod((p.Y + p.X) * (q.Y + q.X));
  const C = mod(2n * D * p.T * q.T);
  const Dd = mod(2n * p.Z * q.Z);
  const E = mod(B - A), F = mod(Dd - C), G = mod(Dd + C), H = mod(B + A);
  return { X: mod(E * F), Y: mod(G * H), T: mod(E * H), Z: mod(F * G) };
}
function dbl(p) {
  const A = mod(p.X * p.X), B = mod(p.Y * p.Y), C = mod(2n * p.Z * p.Z);
  const Dd = mod(-A), E = mod((p.X + p.Y) ** 2n - A - B);
  const G = mod(Dd + B), F = mod(G - C), H = mod(Dd - B);
  return { X: mod(E * F), Y: mod(G * H), T: mod(E * H), Z: mod(F * G) };
}
function mul(point, scalar) {
  let r = IDENTITY, q = point, e = scalar;
  while (e > 0n) { if (e & 1n) r = add(r, q); q = dbl(q); e >>= 1n; }
  return r;
}
const isIdentity = (p) => mod(p.X) === 0n && mod(p.Y - p.Z) === 0n;
const equal = (p, q) => mod(p.X * q.Z - q.X * p.Z) === 0n && mod(p.Y * q.Z - q.Y * p.Z) === 0n;

// Decode a 32-byte compressed point, or return null if it is not on the curve.
function decompress(bytes) {
  if (bytes.length !== 32) return null;
  let n = 0n;
  for (let i = 31; i >= 0; i--) n = n * 256n + BigInt(bytes[i]);
  const sign = Number(n >> 255n);
  const y = n & ((1n << 255n) - 1n);
  if (y >= P) return null;
  const y2 = mod(y * y);
  const xx = mod((y2 - 1n) * inv(mod(D * y2 + 1n)));
  let x = modPow(xx, (P + 3n) / 8n);
  if (mod(x * x - xx) !== 0n) x = mod(x * I);
  if (mod(x * x - xx) !== 0n) return null;
  if (x === 0n && sign === 1) return null; // negative zero is not a valid encoding
  if (Number(x & 1n) !== sign) x = mod(-x);
  return { X: x, Y: y, Z: 1n, T: mod(x * y) };
}

const BASE = decompress(Uint8Array.from({ length: 32 }, (_, i) => (i === 0 ? 0x58 : 0x66)));

function leInt(bytes) {
  let n = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) n = n * 256n + BigInt(bytes[i]);
  return n;
}

// signature/publicKey: Uint8Array(64/32), message: Uint8Array.
export async function verifyEd25519(signature, message, publicKey) {
  if (signature.length !== 64 || publicKey.length !== 32) return false;
  const s = leInt(signature.subarray(32));
  if (s >= L) return false;
  const a = decompress(publicKey);
  const r = decompress(signature.subarray(0, 32));
  if (!a || !r) return false;
  // Reject small-order public keys / R values: they would let a forger pick
  // a signature that verifies for any message.
  if (isIdentity(mul(a, 8n)) || isIdentity(mul(r, 8n))) return false;
  let hash;
  try {
    const data = new Uint8Array(64 + message.length);
    data.set(signature.subarray(0, 32), 0);
    data.set(publicKey, 32);
    data.set(message, 64);
    hash = new Uint8Array(await crypto.subtle.digest('SHA-512', data));
  } catch {
    return null; // no SHA-512 here: unverifiable, not "invalid"
  }
  const k = leInt(hash) % L;
  // [S]B == R + [k]A
  return equal(mul(BASE, s), add(r, mul(a, k)));
}
