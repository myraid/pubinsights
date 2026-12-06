# Staging

Every PR is deployed to staging and checked there before it merges to `main`
(`main` auto-deploys production to publisherinsights.io).

| | Production | Staging |
|---|---|---|
| Firebase project | `publisherinsights-9d8a3` | `publisherinsights-staging` |
| App Hosting backend | `pubinsights` (GitHub, from `main`) | `pubinsights-staging` (deployed from local source) |
| URL | https://publisherinsights.io | https://pubinsights-staging--publisherinsights-staging.us-east4.hosted.app |
| Stripe | live mode | test mode (card `4242 4242 4242 4242`) |

Staging has its own Firestore, Auth and Secret Manager, so nothing done there
touches production data.

## Deploy a PR to staging

From a checkout of the PR branch (a worktree is fine):

```bash
P=publisherinsights-staging
npx -y firebase-tools@latest deploy --only firestore:indexes --config firebase.staging.json -P $P
npx -y firebase-tools@latest deploy --only firestore:rules   --config firebase.staging.json -P $P
npx -y firebase-tools@latest deploy --only apphosting        --config firebase.staging.json -P $P
```

Use the full project id: a PR branched before this file existed has no
`staging` alias in its `.firebaserc`, and older branches need
`firebase.staging.json` copied in.

Indexes go before rules and the app, so new queries never run without their index.

## Secrets

`apphosting.yaml` names the same secrets for both environments; staging holds
its own values. Set one in your own terminal (the prompt hides input, and it
does not work through a non-interactive shell), answering **Production**:

```bash
npx -y firebase-tools@latest apphosting:secrets:set NAME -P publisherinsights-staging
npx -y firebase-tools@latest apphosting:secrets:grantaccess NAME --backend pubinsights-staging --location us-east4 -P publisherinsights-staging
```

A new secret value takes effect on the next deploy.

## Notes

- `apphosting.staging.yaml` caps staging at 2 instances. It applies only when the
  backend's environment name is `staging` (App Hosting → pubinsights-staging →
  Settings → Environment).
- Google sign-in needs the staging URL in Authentication → Settings → Authorized domains.
- The Stripe test-mode webhook points at `/api/webhooks/stripe` on the staging URL.
