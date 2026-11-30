import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

// A personal code has 192 bits of entropy. Its digest can be stored without a
// slow password KDF because the code is generated randomly, never chosen by a user.
function canonicalCode(code: string): string {
  return code.replace(/[\s-]/g, '').toUpperCase();
}

function codeHash(code: string): string {
  return createHash('sha256').update(`pary-recovery-v1:${canonicalCode(code)}`).digest('hex');
}

export function createRecoveryCode(): { recoveryCode: string; codeHash: string } {
  const value = randomBytes(24).toString('hex').toUpperCase();
  const recoveryCode = value.match(/.{6}/g)!.join('-');
  return { recoveryCode, codeHash: codeHash(recoveryCode) };
}

export function verifyRecoveryCode(code: string, storedHash: string | undefined): boolean {
  const candidate = Buffer.from(codeHash(code), 'hex');
  const validHash = !!storedHash && /^[a-f0-9]{64}$/.test(storedHash);
  const stored = Buffer.from(validHash ? storedHash : '0'.repeat(64), 'hex');
  const matches = timingSafeEqual(candidate, stored);
  return validHash && /^[A-F0-9]{48}$/.test(canonicalCode(code)) && matches;
}
