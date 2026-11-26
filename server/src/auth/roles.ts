/**
 * Role-based access control. Roles are assigned server-side only (by a hospital admin via
 * invitation, or by the state authority). A user can never pick their own role.
 */
export const ROLES = {
  SYSTEM_ADMIN: 'Platform administrator (state IT cell)',
  SOTTO_OFFICER: 'State Organ & Tissue Transplant Organisation officer',
  HOSPITAL_ADMIN: 'Hospital administrator / Medical Superintendent',
  TRANSPLANT_COORDINATOR: 'Transplant coordinator',
  TRANSPLANT_SURGEON: 'Transplant surgeon / physician',
  ICU_PHYSICIAN: 'ICU physician / intensivist',
  BRAIN_DEATH_BOARD: 'Brain-stem death certification board member',
  HLA_LAB: 'HLA / immunology laboratory',
  AUTH_COMMITTEE: 'Authorisation Committee member',
  LOGISTICS: 'Logistics / transport / police liaison',
  BLOOD_BANK_OFFICER: 'Blood centre medical officer / technician',
  CITIZEN: 'Citizen (pledger / patient)',
} as const;
export type Role = keyof typeof ROLES;

/** Fine-grained permissions; routes check permissions, never raw roles. */
export const PERMISSIONS = {
  'org.approve': ['SOTTO_OFFICER', 'SYSTEM_ADMIN'],
  'org.manage_own': ['HOSPITAL_ADMIN'],
  'staff.invite': ['HOSPITAL_ADMIN', 'SOTTO_OFFICER', 'SYSTEM_ADMIN'],
  'recipient.read': ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'HOSPITAL_ADMIN', 'SOTTO_OFFICER', 'HLA_LAB'],
  'recipient.write': ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON'],
  'donor.create': ['ICU_PHYSICIAN', 'TRANSPLANT_COORDINATOR'],
  'donor.read': ['ICU_PHYSICIAN', 'TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'HOSPITAL_ADMIN', 'SOTTO_OFFICER', 'BRAIN_DEATH_BOARD', 'HLA_LAB', 'LOGISTICS'],
  'donor.write': ['ICU_PHYSICIAN', 'TRANSPLANT_COORDINATOR'],
  'braindeath.record': ['BRAIN_DEATH_BOARD'],
  'consent.record': ['TRANSPLANT_COORDINATOR'],
  'lab.record': ['HLA_LAB', 'TRANSPLANT_COORDINATOR'],
  'allocation.run': ['TRANSPLANT_COORDINATOR', 'SOTTO_OFFICER'],
  'allocation.override': ['SOTTO_OFFICER'],
  'offer.respond': ['TRANSPLANT_SURGEON', 'TRANSPLANT_COORDINATOR'],
  'crossmatch.record': ['HLA_LAB'],
  'logistics.manage': ['LOGISTICS', 'TRANSPLANT_COORDINATOR', 'SOTTO_OFFICER'],
  'custody.scan': ['LOGISTICS', 'TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON'],
  'document.upload': ['TRANSPLANT_COORDINATOR', 'ICU_PHYSICIAN', 'BRAIN_DEATH_BOARD', 'HLA_LAB', 'HOSPITAL_ADMIN', 'TRANSPLANT_SURGEON'],
  'document.verify': ['TRANSPLANT_COORDINATOR', 'HOSPITAL_ADMIN', 'SOTTO_OFFICER'],
  'living.manage': ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON'],
  'committee.decide': ['AUTH_COMMITTEE'],
  'exchange.run': ['SOTTO_OFFICER'],
  'policy.manage': ['SOTTO_OFFICER'],
  'audit.read': ['SOTTO_OFFICER', 'SYSTEM_ADMIN', 'HOSPITAL_ADMIN'],
  'analytics.read': ['SOTTO_OFFICER', 'HOSPITAL_ADMIN', 'SYSTEM_ADMIN'],
  'flags.review': ['SOTTO_OFFICER'],
  'breakglass.review': ['SOTTO_OFFICER', 'HOSPITAL_ADMIN'],
  'letters.moderate': ['TRANSPLANT_COORDINATOR', 'SOTTO_OFFICER'],
  'outcome.record': ['TRANSPLANT_SURGEON', 'TRANSPLANT_COORDINATOR'],
  'ai.use': ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'SOTTO_OFFICER', 'HLA_LAB'],
  'device.manage': ['HOSPITAL_ADMIN', 'LOGISTICS'],
  'citizen.records': ['SOTTO_OFFICER', 'SYSTEM_ADMIN'],
  'blood.bank': ['BLOOD_BANK_OFFICER'],
  'blood.request': ['TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'ICU_PHYSICIAN', 'HOSPITAL_ADMIN'],
  'blood.read': ['SOTTO_OFFICER', 'SYSTEM_ADMIN', 'BLOOD_BANK_OFFICER'],
  'blood.haemovigilance': ['BLOOD_BANK_OFFICER', 'TRANSPLANT_COORDINATOR', 'TRANSPLANT_SURGEON', 'ICU_PHYSICIAN', 'HOSPITAL_ADMIN'],
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;

export function can(roles: readonly string[], perm: Permission): boolean {
  const allowed = PERMISSIONS[perm] as readonly string[];
  return roles.some((r) => allowed.includes(r));
}

/** Roles that can see data across all hospitals in the state. */
export const STATE_WIDE_ROLES: Role[] = ['SOTTO_OFFICER', 'SYSTEM_ADMIN'];
