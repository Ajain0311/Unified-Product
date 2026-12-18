# Zupify production deployment

Deploy the API using the manual GitHub Actions workflow from main. No ordinary push triggers production deployment.

## Prerequisites

- Provision a Linux VM with Docker, Git, curl and an existing checkout at `/opt/zupify/Unified-Product`.
- Configure a restricted privileged deployment operator and independently verify the server host public key.
- Store `VM_HOST`, `VM_USER`, `VM_SSH_KEY`, and `VM_KNOWN_HOSTS` as secrets in the protected GitHub production environment.
- Provide `/etc/zupify/backend.env` with persistent database credentials, JWT/MFA keys, real SMS and Razorpay credentials, exact allowed CORS origins and production provider configuration. Never commit the file.
- If using FCM, provision the service account at `/etc/zupify/firebase-service-account.json` outside Git. Allow the non-root container user to read it without exposing it publicly.
- Configure any required persistent storage for uploads and backups independently of containers.

## Workflow actions

- **deploy**: builds the selected full commit SHA reachable from main (defaults to the workflow commit). The candidate must pass its health probe before the old container is removed.
- **rollback**: selects an existing SHA-tagged image or, if no tag is supplied, the previous image ID. It uses the current operator-managed environment.
- **status**: shows container state and checks the local API health endpoint.
- **list**: lists available API release images.

The API serves `/health` and `/api/health` on the container's configured port, with a database connectivity check. A failed candidate is removed and the previous container is restored. Database schema changes may require an independent rollback or restore plan; container rollback alone cannot reverse migrations.

For an interrupted deployment, inspect the retained rollback container before retrying. Test the workflow in an isolated staging environment before the first live deployment.
