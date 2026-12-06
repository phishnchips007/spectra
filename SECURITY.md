# Security

Spectra has two deployments with different exposure:

- **The public site** (GitHub Pages) is static files. It replays recorded investigations and has no server, no API, no accounts, and no forms.
- **The live demo** (API on the owner's machine, cluster on EKS) runs only during a work session. The API listens on localhost, every action that spends money or changes the cluster requires the owner passcode, and the cluster is destroyed afterward.

## Checklist

| Check | Status | How |
|---|---|---|
| Force HTTPS | Yes | GitHub Pages serves the site over HTTPS only, with HTTPS enforcement turned on. The live API is never exposed to a network; it binds to localhost and is reached directly on the owner's machine. |
| Password hashing | Not applicable | There are no user accounts or stored passwords. The single owner passcode lives in an environment variable, is never written to disk by Spectra, and is checked with a constant-time comparison (`hmac.compare_digest`). |
| Bot protection | Not applicable | The public site has no forms or inputs that reach a server. The live API rejects every state-changing request without the passcode, a 96-bit random value, which makes guessing infeasible. |
| Session expiration | Yes | There are no server sessions or long-lived tokens. The browser keeps the passcode in `sessionStorage`, which is cleared when the tab closes. Kubernetes tokens for the reader and remediator identities expire after 8 hours. GitHub Actions gets short-lived AWS credentials through OIDC; no AWS keys are stored in GitHub. |
| CSRF protection | Yes | The API uses no cookies and allows no cross-origin requests. Authentication travels in a custom header (`X-Spectra-Passcode`), which a cross-site page cannot attach. |
| Password reset links | Not applicable | There are no accounts and no reset flow. |
| Limited keys and identities | Yes | Diagnosis runs as `spectra-reader` (read-only, one namespace, no secrets). Fixes run as `spectra-remediator` (patch deployments in one namespace, nothing else). Postgres access uses a role with only `pg_monitor` and read access to one table. The GitHub Actions role can only push images to one ECR repository. |
| No sensitive data in logs | Yes | Evidence is scrubbed before it reaches the model, the event log, or a replay: passwords, tokens, API keys, connection-string credentials, email addresses, and AWS registry addresses (which contain the account ID). Model prompts are stored only as a hash and length. Kubernetes secrets appear only as references, never values. |
| Billing alerts | Yes | An AWS budget alarm emails at 50% of $20 actual spend and at 100% forecast. Each investigation has a hard cost budget ($0.50) in code, only one investigation or fix runs at a time, and the cluster is destroyed after each session. |
| Backups | Yes, where data matters | Code, fixtures, and recorded replays live in git and on GitHub. The demo database is synthetic and recreated with each cluster by design. The Terraform state for the long-lived resources is kept locally; if lost, those three resources can be re-imported. |

## Recommendations for anyone running it

- Use an OpenAI project key with a monthly spending limit set in the OpenAI dashboard.
- Keep the API on localhost. If it is ever exposed, put it behind HTTPS and add authentication to the read endpoints, which currently serve scrubbed investigation history without the passcode.
- Keep `SPECTRA_REMEDIATION_ENABLED` unset everywhere except a disposable demo environment.

## Reporting a problem

Open a GitHub issue, or for anything sensitive, contact the repository owner through GitHub.
