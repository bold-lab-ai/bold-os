## What and why
<!-- A paragraph, and the link to its card. -->

## How to try it
<!-- The steps, as whoever reviews this would do them on the preview. -->

## Preview
<!-- Read by the preview (docs/PREVIEWS.md): keep the block, fill in what applies.
pages: the pages to look at, as in the address bar after the site's address.
functions: every function this adds or changes in functions/, AND every function that uses code it
  changes, directly or through a helper. Exact names. Leave [] if it doesn't touch functions/.
extra_triggers: other database triggers the preview needs, though this doesn't change them.
migrate: the script that changes existing data, if any.
copy: yes, for a copy of the data even if this only changes pages. -->
```preview
pages: []
functions: []
extra_triggers: []
migrate: none
copy: no
```

## What it sends
<!-- Slack messages, emails, invitations, shared files: what, to whom, and where it asks first. "Nothing" if so. -->

## To deploy
<!-- The exact command, always with --only, and any migration. "Merging is enough" if it only changes pages. -->

## Checks
- [ ] `npm test` passes
- [ ] No secrets, email addresses or personal data
- [ ] It keeps to the BOLDiquette, and every automation asks first
- [ ] Tried on the preview
