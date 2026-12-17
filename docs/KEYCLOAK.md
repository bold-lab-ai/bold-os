# BOLD's single login: switching it on, and back

How it works: "BOLD's single login" in [REFERENCE.md](REFERENCE.md). Do the steps in this order: nothing changes for anyone until step 4.

## 1. Keycloak, realm `bold`

1. **Client `bold-os-sync`**, which BOLD.OS uses to make accounts: client authentication on, *service account roles* only (no standard flow, no direct access grants). Under *Service account roles*, assign `realm-management` › `manage-users`, and nothing else.
2. **Client `bold-os`**, which people sign in with: client authentication on, *standard flow* only. Valid redirect URIs: `https://os.bold-lab.ai/__/auth/handler`, `https://bold-lab-ai.github.io/__/auth/handler`, and `https://bold-d7ff2.firebaseapp.com/__/auth/handler` (local previews).
3. **Slack provider** (*Identity providers* › slack): *Sync mode* Import. On Force, each sign-in puts back their Slack email over the one they use on BOLD.OS.

## 2. Firebase, project `bold-d7ff2`

*Authentication* › *Sign-in method* › add an OpenID Connect provider: name `keycloak` (its ID must be `oidc.keycloak`), code flow, client ID `bold-os` and its secret, issuer `https://keycloak.bold-lab.ai/realms/bold`.

## 3. BOLD.OS

1. Deploy the rules (`settings/signIn`) and the functions `signIn`, `loginMember`, `loginPerson`, `retryLogins`, `signOut`, `decideJoinRequest`, `onlySlackSignUps`, `myRequests`, `projectWork`, `agentAction` and `boldApi`; then the site.
2. Settings › Sign-in › Keycloak › Connect: `https://keycloak.bold-lab.ai/realms/bold`, `bold-os-sync` and its secret.

## 4. Trying it

1. Settings › Sign-in: *Slack, and the BOLD login to try*. Then *Create … BOLD logins*, for everyone's account.
2. A few people sign in with the BOLD login, on a computer and a phone. Check that it's the same account (their projects, votes and private conversations), and that someone who hasn't joined is refused.

Who approves someone joining BOLD is its own setting on the same page, whichever way people sign in.

## 5. The gate, on Keycloak

Only once everyone's account is made: until then it would keep new people out of the chat and the wiki.

1. *Authentication* › *Flows* › create a basic flow `bold-approved-only`, with one step, *Deny access*, Required; its message: "Ask to join BOLD first."
2. *Identity providers* › slack › *First login flow*: `bold-approved-only`. A provider added later (Google, GitHub) takes the same one: then it only works for accounts already linked to it.

Accounts that were on Keycloak before stay. Look through *Users* for any that shouldn't be there.

## 6. The main login

Settings › Sign-in: *The BOLD login*. Slack stays below it.

## Going back

Settings › Sign-in: *Slack*. At once: everyone signs in with Slack, to the same accounts. On Keycloak, set slack's *First login flow* back to *first broker login*, or new people can't reach the chat and the wiki.

Retiring Slack sign-in is separate, and isn't built: turn `oidc.slack` off in Firebase rather than deleting it, after checking that sign-ins with Keycloak still carry the Slack identity (`firebase.identities`), since the rules check it.
