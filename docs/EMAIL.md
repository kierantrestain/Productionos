# Transactional email

Bang On OS sends invitations, password resets, email verification, scheduled reports, form-response and
automation notifications. Email is **off until configured**; until then every message is recorded with the
status "not configured" (Settings → Integrations & status), and in-app notifications still work.

| Variable | Value |
|---|---|
| `MAIL_PROVIDER` | `resend` (the supported provider) |
| `MAIL_API_KEY` | The provider API key (store as a secret) |
| `MAIL_FROM` | Sender, e.g. `Bang On OS <no-reply@yourdomain.com>` (the domain must be verified with the provider) |
| `ENABLE_REAL_EMAIL` | `true` to actually send |
| `NEXT_PUBLIC_APP_URL` | Public URL used in links inside emails |

For the catalogue-wide email setup, use one verified sending domain and one API key per environment, set the
variables on the Vercel project (Production and, if wanted, Preview) or in `.env` for self-hosted installs,
then redeploy. Messages carry an idempotency key, so retries never send twice. Development installs can set
`MAIL_DEV_MAILBOX=true` to keep message bodies in the database for inspection instead.
