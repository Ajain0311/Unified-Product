# Zupify — Roadmap

This file records upcoming work, not a gate on development. Closed historical tasks live in Git history.

## Next release

- Verify food, rides, marketplace, hotels and water delivery end to end on a staging environment.
- Verify push delivery on physical Android devices, including background ride requests.
- Validate both themes and compact mobile layouts.
- Confirm Razorpay live webhook configuration, signatures and settlement reconciliation.
- Validate admin onboarding and role-revocation behavior.
- Confirm staging and production releases are isolated and complete Google Play UAT.

## Infrastructure

- Rotate historically committed secrets and remove them from Git history where appropriate.
- Configure protected production deployment, pinned VM host key and staged rollback drill.
- Confirm persistent database backups and restore procedures.
- Resolve any open verification failures in [PENDING_FIXES.md](PENDING_FIXES.md).
