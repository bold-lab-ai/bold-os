# Local group meeting rota preview

The group meeting rota is in development. To rebuild its local preview from an existing snapshot, run:

```sh
npm run preview:rota
npm start
```

Open <http://localhost:8137/group-meetings-preview.html>. It shows Sam in a simulated local signed-in session. The Archive link shows past meetings. Search checks every meeting, and Show more reveals ten at a time.

`preview:rota` reuses the ignored `_site/group-meetings-preview.html` snapshot. Building and opening it make no network request; clicking an added Slides link opens the HTTPS URL entered by the user. The page uses local mock sign-in and data. Open presentation slots can be claimed, Sam's title, slides and project can be edited, and Sam can decline a slot. To try meeting setup, open `group-meetings-preview.html?view=organisers&tab=organisers`, choose **Add meeting**, select a future Monday and season, set **Presentation slots** to the number of presenters, then save. The meeting appears under **Upcoming**; its **Edit meeting** control can add slots or remove untouched open ones. These changes are saved in this browser's local storage and can be cleared with **Reset local changes**. The preview includes an Example project for trying the project selector; its link opens a local example page. Other actions do not save. Sam's slot is identified in the snapshot so the swap icon opens its request form for review; submission is disabled. To build from a separately saved export, run `npm run build && node scripts/build-rota-preview.mjs path/to/export.json`. On a fresh checkout, a saved export is needed because `_site/` is ignored. The branch does not import data into the live BOLD.OS database, deploy functions or rules, or send Slack messages.

Portraits are not in the repository (the site is public). `node scripts/download-rota-preview-photos.mjs` fetches the ones the snapshot names into the ignored `_site/assets/img/rota-profiles/`, and the preview uses them from there. Four names in the saved preview have no portrait: Ravi Hammond, Andrei Vascan, Thomas Linder and Zehuan Sheng; they show initials. The live page uses only the shared `profilePhotos/{slackId}` portrait for a verified presenter, then initials if it is missing or unavailable. The rota no longer reads or edits a separate portrait fallback.

For the event-series port, create one hidden weekly editions series through the ordinary Events form, without a recurring Google Calendar invitation. Keep it hidden and empty. During the separately authorised release, the maintainer checks its ID, cadence (`{ every: 1, unit: 'week' }`), `inviteGroup: 'none'`, organisers and absence of editions, then attaches the custom page with a one-time update of that `eventSeries/{id}` document: `page: 'group-meetings.html'` and `proposals: false`. This is a production write, not part of the local preview or PR. Rota meetings then become dated `events` editions; the rota page keeps the specialist slot controls. The offline preview synthesises this series and these editions from its saved snapshot; it does not create them in Firebase.

For emulator-only verification, run `npm run test:rota:local` with a local Firebase CLI and Java installed. It runs the pure tests, then starts the Firestore and Storage emulators for project `demo-test`, exercises rules and callable logic with synthetic people and mocked Slack, and shuts the emulators down. The regular `npm start` site still uses production Firebase; use the offline preview above for interface work and the emulator command for write-path testing.
