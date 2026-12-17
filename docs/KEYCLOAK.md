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

1. Settings › Sign-in › Keycloak: *Keep everyone's accounts there*. Then *Create … BOLD.OS native logins*, for everyone's account.
2. A few people sign in with the BOLD.OS native login, on a computer and a phone. Check that it's the same account (their projects, votes and private conversations), and that someone who hasn't joined is refused.

Who approves someone joining BOLD is its own setting on the same page, whichever way people sign in.

## 5. The gate, on Keycloak

Only once everyone's account is made: until then it would keep new people out of the chat and the wiki.

1. *Authentication* › *Flows* › create a basic flow `bold-approved-only`, with one step, *Deny access*, Required; its message: "Ask to join BOLD first."
2. *Identity providers* › slack › *First login flow*: `bold-approved-only`. A provider added later (Google, GitHub) takes the same one: then it only works for accounts already linked to it.

Accounts that were on Keycloak before stay. Look through *Users* for any that shouldn't be there.

## Signing in without Slack

People add a passkey (fingerprint or face) or a password to their BOLD.OS native login, and sign in with their email. Only BOLD.OS's sign-in changes: the chat, the wiki and the other apps keep theirs, and open by themselves for someone already signed in. Tried on a local Keycloak 26.1 with these settings.

### On Keycloak, realm `bold`

1. **Realm settings › Login**: *Login with email* on. Leave *User registration* and *Duplicate emails* off.
2. **Realm settings › Security defenses › Brute force detection**: *Lockout temporarily*; max login failures 10, wait increment 1 minute, max wait 5 minutes. The lock also stops that person's Slack button on Keycloak, so keep it short.
3. **Authentication › Policies › Password policy**: *Minimum length* 12, *Not username*, *Not email*.
4. **Authentication › Policies › Webauthn passwordless policy**: *Relying party entity name* `BOLD`, *Require discoverable credential* Yes, *User verification requirement* Required. Leave *Relying party ID* empty.
5. **Authentication › Flows › Create flow**: name `bold-login`, type *Basic flow*. Build this, each with its requirement:

   ```
   Cookie                                   Alternative
   Identity Provider Redirector             Alternative
   bold-login forms        (sub-flow)       Alternative
     Username Form                          Required
     bold-login credential (sub-flow)       Required
       WebAuthn Passwordless Authenticator  Alternative
       Password Form                        Alternative
   ```

   *Add execution* and *Add sub-flow* (type *Generic*) make the top three rows; the + on a sub-flow's row adds inside it. New rows start Disabled: set each one.
6. **Clients › bold-os › Settings › Valid redirect URIs**: add `https://os.bold-lab.ai/native.html`, where Keycloak brings people back after setting up.
7. **Clients › bold-os › Advanced › Authentication flow overrides**: *Browser flow* `bold-login`. Not the realm's own browser flow: the other apps follow that.
8. Press *Sign in with BOLD.OS native* in a private window. It should ask for an email, with Slack below. If it doesn't, the realm's theme hides it: **Clients › bold-os › Settings › Login theme** `keycloak.v2`.

Forgotten passwords: the sign-in page's *Forgot your BOLD.OS native password?* goes through Slack to choose a new one. Once the realm can send email (**Realm settings › Email**), turn on *Forgot password* (**Login**).

### On BOLD.OS

1. Deploy `signIn` and `nativeLogin`, then the site.
2. Settings › Sign-in › Sign in with: tick *Native*. Everyone's profile settings then have *Signing in*, to add or change a password and a passkey.
3. A few people open `native.html`: choose a password, add a passkey, sign out, and sign in with each. On a computer and a phone.
4. The same page, *Ask everyone*, with the day it's needed from. Whoever has no password is taken to `native.html` as they next open BOLD.OS, and can put it off a day at a time until then. Nobody is signed out or messaged. If Keycloak can't be reached, nobody is sent or kept there.

Keycloak asks first for whichever is first on their list; `nativeLogin` puts the password first, when `native.html` is opened. A passkey is then under *Try another way*. Don't give people temporary passwords on Keycloak: it then stops them at "change your password" in every app, signing in with Slack included.

### Back

Clear the *Browser flow* override on `bold-os`, and untick it on BOLD.OS. Slack sign-in isn't touched by any of this.

## Going back

Settings › Sign-in: untick *Native*, with *Slack* ticked. At once: everyone signs in with Slack, to the same accounts. To stop keeping the accounts on Keycloak too, untick *Keep everyone's accounts there*, and set slack's *First login flow* back to *first broker login*, or new people can't reach the chat and the wiki.

Unticking a way takes its button off the sign-in page. To refuse it altogether, turn its provider off in Firebase. Before turning `oidc.slack` off there, check that sign-ins with Keycloak still carry the Slack identity (`firebase.identities`), since the rules check it; don't delete it.
