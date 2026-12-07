# Rolling session policy

Applied to Reed's existing development Clerk instance used by `https://reed-web.vercel.app/` on October 14, 2026.

- Inactivity timeout enabled: 2,592,000 seconds, or 30 days.
- Maximum lifetime disabled; active sessions can continue beyond 30 days through Clerk's normal token refresh.
- Access-token lifetime preserved at 60 seconds, including the Convex audience claim.
- Multi-session setting preserved.

The Clerk configuration schema and dry run validated the change. A fresh configuration pull confirmed every requested value after applying it. Existing account sessions still report their original seven-day `expire_at`; no sessions were revoked. This check verified configuration and existing-session metadata, not a new browser sign-in or a 30-day elapsed-time test.

`before.json` records the prior policy. `rolling-30-days.json` is the narrow patch applied, and `verified-after.json` records the read-back result. No application deployment, commit or push was needed.
