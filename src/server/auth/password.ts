import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto';
import { ApiError } from '../errors';
const PARAMS = {N:131072,r:8,p:1,maxmem:256*1024*1024};
let activeDerivations = 0;
const waitingDerivations: Array<() => void> = [];
function acquirePasswordBudget(): Promise<void> {
  if (activeDerivations < 2) { activeDerivations++; return Promise.resolve(); }
  if (waitingDerivations.length >= 4) throw new ApiError('Слишком много попыток. Подождите немного и попробуйте снова.', 429, 'RATE_LIMITED');
  return new Promise(resolve => waitingDerivations.push(resolve));
}
function releasePasswordBudget(): void {
  const next = waitingDerivations.shift();
  if (next) next(); else activeDerivations--;
}
async function derive(password:string,salt:Buffer):Promise<Buffer> {
  // Each configured scrypt operation needs about 128 MB. Bound both active work and its queue.
  await acquirePasswordBudget();
  try { return await new Promise<Buffer>((resolve,reject)=>scrypt(password,salt,64,PARAMS,(error,key)=>error?reject(error):resolve(key))); }
  finally { releasePasswordBudget(); }
}
export async function hashPassword(password:string):Promise<string> {const salt=randomBytes(16);const hash=await derive(password,salt);return `scrypt$131072$8$1$${salt.toString('hex')}$${hash.toString('hex')}`;}
export async function verifyPassword(password:string,stored:string):Promise<boolean> {const [kind,n,r,p,saltHex,hashHex]=stored.split('$');if(kind!=='scrypt'||n!=='131072'||r!=='8'||p!=='1'||!/^[a-f0-9]{32}$/.test(saltHex||'')||!/^[a-f0-9]{128}$/.test(hashHex||''))return false;const hash=await derive(password,Buffer.from(saltHex,'hex'));return timingSafeEqual(hash,Buffer.from(hashHex,'hex'));}
