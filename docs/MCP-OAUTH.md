# Connecting MCP clients with Keycloak

BOLD.OS accepts personal tokens as before. An administrator can also enable pre-registered OAuth clients on the existing MCP endpoint. Start with one read-only client. Keycloak handles login, consent, authorization codes and refresh tokens. BOLD.OS only receives the access token.

| Setting | Value |
| --- | --- |
| MCP URL and token audience | `https://europe-west2-bold-d7ff2.cloudfunctions.net/boldApi/mcp` |
| Resource metadata | `https://europe-west2-bold-d7ff2.cloudfunctions.net/boldApi/.well-known/oauth-protected-resource/mcp` |
| Issuer | `https://keycloak.bold-lab.ai/realms/bold` |
| [Keycloak discovery](https://keycloak.bold-lab.ai/realms/bold/.well-known/openid-configuration) | The issuer’s published endpoints, keys and PKCE methods |
| Required scope | `bold.read` |
| Optional scope | `bold.write`, also subject to BOLD.OS approval |

## Set up one client

1. In the lab’s `bold` realm, create a dedicated OpenID Connect client for the integration. For ChatGPT, choose a predefined client and use the exact callback URI shown by the app builder. Require the authorization code flow with PKCE S256 and user consent. Disable implicit flow, direct grants and service accounts. Keep any confidential client secret with Keycloak and the client. BOLD.OS needs only the public client ID.
2. Assign `bold.read` as a default client scope with **Include in token scope** enabled. Explain on the consent screen that this grants access to the same material the member can read on BOLD.OS, including their private data. For a read-only pilot leave `bold.write` unassigned. If enabled later, make it optional with separate consent.
3. Set an audience mapper on the dedicated client to include the exact MCP URL above as a custom audience in access tokens. Verify the client can send the MCP URL as the OAuth `resource` on both authorization and token requests. Include verified email in the access token. Keycloak must control verification of that address. The address must match the person’s BOLD.OS Slack roster entry.
4. Check a test account using Keycloak’s client scope evaluation. The server requires an RS256 access token with `typ` set to `Bearer` in the payload, the expected issuer, audience, subject, issued-at and expiry, `azp` equal to the registered client ID, `email_verified` true, email and `bold.read` in the space-separated scope claim.
5. Set `BOLD_MCP_CLIENTS` in the deployment’s ignored `functions/.env.bold-d7ff2` file to the client ID. For multiple clients, use a comma-separated list. IDs can contain ASCII letters, digits, periods, underscores and hyphens, up to 60 characters. An empty or invalid list disables OAuth. Reserve `open-webui` for Sofya. Use a distinct client ID per integration because every session of a given client shares one decision per person.
6. Deploy all three functions below together. The profile UI ships on merge. No database migration or hosting change is needed.

```sh
npx firebase deploy --only functions:deleteMyProfile,functions:apiTokens,functions:boldApi --project bold-d7ff2
```

See the [Keycloak admin guide](https://www.keycloak.org/docs/latest/server_admin/index.html), [OpenAI client setup](https://developers.openai.com/apps-sdk/build/auth/) and [MCP authorization specification](https://modelcontextprotocol.io/specification/latest/basic/authorization). The discovery document alone cannot confirm registration, consent, audience mapping or the actual claims issued to a client.

## Verify the connection

An unauthenticated POST to the MCP URL should return 401 with a `WWW-Authenticate` challenge pointing at the resource metadata. This matters because the function sits below `/boldApi`. Use a client that follows the advertised URL. The OAuth flow should open Keycloak and request read access. Verify that a test member can list tools and read a permitted item. Check that the connection appears in **Profile → Agents** and that a token refresh keeps the same entry.

A grant is keyed by a hash of the issuer, client ID and subject. BOLD.OS checks the email on the grant, the Slack roster and the member profile. It stores neither the access token nor a refresh token. The existing per-agent rate limit, activity log and page permissions apply. The JSON endpoints and the separate Sofya chat integration retain their original credentials. The legacy Sofya issuer in `functions/keycloak.js` is separate from the new realm. Confirm its client and identity mapping before migrating any existing Sofya approvals.

Write tools require both an acting approval for this connection from another PI or admin and a token carrying `bold.write`. Reconnect with the optional scope after approval if necessary. Revoking on the profile immediately blocks subsequent requests from every session of that client in BOLD.OS. The owner may explicitly restore an access grant they revoked themselves. That restores reads for existing sessions and clears prior acting approval. An admin revocation cannot be undone by the owner. To end the upstream sessions as well, disconnect the client in Keycloak.

Deleting a profile disables its OAuth connections. The server keeps only the hashed grant ID and an `adminRevoked` flag in `deletedOAuthGrants`. After rejoining, the first connection attempt recreates a disabled entry under **Profile → Agents**. The member must explicitly restore read access. An administrator’s block takes precedence even if the member turned off the client first.

To disable OAuth, remove the client IDs from the deployment configuration and redeploy `boldApi` and `apiTokens`. Returning the same IDs to the list preserves existing grants and decisions.

## Local checks

```sh
node --test tests/keycloak.test.cjs tests/mcp-auth.test.cjs
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 GCLOUD_PROJECT=demo-bold-os node tests/mcp-auth.emulator.cjs
```

The second command needs the local Firestore demo emulator. It uses a loopback HTTP server, locally signed test tokens and a temporary demo roster entry. Neither test runs the hosted Keycloak consent flow. Hosted PR previews skip HTTP endpoints, including `boldApi`.
