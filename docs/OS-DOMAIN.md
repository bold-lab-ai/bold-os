# Moving BOLD.OS to os.bold-lab.ai

Keep GitHub Pages and the existing Firebase project. The Pages build adds the same
[self-hosted helper](https://firebase.google.com/docs/auth/web/redirect-best-practices#option-4)
as the organisation site. On `https://os.bold-lab.ai`, the client uses that host's
`/__/auth/` for Slack sign-in and for linking Google and GitHub. The old GitHub URL
keeps using the organisation site's helper. Existing server-generated links still
point to GitHub Pages until redirects are verified.

## Before switching hosts

1. Verify only `os.bold-lab.ai` for the `bold-lab-ai` organisation in GitHub Pages.
   Keep the verification TXT record in place. Leave the main website alone.
2. Add `https://os.bold-lab.ai/__/auth/handler` to the Slack app's redirect URLs and
   the GitHub OAuth app's callbacks. Keep `https://bold-lab-ai.github.io/__/auth/handler`
   and the other existing entries throughout the move.
3. Have the Firebase project owner complete the checklist below. Get a review, merge
   and wait for the Pages deployment. The old address can keep serving this build.
4. Check [the staged handler](https://bold-lab-ai.github.io/bold-os/__/auth/handler),
   `iframe`, their scripts and `/bold-os/__/firebase/init.json` on the deployed site.
   Check the original sign-in still works in private desktop and phone windows.
   Save any local drafts before switching. Browser sessions, unsaved drafts and
   notification permissions belong to the original site.

## Firebase project owner

- In [Authentication settings](https://console.firebase.google.com/project/bold-d7ff2/authentication/settings),
  confirm `os.bold-lab.ai` is authorised. The parent `bold-lab.ai` is already listed.
  Add the specific host if needed. Keep the GitHub domain.
- In [Google Auth Platform](https://console.cloud.google.com/auth/clients?project=bold-d7ff2),
  open the web client used by Firebase Authentication's Google provider.
  Add `https://os.bold-lab.ai/__/auth/handler` to **Authorised redirect URIs** if
  missing. Keep the old URI. If prompted, check the parent domain in Branding.
- From the reviewed revision in the repo root, with Node 22 and Firebase CLI,
  deploy only the two Drive upload functions. The predeploy step copies their shared
  files. No database, rules or Hosting changes are needed. Never enable Firebase
  Hosting here or run a full deploy.

  ```sh
  npm ci --prefix functions
  firebase deploy --project bold-d7ff2 --only functions:presentationFile,functions:markdownImage
  ```

## Switch and check

1. Schedule the switch when sign-in can be checked immediately. DNS and certificate
   issuance can take time. In [this repo's Pages settings](https://github.com/bold-lab-ai/bold-os/settings/pages),
   set the custom domain to `os.bold-lab.ai`. Then add just the GoDaddy CNAME
   `os` → `bold-lab-ai.github.io` (no path), following
   [GitHub's order](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site).
2. Check DNS and the certificate, enable **Enforce HTTPS** and use only HTTPS for
   sign-in. Check the root, `/__/auth/handler`, `/__/auth/iframe`, helper scripts,
   and `/__/firebase/init.json` (project `bold-d7ff2`, auth domain `os.bold-lab.ai`).
3. Follow a saved project link, including its query and hash, from the old address.
   Check that the old `/bold-os/` prefix drops out. Rebuild open previews against
   updated main so they use the new helper. Check a `/pr-<number>/` deep link.
4. Test Slack sign-in in private windows on desktop and phone. Check profile linking
   with Google and GitHub, a presentation and a Markdown image with test data.
   Keep the old callbacks for rollback.
5. Desktop notifications: a browser that had them on stays registered from the old
   address. Anyone who turns them on again here should also remove the old entry in
   the list of devices on their profile, or each notification arrives twice.

## Rollback and maintenance

If the new site fails, remove the `os` CNAME and clear the custom domain in this
repo's Pages settings. Keep the TXT record, old callbacks and organisation helper.
Confirm the original Pages URL, sign-in and uploads work. The client and functions
support both origins, so they can stay deployed.

When updating Firebase, refresh the helper in `bold-lab-ai/bold-lab-ai.github.io`
as described in [REFERENCE.md](REFERENCE.md), update the pinned commit in
`.github/workflows/pages.yml`, and retest both hostnames. To check the production
artifact locally, run `npm run build` and
`node scripts/stage-auth.mjs <path-to-pinned-helper-repo> _site` from this repo.
