# Programme refresh and verified profiles: implementation status

Branch: `feature/programme-refresh-verified-profiles`  
Owner decisions: D1–D5 and D7–D10 use the recommended defaults. D6 keeps the verified claim visible and quarantines a competing new claim.

## Implemented

- Shared protocol models for programme provenance, paper selections, claim revisions, verification, preferences and consent.
- Programme metadata reports, known-feed catalogue, bounded safe loader, immutable snapshot repository, shared feed throttling, batch imports and a browser import console.
- Candidate grouping/search across the current programme and archives, institution facets, title search, full paper detail and index preparation before snapshot activation. A 50,000-author benchmark is present; host measurements are recorded in the implementation handoff.
- Revision-bound paper claims, private profile routes, purpose-limited staff credentials, single-use verification codes, QR/manual verifier page and dedicated staff decisions.
- Public identity, game feed and history projections gate research claims. Legacy paper prose is stripped when it has no verifiable provenance. Browser and mobile history caches do not reuse author details offline.
- Global author identities and curated links, private owner credentials scoped to server origin, explicit transfer/recovery, event-scoped loaner grants, consent/withdrawal endpoints, conflict review and gated export.
- Browser and native profile editors with explicit paper choices, booth verification and attendee preferences. The native profile includes the owner-link controls.
- Scheduled refresh settings, preview/approval, quiet-window checks, retries, rollback and event-console controls.
- Claim policy is active for new events and old events migrate to pending selection. Competing claims are rechecked before confirmation. Identity changes invalidate prior paper verification. Conflict resolution atomically withdraws the losing global entry and clears affected event claims.
- Public disclosure generation advances on claim, programme, archive and visibility-setting changes. The scoreboard drops stale cards and ignores late ceremony responses.
- Explicit archive replacement is available through the admin UI, with confirmation, and retains the archive identifier.

## Deliberately gated

- ORCID sign-in remains deferred until a real feed mapping and owner credentials are available. Normalisation/reporting does not assert ORCID-based verification.
- Research export remains disabled until the owner configures approved consent text, version and research-export enablement. Consent withdrawal is implemented independently.
- Pending claims remain hidden by default. A referee may opt an event into showing selected pending claims.

## Verification performed

- Focused tests were added and run for claims, metadata, snapshots, loader, verification/authentication, candidate search, refresh scheduling, author storage, public projections, profile flow, and programme workflow during implementation.
- Final `npm run check` passed: typecheck, browser bundle build, and all controller/server/gateway/mobile tests. The server suite reported 172 passing tests at that run, including competing-claim, owner-rebind and interrupted-transfer regressions. The later focused programme workflow run passed all 5 tests, including explicit archive replacement and the pending-claim visibility setting.
- Android `app:assembleDebug` passed using Android Studio's bundled JDK and the installed SDK.
- `git diff --check` passed, and a working-tree scan found no common private-key or hosted-token patterns.
- Docker image build and loopback `/api/try` smoke check passed; the temporary container was stopped and removed. A final live browser walkthrough of the newly added archive-replacement and disclosure-toggle controls has not been run. Physical scanner hardware is outside this feature's verification.

## Remaining before calling the phase complete

- Re-run the live browser walkthrough for the profile preferences and verifier flow; archive replacement and pending-claim visibility now have focused server acceptance tests.
- Perform a LAN phone/browser walkthrough of the new referee console controls when an event owner can exercise the real network setup.
- Keep all work uncommitted unless the owner requests a commit. ORCID sign-in and research export remain intentionally gated as described above.
