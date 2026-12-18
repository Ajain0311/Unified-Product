# Zupify — Pending fixes and verification

Only unresolved work is tracked here; historical handoffs and completed tasks are in Git history.

| Priority | Item | Next step |
| --- | --- | --- |
| Critical | Previously tracked infrastructure credentials | Rotate all exposed credentials; revoke old tokens/keys; coordinate history cleanup. |
| Critical | Existing seeded admin accounts | Rotate credentials, revoke active sessions and confirm MFA. |
| High | Payment provider readiness | Configure Razorpay live keys and signed webhooks through the provider dashboard; verify payments in staging. |
| High | Production deployment | Set protected environment secrets; test deploy, health failure and rollback on a staging VM first. |
| High | Staging environment | Replace invalid EAS placeholders with real isolated staging URLs and verify release profiles. |
| High | QA | Run backend build/tests, typecheck, lint and device smoke tests; record actual failures. |
| High | App homepage | Resolve header arrangement, saved address selection and homepage logo separately. |
| Medium | Play release | Verify package ID, signing, permissions and device UAT before submitting the AAB. |

Payment credentials must be supplied outside version control: `PAYMENT_KEY=<PAYMENT_KEY>` and `PAYMENT_SECRET=<PAYMENT_SECRET>`.
