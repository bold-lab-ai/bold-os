# Sign in to the Problem Bank with BOLD Keycloak

The Problem Bank can require a current BOLD Keycloak session. The rest of BOLD OS keeps its existing sign-in. Guest email verification belongs to Arena. It gives no access to BOLD OS.

## For members

1. Open [Research → Problem Bank](https://bold-lab-ai.github.io/bold-os/problems.html).
2. On your first visit, select **Sign in with Slack** to open your existing BOLD OS account. Select **Link BOLD Keycloak** and confirm. Use the same verified email in both services.
3. On later visits, select **Sign in with BOLD Keycloak**. Return to the same problem or draft. Your Firebase user ID, projects, history and approval rights stay with your original account.

Members need a current entry on the BOLD Slack roster and one of the BOLD OS groups `internal`, `staff` or `exec`. Existing page permissions and approval rules still apply. A session grants access for up to 12 hours. If it expires, reload the page and sign in again. If the email or group is wrong, ask a BOLD OS administrator to check the account.

## What Edu needs to supply

1. Confirm the issuer URL for the current internal realm. On 16 December 2026, discovery at the old Sofya address [bold-internal](https://keycloak.bold-lab.ai/realms/bold-internal/.well-known/openid-configuration) returned HTTP 404 with “Realm does not exist”. Check that the active discovery document returns HTTP 200 and its issuer matches the configured URL.
2. Create a dedicated confidential OpenID Connect client for BOLD OS. Enable the authorization code flow and restrict access to BOLD members. Set exactly this valid redirect URI.

   `https://bold-lab-ai.github.io/__/auth/handler`

   The lab hosts the Firebase sign-in helper at this address. Keep Firebase Hosting off. Arena has its own client and redirect URI.
3. Include `openid`, `profile` and `email`. Supply a stable subject, email and the boolean `email_verified` after verification. Use the address on the BOLD OS account. Membership and administrator rights come from BOLD OS.
4. Give the Firebase operator the issuer and client ID. Enter the client secret directly in the provider settings or use the lab's secret manager. Edu can do this setup without granting the operator realm administrator rights.

## Firebase operator

The switch is off when `settings/problemBankAuth` is absent. Keep it off during setup. Use an isolated test project first.

1. In Firebase project `bold-d7ff2`, confirm Authentication with Identity Platform is active. Under **Authentication → Sign-in method**, configure the [OpenID Connect provider](https://firebase.google.com/docs/auth/web/openid-connect) with ID `oidc.keycloak`. Use the authorization code flow, verified issuer and dedicated client. Keep the provider disabled until the sign-in check is deployed.
2. Keep the existing Slack signup check. Confirm there is no other [before sign-in hook](https://firebase.google.com/docs/functions/auth-blocking-events). If one exists, integrate its checks into the same handler before deployment. The new hook checks only Keycloak sign-ins and account links.
3. Deploy the reviewed functions and rules before releasing the pages. Keep the Arena connection flag set if it is already active. See [Arena setup](BENCHMARK_REGISTRY.md#enable-the-arena-connection). Use a targeted deployment from the reviewed checkout.

   ```sh
   npx firebase deploy --project bold-d7ff2 --only functions:verifyBankSignIn,functions:problemBankAccess,functions:benchmarkRegistry,functions:problemInterview,functions:problemTrial,functions:projectInterview,functions:researchMap,functions:contentGraph,functions:contentBalance,functions:boldApi,firestore:rules
   ```

4. In **Authentication → Settings → Blocking functions**, confirm that `onlySlackSignUps` handles account creation and `verifyBankSignIn` handles sign-in. Enable `oidc.keycloak`. Publish the reviewed pages. Pull request previews cannot link production identities.
5. Confirm that the Arena bridge can receive signed requests with the top-level field `auth_provider` set to `keycloak`. The server adds this field after checking the active provider, subject, email, Slack ID, expiry, roster and group on every protected call.
6. Complete any pending legacy Lite registration first. After activation, personal tokens, agent API tokens, legacy Lite handoffs and Slack-only sessions cannot access the Problem Bank. This includes registration and project forms that use the bank. A member can sign in to the bank first, then return to the project form.
7. With a Firebase operator present, set the boolean field `requireKeycloak` in Firestore document `settings/problemBankAuth` to `true`. Coordinate activation with the Arena operator. Check a first link and a returning sign-in in private desktop and phone windows. Open a saved draft and a published verifier. Confirm that Slack alone cannot read either and that a lower group cannot sign in to the bank.

For rollback, set `requireKeycloak` to `false` to restore the previous BOLD OS access policy. Arena still requires Keycloak if the Arena operator enabled that policy. Disable the OIDC provider before removing its sign-in check. Unregister a blocking function in Firebase before deleting it.

## Local checks

Run `npm test` and `npm run build`. Start a fresh demo with `npm start`. In another terminal run the following checks against that demo only.

```sh
export GCLOUD_PROJECT=demo-bold-os
export FIRESTORE_EMULATOR_HOST=127.0.0.1:8080
export FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
export FUNCTIONS_EMULATOR_HOST=127.0.0.1:5001
node tests/problem-drafts.emulator.cjs
node tests/problem-bank-auth.emulator.cjs
```

The emulators test local identities, user ID continuity, account linking, session and group checks, protected drafts and graph data. The live issuer, consent screen and return redirect need a separate check after provider setup.
