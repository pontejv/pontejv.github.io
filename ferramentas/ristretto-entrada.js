// Entrada do pacote vendor/ristretto.js (gerado com: npm run vendor).
// Só expõe o grupo ristretto255 da @noble/curves (auditada, MIT), usado pelo PAKE em pake.js.
import { RistrettoPoint } from '@noble/curves/ed25519';
globalThis.Ristretto = Object.freeze({ Point: RistrettoPoint, ORDER: RistrettoPoint.Fn.ORDER });
