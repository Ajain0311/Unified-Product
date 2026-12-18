# Security policy

Report security issues privately to the repository owner through GitHub private vulnerability reporting (if enabled), or another verified private contact channel. Do not post credentials, personal data or exploit details in public issues.

## Operator responsibilities

- Store production secrets in the deployment environment, not Git, source files, CI logs or documentation.
- Rotate previously committed database, JWT/MFA, SMS, payment, Mapbox, SSH, Firebase and hosting credentials as applicable. Invalidate sessions after signing-key rotation.
- Untracking a file does not erase it from history. Coordinate any history rewrite with contributors and invalidate old credentials first.
- Use the explicit bootstrap command for a fresh admin role only. Never use default/test passwords or OTPs in production.
- Configure exact browser origins under `AppSettings__CorsAllowedOrigins__0`, `__1`, etc.; never use a wildcard with credentials.
- Require reviewed PRs and successful checks on main, prevent force-pushes and require approval for the production GitHub environment.
- Verify the pinned SSH host key independently before setting `VM_KNOWN_HOSTS`.
