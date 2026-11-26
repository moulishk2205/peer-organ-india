/**
 * External integrations behind narrow interfaces. Each has a deterministic "mock" driver
 * (used for development, demos and tests) and a slot for the real government / vendor API.
 * Switching to live services is a configuration + credentials change; no business logic
 * depends on which driver is active.
 *
 *   ABDM_MODE=mock|sandbox|production   ABHA, HPR (professionals), HFR (facilities)
 *   SMS_PROVIDER=console|<vendor>       OTP and alert delivery (DLT-registered templates in India)
 *   ESIGN_MODE=platform|aadhaar_esign   Document signatures
 *   NOTTO_MODE=mock|live                Escalation of unplaced organs to ROTTO / NOTTO
 */
import { config } from '../config.js';

const ABDM_MODE = process.env.ABDM_MODE ?? 'mock';

// ---------- Aadhaar: Verhoeff checksum (the real Aadhaar check digit algorithm) ----------
const d = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1], [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const p = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1], [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
export function verhoeffValid(num: string): boolean {
  let c = 0;
  const digits = num.split('').reverse().map(Number);
  for (let i = 0; i < digits.length; i++) c = d[c][p[i % 8][digits[i]]];
  return c === 0;
}
export function verhoeffCheckDigit(num: string): number {
  const inv = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];
  let c = 0;
  const digits = num.split('').reverse().map(Number);
  for (let i = 0; i < digits.length; i++) c = d[c][p[(i + 1) % 8][digits[i]]];
  return inv[c];
}
export function isValidAadhaar(a: string): boolean {
  return /^[2-9]\d{11}$/.test(a) && verhoeffValid(a);
}

export type KycResult = { verified: boolean; name?: string; abhaId?: string; reason?: string };

export const identity = {
  /**
   * Aadhaar-based e-KYC. Only licensed AUA/KUA entities may call UIDAI directly, so live
   * deployments use ABHA creation/verification (ABDM) or DigiLocker / offline e-KYC.
   * We never store the Aadhaar number: only last 4 digits and a peppered hash.
   */
  async verifyAadhaar(aadhaar: string, name: string): Promise<KycResult> {
    if (!isValidAadhaar(aadhaar)) return { verified: false, reason: 'Invalid Aadhaar number (checksum failed)' };
    if (ABDM_MODE !== 'mock') throw new Error('Live Aadhaar/ABHA e-KYC requires ABDM credentials (ABDM_CLIENT_ID / SECRET)');
    const abha = `91-${aadhaar.slice(0, 4)}-${aadhaar.slice(4, 8)}-${aadhaar.slice(8, 12)}`;
    return { verified: true, name, abhaId: abha };
  },
  /** ABHA number: 14 digits, formatted xx-xxxx-xxxx-xxxx. */
  async verifyAbha(abha: string): Promise<KycResult> {
    if (!/^\d{2}-\d{4}-\d{4}-\d{4}$/.test(abha)) return { verified: false, reason: 'ABHA number must look like 91-1234-5678-9012' };
    if (ABDM_MODE !== 'mock') throw new Error('Live ABHA verification requires ABDM credentials');
    return { verified: true, abhaId: abha };
  },
  /** Healthcare Professional Registry. */
  async verifyHpr(hprId: string): Promise<KycResult> {
    if (!/^\d{2}-\d{4}-\d{4}-\d{4}$|^\d{14}$/.test(hprId)) return { verified: false, reason: 'HPR ID must be 14 digits' };
    if (ABDM_MODE !== 'mock') throw new Error('Live HPR verification requires ABDM credentials');
    return { verified: true };
  },
  /** Health Facility Registry. */
  async verifyHfr(hfrId: string): Promise<KycResult> {
    if (!/^IN\d{10}$/.test(hfrId)) return { verified: false, reason: 'HFR ID must look like IN3310000123' };
    if (ABDM_MODE !== 'mock') throw new Error('Live HFR verification requires ABDM credentials');
    return { verified: true };
  },
};

export const sms = {
  async send(to: string, text: string) {
    if (config.smsProvider === 'console' || config.isTest) {
      if (!config.isTest) console.log(`[sms -> ${to}] ${text}`);
      return;
    }
    // Plug a DLT-registered SMS / WhatsApp Business provider here.
    throw new Error(`SMS provider "${config.smsProvider}" not configured`);
  },
};

export const notto = {
  /** Escalate an unplaced organ to the regional / national network. */
  async escalate(payload: { caseNo: string; organ: string; bloodGroup: string | null; hoursLeft: number }) {
    if ((process.env.NOTTO_MODE ?? 'mock') === 'mock') {
      return { reference: `NOTTO-ESC-${payload.caseNo}-${payload.organ}`, accepted: true };
    }
    throw new Error('Live NOTTO escalation requires NOTTO API credentials');
  },
};

/**
 * e-RaktKosh (National Health Mission) blood stock publishing. Blood centres must keep their
 * stock current on the national portal; the live API needs credentials issued by C-DAC / NHM.
 */
export const eraktkosh = {
  async pushStock(payload: { centreCode: string; licenceNo: string | null; stock: { group: string; component: string; units: number }[]; at: string }) {
    if ((process.env.ERAKTKOSH_MODE ?? 'mock') === 'mock') {
      const units = payload.stock.reduce((s, r) => s + r.units, 0);
      return { reference: `ERK-${payload.centreCode}-${payload.at.slice(0, 16).replace(/\D/g, '')}`, accepted: true, units };
    }
    throw new Error('Live e-RaktKosh publishing requires credentials from NHM / C-DAC');
  },
};

/**
 * Aadhaar eSign through a licensed eSign Service Provider (for example NSDL e-Gov or C-DAC),
 * under the IT Act 2000 Second Schedule. The live flow sends the OTP from UIDAI to the
 * Aadhaar-linked mobile and returns a signed certificate; that needs ESP credentials.
 * In mock mode the platform issues the OTP itself (shown on screen in demo mode).
 */
export const esignProvider = {
  mode: () => process.env.ESIGN_MODE ?? 'mock',
  async start(aadhaar: string) {
    if (!isValidAadhaar(aadhaar)) return { ok: false as const, reason: 'Invalid Aadhaar number (checksum failed)' };
    if ((process.env.ESIGN_MODE ?? 'mock') !== 'mock') throw new Error('Live Aadhaar eSign requires credentials from a licensed eSign Service Provider');
    return { ok: true as const, txn: `ESP-MOCK-${Date.now().toString(36)}`, last4: aadhaar.slice(-4) };
  },
};
