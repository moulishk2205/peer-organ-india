# Security model

| Area | Control |
|---|---|
| Organisation trust | Hospitals are verified by HFR ID and THOTA licence and approved by SOTTO. Suspension revokes all of the hospital's sessions. |
| Staff identity | Invitation only. HPR verification is required for clinicians. Roles are assigned server-side. Self-registration is not possible. |
| Authentication | scrypt password hashing (N=2¹⁵); 12+ characters with mixed case and digits; lockout after 5 failures for 15 minutes; TOTP MFA (RFC 6238, ±1 step, replay-protected), mandatory in production; constant-time comparisons. |
| Citizens | Mobile OTP: 6 digits, 5-minute expiry, 5 attempts, rate-limited, stored only as a peppered hash. Aadhaar is Verhoeff-validated, then stored only as last 4 digits plus an HMAC token. |
| Sessions | Opaque random tokens; only the SHA-256 is stored. httpOnly, SameSite=Lax, Secure cookies. 30-minute idle and 12-hour absolute timeouts. Users can list and revoke their own sessions. |
| CSRF | A custom header is required on every mutation; CORS is limited to configured origins. |
| Authorisation | Permission-based RBAC (`server/src/auth/roles.ts`) plus **hospital data isolation**. Cross-hospital access requires an offer relationship or break-glass. |
| Break-glass | Time-boxed (60 min), with a reason of at least 20 characters. SOTTO and the owning hospital admin are notified, and a reviewer other than the user must review it. |
| Four-eyes rule | Organ discard, allocation override, policy activation and exchange approval go through `approvals`. Requesters cannot approve their own requests. Documents must be verified by someone other than the uploader. |
| Audit | Every state change is appended to a SHA-256 hash chain (with an advisory lock, so the chain never forks). `GET /api/audit/verify` recomputes it. The test suite proves that tampering is detected. |
| Documents | Content checked by magic bytes (PDF/PNG/JPEG only); SHA-256 fingerprint; signed verification; integrity re-checked on every download; served with `nosniff`. |
| Online signatures | Form 8 and Form 10 are signed against a frozen snapshot of the form: a SHA-256 of canonical JSON is stored with the request, and each signature records an HMAC attestation of that hash, the method (mobile OTP, Aadhaar eSign, password or authenticator), time, IP and user agent. Family links are 192-bit random tokens stored only as a hash, valid 24 hours, rate-limited, and replaced on resend. Codes are 6 digits, 10-minute expiry, 5 attempts, peppered hashes. Aadhaar eSign keeps only the last four digits. Staff can sign only their own line. The final PDF is fingerprinted like any document and still needs second-person verification. |
| Secrets at rest | AES-256-GCM for MFA seeds. Secrets come from the environment and are required in production. |
| Transport | HSTS, a strict CSP, `frame-ancestors 'none'`, Helmet defaults, HTTPS via Caddy. |
| Anti-trafficking | Automatic integrity flags on living donation; committee approval is blocked while HIGH flags are open. |
| Privacy (DPDP Act 2023) | Purpose-bound consent at e-KYC. Patients never see donor data. Partner hospitals see de-identified donor clinical data only. Public statistics suppress counts below 5. |

## Before go-live
- An independent VAPT by a CERT-In empanelled auditor, and a CERT-In incident-reporting runbook (report within 6 hours).
- Keep secrets in a managed vault; rotate `SIGNING_KEY` and `HASH_PEPPER` yearly with dual-read.
- Host in a MeitY-empanelled cloud region in India; daily encrypted backups with point-in-time recovery; tested restore.
- Replace mock ABDM, SMS and e-sign drivers with live, credentialed integrations. For statutory forms, connect a licensed eSign Service Provider (`ESIGN_MODE=live`) so family signatures carry a UIDAI-backed certificate, and consider class-3 DSC or eSign for Board members; until then online signatures are OTP- and password-attested, which a State should confirm is acceptable to its Appropriate Authority.
- Optional: WebAuthn/passkeys for staff (the session model already supports adding it).
