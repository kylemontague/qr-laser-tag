# Programme refresh and verified profiles: implementation plan

**Status:** Implementation authorised on 4 December 2026. The owner approved D1–D5 and D7–D10. For D6, keep the verified claim visible and quarantine the new competing claim.

**Prepared:** 4 December 2026. **Code baseline:** `7695b9e`.

**Requirements:** [QR Laser Tag implementation plan for programme refresh and verified player profiles](<QR Laser Tag implementation plan for programme refresh and verified player profi.md>), dated 3 December 2026.

This plan maps the requirements to the current code. It adds the data contracts, migration steps, security boundaries and task dependencies that coding agents need. It does not replace the requirements document. Proposed changes to those requirements are marked for review.

## 1. Recommended delivery

Deliver the main capabilities in this order:

1. Agree the shared models and the decisions in section 3.
2. Build programme provenance and batch import (WP1).
3. Enforce claim verification and deliver booth verification (WP4, Method 1).
4. Deliver candidate search and explicit paper selection (WP3).
5. Deliver persistent author identities, curated links and consent controls (WP5).
6. Enable safe scheduled refresh and rollback (WP2).
7. Add ORCID sign-in only after a real supported feed supplies ORCID iDs.

The domain code for several steps can run in parallel. Integration must follow the dependencies in section 8. The scheduler can be developed before step 6. It must stay disabled until claim reconciliation and safe publication are tested.

Keep the existing JSON storage and server ticker. Add focused services around them. Do not replace the game engine, introduce accounts for players, or add a separate cron service.

## 2. What the code already does

| Area | Existing implementation | Gap that affects this work |
| --- | --- | --- |
| Programme parsing | `packages/server/src/proceedings/programme.ts` | It drops person `importedId`, person source, licence, raw slot types and session types. It has no ORCID or import diagnostics. Lost fields cannot be recovered from existing normalised files. |
| Programme import | `http.ts`: programme routes, `importInto`, `fetchProgramme` | It fetches a full programme on each refresh. The loader is private to the route module. It has no shared feed throttle or change result. |
| Archive storage | `events.ts`: `addArchive` | A duplicate venue/year replaces the existing archive. WP1 requires a skip result. This is a behaviour change. |
| Persistence | `events.ts`: `importProgramme`, `save`, constructor | Programme data is written separately from debounced event metadata. A file write is atomic. A programme and its revision metadata are not one transaction. |
| Search | `searchPeople`, `GET /api/events/:id/people` | Search truncates before global ranking. It cannot give complete institution facets. It selects whole people rather than individual papers. |
| Claim editing | `events.ts`: `Profile`, `ArchiveLink`, `upsertProfile` | A profile has one current person and one person per archive. All their papers become linked. Archive edits do not consistently reset `verified`. |
| Verification | `reviewProfile`, `customLine` | `verified` gates custom messages. It does not gate programme-derived public facts. It has no claim revision or staff principal. |
| Public facts | `identity.ts`, `feed.ts`, `http.ts:peopleIn` | The same identity helper supplies private profile editing and public cards. Cards, relationships, credits and records can reveal unverified work. |
| History | `GameRecord`, `EventStore.gameRecord`, mobile `runtime.ts` | Records copy papers, institutions and commentary. Live cards and ceremonies are cached. Mobile history caches use only the event ID in the filename. A new check in `identityOf` alone is insufficient. |
| Codes | `cards.ts`, `http.ts:cardRoute` | Six-character player cards redeem to a permanent profile token. Verification codes must never use this redemption path. |
| Booth safety | `booth.ts`, server ticker | `calling` and `closed` both represent a game that has called players. Both must block publication. |
| Benchmark | `packages/server/bench/search.ts` | It requires `/tmp/chi2026.json` and searches the same object five times. It does not measure candidate grouping, facets or the full response. |

The recent security fixes must stay in place. All remote loads must use the DNS-pinned `fetchPublic`. Byte limits, timeouts, redirect checks, authentication limits and `no-store` API responses must remain effective.

## 3. Decisions for review

These are proposed defaults. They are not silent amendments to the source requirements.

| ID | Decision | Recommendation and effect |
| --- | --- | --- |
| D1 | Per-paper choices versus WP3's instruction to leave stored profiles unchanged | Add an explicit selected-paper model. Keep `personId` and `archive` as compatibility projections. Their existing format cannot store paper checkboxes. |
| D2 | Default selections in WP3 and WP5 | A strong match may preselect an **entry suggestion**. It must not tick a paper or save a claim. The player must select every paper. |
| D3 | Meaning of old `verified=true` | Do not convert it into verified authorship. Migrate old claims to pending selection/review. Preserve existing custom-line moderation separately. Staff must verify the new claim. |
| D4 | Staff identity | Use one limited credential per staff principal. Allow `VERIFIER_TOKEN` as an optional compatibility mode, recorded honestly as `shared-verifier`. A shared token cannot identify the person who acted. |
| D5 | History and offline disclosure | Apply the current disclosure policy to old and new public output. Hide legacy research prose when provenance is unknown. Keep offline game statistics, but do not redisplay cached author-linked papers or institutions without fresh authorisation. Previously downloaded screenshots or third-party copies cannot be revoked. |
| D6 | Conflicts | The source requires both claims to disappear. This permits a duplicate claimant to suppress a verified author. Prefer quarantining the new contested claim while staff review it. If the original rule is retained, suppress both, rate-limit claims and make conflicts prominent. Owner approval is required to change the original rule. |
| D7 | Persistent identity versus verification | Persist ownership and curated links across events. Keep verification scoped to an event and an exact claim revision. A new event starts pending. An identity ID or name is never an ownership credential. |
| D8 | Mode B's instruction to move a refresh “earlier to the end of the previous booth-open period” | This can produce a time later than the intended lead time. Use the closest quiet whole-minute instant at or before the intended time, if one exists. Otherwise flag the occurrence for manual scheduling. Show the result before approval. |
| D9 | Research export | Default consent to off. Keep playing, verification and research consent separate. Disable research export until the owner approves the consent text, scope and research process. Implement withdrawal independently of export enablement. |
| D10 | ORCID coverage | A matching ORCID verifies only entries supported by that iD. It must not verify unrelated entries. Keep the aggregate claim pending until every selected entry has adequate evidence. Booth verification remains available. |

Other configuration choices can be made later. Keep **Show claims before verification** off. Keep scheduled refresh off until settings are saved. Treat 07:30, 11:45 and 15:30 as editable examples, not an enabled default schedule. Do not select the general `Event` session type by default. Staff with verifier scope must not resolve conflicts or export research data; those actions require referee authority.

## 4. Shared models and invariants

Define the contracts before agents implement their services. Put shared request/response schemas in a new `packages/protocol/src/proceedings.ts`. Keep storage-only types on the server.

| Model | Required content |
| --- | --- |
| `EditionKey` | A canonical conference namespace and year. It must not use an event-local archive ID. Keep an explicit mapping for recognised CHI editions and custom imports. Require clarification for an ambiguous custom edition. |
| `EntryRef` | Edition key, edition-local person ID and the source snapshot reference that supports the link. Keep `importedId`, its namespace and source as evidence. They are not the primary key or an access credential. |
| `PaperRef` | Edition key and edition-local content ID. Validate that the selected person authors the selected content. Do not merge equal numeric IDs from different editions. |
| `ProgrammeSnapshot` | Immutable normalised programme, schema version, source metadata, raw-byte SHA-256 and import report. Keep source licence, schedule intervals and matching identifiers. |
| `ProgrammeManifest` | Current snapshot reference, previous snapshot reference, source URL and change-detection state. Keep rollback bytes outside `EventSource`. |
| `ImportReport` | Expected/actual edition, dates, zone, revision, generation time, hash, counts, ORCID count and bounded warning samples. |
| `Claim` | Event/profile reference, canonical entries, explicit paper selections, claim revision, state and audit metadata. An empty claim has state `none`. |
| `PersonCheck` | Event/profile badge check for custom-line eligibility, separate from authorship. Keep actor/time when known. Mark migrated legacy evidence as legacy/unknown rather than inventing an original verifier or date. |
| `VerificationRecord` | Event, profile, exact claim revision, covered entries/papers, method, server-derived actor, time and decision. Keep a bounded rejection reason. |
| `AuthorIdentity` | Stable random ID, version, curated entry links, snapshot pins and link provenance. Keep ownership credentials and consent outside public/export DTOs. |
| `ResearchConsent` | Identity reference, consent-text version, scope, decision, time and withdrawal. Do not infer consent from a claim or badge check. |
| `RefreshOccurrence` | Event, settings/plan version, scheduled instant, trigger, state, retry deadline and outcome. Persist it for restart safety. |

### Programme storage

Add a `ProgrammeRepository` with immutable, hash-addressed snapshots under `DATA_DIR`. Event records reference snapshots. A small server-wide catalogue resolves edition/entry references used by persistent author identities. It must not grant access to profiles or consent.

Write and validate a new snapshot before changing a manifest. Keep the manifest in the small event-state record, or reference a staged event-state generation from it. Commit the current/previous pointers, metadata and affected claim state through one atomic authoritative manifest write. Debounced profile writes must use this commit path and must not overwrite a newer generation. Update the in-memory reference only after persistence succeeds. Keep the last committed manifest on failure. Prepare indexes before activation. Keep only current, previous, archive and identity-referenced snapshots; define a bounded cleanup operation for unreferenced snapshots.

Legacy normalised programmes lack raw bytes and dropped fields. Preserve them as migrated snapshots with **unknown raw hash** and missing metadata. A hash of reserialised normalised JSON must not be presented as the original file hash. Re-import must be explicit. Migration must not download feeds or silently match missing authors.

### Claims and disclosure

Create a private claim resolver and a public projection service. Do not use a filtered public projection to populate the player's editor. The player must still see their pending selection.

The public projection must cover papers, talks, institutions, relationship lines, discovery lines, awards and research credits. Keep custom-line approval decisions, but do not treat old approval as authorship evidence. Recheck custom-line eligibility when the linked claim changes. A paper-specific custom line must not preserve rejected or unresolved authorship in public output. Champion recommendations must remain distinct from authorship. Champion recommendations must use an explicit recommendation label. They must never reveal the claimant’s disputed institution, author talk or authorship relationship. A rejected authorship claim cannot be relabelled as verified through this path. The event preview option must not override rejection, conflict or unresolved references. It must never make an unverified claim appear verified.

Global author links are curated candidates. An event claim snapshots its own exact entries and selected papers. A global link addition must not expand an existing event claim or its verified coverage. A conflict or revocation must invalidate affected projections across every linked event.

Every change to entries or selected papers must increment `claimRevision` and invalidate verification. Validate the entire proposed update before mutating stored state. Reject stale writes with a conflict response. Topic and first-time changes must not silently change claim coverage. Custom messages still require their own approval and a suitable person/badge check. Attendees with no author claim must retain that path. A badge check must not verify papers. The legacy `verified` response field may be a derived compatibility field, but it must not be the storage authority for both checks.

Public history must use the same policy. New cards and records need claim/paper provenance. Cached cards, ceremonies and history projections must be invalidated when eligibility changes. Old records without sufficient provenance must retain game statistics and permitted names/teams, but omit unsupported research facts and free-text lines that may disclose them. This is a deliberate conservative migration under D5.

### Identity ownership

Give each identity a separate random possession credential. Store its verifier/hash on the server. Store the credential per server origin in native SecureStore or same-origin browser storage. Do not attach it to ordinary joins or send unrelated event tokens to a server.

A return-to-event link must prove possession of both the new event profile and the author credential. Knowledge of an `AU-…` ID, an entry ID, a name or a shared paper must not grant ownership. Selected entries must resolve through retained programme data. Unavailable entries must show a private warning and stay out of public output.

Keep author recovery separate from existing event recovery. The first release should support an explicit one-time author transfer for an existing owner and an audited staff-assisted recovery path. Do not upgrade a permanent event recovery code into global author access.

Loaner sessions must not mint/recover author credentials, change global links or change research consent. Enforce this on the server. The current client-side `loaner` flag is not sufficient. Introduce a scoped loaner grant before global identity ownership ships. Keep existing player-card and recovery flows working within their intended scope.

## 5. Logic implementation tasks

Each task must include its own meaningful tests. Agents must follow the source document’s writing rules in comments, commit messages and documentation. Use one instruction or fact per sentence. Use active voice. Use must for requirements and should for recommendations. Keep the source glossary consistent. Route/store wiring belongs to the integration owner. New domain modules should expose narrow interfaces that accept stores, clocks and fetch functions.

### Foundation

**F0 — Contracts and compatibility.** Freeze the models above. Define DTOs, maximum selections, pagination, error codes and credential scopes. Define one claim command service for REST and WebSocket adapters. Preserve protocol v1 with additive response fields where possible. Old clients must not create or alter authorship through a payload that omits explicit selection and revision checks. Return a clear update-required error for that operation. Keep unrelated game and profile actions working.

**F1 — Snapshot repository and migrations.** Add snapshot/catalogue storage, atomic manifests and versioned loaders. Preserve event-local archive IDs as aliases. Make migration restartable and idempotent. Do not merge legacy profiles by name or overlapping entries. Back up existing event/programme/game files before migration. Test crash points before and after manifest commit.

**F2 — Canonical claims and private/public projections.** Add selected-paper claims and revision checks. Migrate legacy person links as pending candidates that require paper confirmation. Retain legacy fields as projections. Separate legacy custom-line approval and person checks from authorship state. Preserve the attendee badge-check path without granting authorship evidence. Add the public-policy interface that feeds and history will use.

### WP1 — Import provenance and batch import

**I1 — Programme metadata, diagnostics and loader.** Extend `programme.ts` without breaking `normaliseProgramme(raw): Programme`. Add a report-producing entry point. Retain identifiers, their source, affiliations needed for matching, licence, slot/session types and schedule intervals. Calculate missing-affiliation, missing-DOI and missing-slot warnings before discarded input would hide them. Read ORCID only from an approved field mapping. Validate its canonical form and checksum. Use synthetic ORCID fixtures until a real field is confirmed.

Move download logic out of `http.ts` into a programme loader. Return raw-byte hash, metadata, parsed programme and a typed result. Include the shared canonical-feed throttle and single-flight metadata requests in this first loader release. Batch imports and the existing manual refresh route must use them before WP1 ships. Enforce the 30-second minimum across events. R1 later adds change detection to this same coordinator. Cap each response at 60 MiB and each operation at 30 seconds. Give small `version.json` responses a smaller bound. Do not weaken `fetchPublic`. Add `feeds.ts` as the single catalogue of past/current/test feeds.

**I2 — Sequential batch service and console.** Add `POST /api/events/:id/archive/batch`. Bound the number of URLs/items. Process items sequentially and retain only bounded results. Upload each file through its own existing archive request. Add multi-file picker and keyboard-accessible drag/drop support. Preserve the one-address form and add newline-separated addresses.

Skip an existing edition by default. Keep replacement as a separate explicit referee action. Preserve archive IDs and reconcile claims on replacement/removal. Verify known-feed edition/year against the file. Do not reject useful data solely for non-fatal warnings. Report unsupported schema, duplicate edition and fetch/parse failure separately. Use a bounded report per item. Preserve earlier successful imports after a later failure.

Show sandbox only under **Test data**. Mark the event as a test event before allowing a known synthetic feed. Keep that guard on the server. Do not put real programme downloads in automated tests.

### WP4 — Booth verification and public safety

**V1 — Verification service and limited credentials.** Add a purpose-specific challenge store. Reuse Crockford code generation and rate-limit helpers. Do not share the generic player-card redemption namespace. Bind each challenge to event, profile and claim revision. Make it expire after 10 minutes. Limit issuance and failed lookup attempts.

Authenticate verifier routes independently of the general admin prefix. Map credentials to server-side staff principals. Apply the required 20 failed-token attempts per address per 10 minutes. A verifier may preview and confirm/reject a claim. It may not use programme, game-admin, conflict-resolution or export routes.

A GET/preview must not consume a challenge. Confirm/Reject must atomically consume it and record the decision. Two staff submissions must have only one winner. A changed claim must reject an old challenge and an old preview. Never return profile/author credentials to the verifier. Do not put codes or credentials in logs. Use `no-store` responses.

**V2 — Public output and history migration.** Connect F2's policy to `identity.ts`, every `GameFeed` projection, `peopleIn`, ceremony, finished-game routes and history. Add provenance to new stored and live output. Apply D5 to old records and cached projections. Keep private editing summaries separate. Preserve champion recommendations for players without claims. Keep synthetic Try Me working without bypassing live-event policy.

**V3 — Staff verification interface.** Add a dedicated verifier page with its own limited sign-in. Show the claimed name in large text. Show all selected entries and papers. Provide camera scanning and manual code input. Show expiry, stale-claim, already-used, confirm and bounded rejection states. Staff read the badge with their eyes. Do not scan badge data.

The player's status must update after a decision. Use the existing profile delivery channel when connected. Add bounded polling while a verification screen is open for clients without that channel. Stop polling on exit. Add the privacy explanation and source licence attribution.

**C0 — Minimum player claim and verification interface.** Before activating WP4, extend the existing browser and native profile forms with explicit paper checkboxes, claim state and the booth challenge view. Keep the existing simple author lookup for this step. Reuse the F0 claim DTOs. Add expiry, cancellation and decision refresh. This delivers a usable verification flow before the richer WP3 search cards. C1/C2 later extend this flow rather than replacing its state machine.

### WP3 — Candidate search and paper selection

**S1 — Candidate index and facets.** Add `search.ts` for event-level indexing and result assembly. Search current plus all event archives. Group only scoped strong identifiers. For `importedId`, use an explicit compatibility namespace for supported CHI years. Never group the bare value across other venues or assume CHI 2026 shares the older namespace. ORCID must be valid before it is a strong match. Never infer ownership from a group.

Match names without accents, case or word-order dependence. Preserve original display strings and non-Latin names. Rank current-programme candidates first, then recent work, then a deterministic tie-break. Calculate institution facets and counts over the full matched candidate set **before** pagination. Apply the selected institution filter after those facets. Return bounded candidate/paper previews and page tokens. Name variants and co-author signals remain suggestions.

Replace the benchmark's `/tmp` dependency with a deterministic synthetic generator. Use five distinct CHI-sized programmes. Measure complete candidate/facet/ranking/serialisation cost and HTTP response latency. Report index build time separately. Target warm server-side p95 below 50 ms on a documented reference machine. Use correctness and complexity checks in CI; avoid a brittle universal wall-clock assertion on shared runners.

**C1 — Browser profile flow.** Update `apps/web/src/play.ts`. Add candidate cards, institution facets, papers grouped by year and explicit checkboxes. Add the missing-papers path and title search when A2 is available. Show private claim status and verification actions. Cancel must not persist draft selections. Keep attendee/champion flow. Reject stale save responses and preserve the unsaved draft.

**C2 — Native profile flow.** Implement the same DTOs and states in `ProfileScreen.tsx` and the runtime adapter. Scope author credentials and history caches by origin. Keep scanner onboarding and gameplay unchanged. Add accessible selection controls, pending/error states, verification QR/code expiry and return-from-verification refresh. Keep global identity credentials out of loaner storage.

### WP5 — Persistent author links and consent

**A1 — Author store, ownership and loaner boundary.** Add `authors.ts` outside event records. Add stable IDs, link provenance, owner credentials, claim-to-identity references and the event-link transaction. Migrate each legacy profile deterministically without auto-merging it with another identity. Persist migration mappings before exposing new IDs. Keep event deletion, profile deletion, owner recovery and orphan cleanup explicit. Losing an event must not accidentally destroy a returning player's author identity.

Add scoped loaner grants and server enforcement before exposing ownership/recovery routes. A card meant to play one game must not become a global identity credential. Define retention and deletion for global links and consent separately from event history. Verification must not imply indefinite research retention.

**A2 — Suggestions, conflict review and research export.** Rank suggested entries using scoped IDs, validated ORCID, name variants, historical institutions and co-authors. Add paper-title lookup. Show evidence labels. Do not claim that a ranking score proves authorship. Save only explicit player choices.

Detect overlapping entry claims across identities. Apply the conflict policy approved in D6. Reconcile affected public projections after any decision. Restrict conflict decisions to referee authority. Keep an audit trail and reject stale decisions.

Add separate consent/withdrawal endpoints. Bind them to owner authority. Add a consent-filtered export with a fixed column allowlist. Export identity ID, edition, person/imported IDs, link method and explicit verification scope/status. Exclude names, tokens, credentials, free-text reasons and unrelated data. Check current consent at export time. Prevent formula injection in spreadsheet-oriented exports. Include source-edition and licence attribution in export metadata or a sidecar. Keep the source licence obligations visible. Treat this as pseudonymous data because public person IDs can identify authors.

### WP2 — Change detection, scheduling and rollback

**R1 — Shared feed coordinator.** Extend the canonical-feed coordinator already delivered by I1 with change detection and cached outcomes. Share the 30-second minimum `version.json` interval across manual refresh, batch import and different events. A cache-busting query must not create a different throttle key.

For a versioned feed, validate the metadata and compare revision before fetching the immutable revision file. Hash the exact received bytes. If a newer revision has identical bytes, record the observed revision and “no change”. Do not repeatedly fetch it. For a genuinely versionless source, use ETag/304 and hash fallback. Distinguish absent metadata from malformed JSON, unsafe redirects and network failure. An unsafe `revision_url` must fail closed. Unexpected revision regression must produce a warning and require review.

**R2 — Schedule calculation and refresh state machine.** Add `refresh.ts` with injected clock, loader, store and safety predicates. The existing 100 ms ticker must only advance a non-blocking state machine. It must not await network work or start the same request on every tick.

Support manual local times and approved schedule-derived times. Derive booth-open intervals from retained BREAK/LUNCH slots, chosen session types and manual intervals. Merge overlapping intervals. Calculate the default 15-minute lead and a check 60 minutes before the first session each day. Propose Poster and Interactivity and Creativity session types when the feed contains them. Leave Event unchecked. Require the referee to approve the type choices and the resulting times. Use whole-minute instants and half-open booth intervals `[start, end)`. Apply D8 by searching backward on that minute grid. Merge occurrences less than 30 minutes apart by retaining the earliest safe occurrence. Recheck its safety after merging. Preserve the approved schedule version. After an import changes the source schedule, show a new proposal; do not silently approve it.

Use the conference IANA zone for calendar conversion. Define repeated/missing DST times, invalid zones and overnight intervals. Recommended behaviour is the first chronological occurrence for a repeated local time. Skip a nonexistent local time and show a warning. Do not shift it silently. Persist occurrence IDs so restart does not rerun a completed refresh. Record one catch-up decision for the latest missed occurrence only if its original scheduled instant is within 30 minutes. Its retry deadline remains that original instant plus 30 minutes. Mark older missed occurrences skipped. Do not replay a backlog.

Recheck the approved quiet-window predicate on every attempt and immediately before commit. A retry must not move publication into a planned booth-open interval merely because no game has started yet. In manual Mode A, treat saved times as approved quiet-window proposals and validate them against the event’s approved booth intervals. Require explicit referee-supplied quiet intervals when the programme cannot establish them.

Block current-programme publication while an event game runs or a booth slot is `calling`, `closed` or `playing`. Check both the quiet-window and live-game guards before starting a refresh download. Recheck them after the download and before commit. Apply the same safety rule to manual refresh and rollback. Retry after 2 minutes. Stop after 30 minutes from the original due time and record the reason. Do not force an unsafe refresh.

Recheck safety, event existence and the expected manifest version immediately before commit. A game may start during a download. A referee may import a different source during that download. A stale job must not overwrite it. Keep one publication operation per event and a bounded staged result until its deadline. Retain the previous valid snapshot on validation, persistence or reconciliation failure.

Prepare and validate claim reconciliation before activation or rollback. Stage the new manifest and the affected claim state as one publication generation. Missing person/paper IDs become unresolved warnings. Never relink by name. Do not auto-select newly added papers. Invalidate affected verification where identity evidence no longer holds. After commit, invalidate public projections through a generation change. That invalidation must be non-failing or retryable. No read may serve an older eligibility generation after the commit. Log time, trigger, outcome, revision, hash, counts and next retry, without raw payloads or secrets. Bound the log and snapshot retention.

**R3 — Refresh console.** Add settings for days, times, lead time and selected types. Add Mode B preview and explicit approval. Show next three occurrences, last result, deferred reason, history, **Refresh now** and **Use the previous version**. Confirm source/edition changes separately from a normal refresh. Show which selected claims became unresolved.

### Conditional ORCID work

**O1 — ORCID sign-in.** Do not start this task until a real feed field is confirmed, an owner registers credentials and a supported claim has an ORCID. Normalisation/checksum/reporting can ship earlier in I1.

Use `/authenticate`, a server-side callback and a registered HTTPS redirect. Keep the client secret on the server. Bind single-use state to the profile and claim revision for 10 minutes. Limit initiation to five attempts per profile per day. Compare the returned canonical iD to the covered entries under D10. Do not trust a callback query parameter as proof. Exchange the code with ORCID. Discard access tokens immediately. Keep only the verification result and required audit metadata. Keep booth verification available after cancellation or mismatch.

## 6. Proposed service and API boundaries

These route names are a starting contract for F0. Keep authentication middleware explicit. Do not let the public-route handler swallow a protected route before its scope check.

| Surface | Proposed contract | Authority |
| --- | --- | --- |
| Known feeds and imports | Feed catalogue; existing archive upload; `POST .../archive/batch`; explicit replacement | Referee |
| Search | Existing `GET .../people?format=candidates&q=&institution=&cursor=`; versioned candidate DTO | Public programme data |
| Profile draft | Read/update own claim with expected `claimRevision` | Event profile owner |
| Verification challenge | Issue/revoke own purpose-specific challenge | Event profile owner |
| Verification | Separate `/api/verify/...` preview and decision endpoints; `/verify` page | Limited verifier principal |
| Author ownership | Explicit create/link/transfer/recover operations; no automatic join-token upgrade | Author owner plus target profile proof; scoped staff recovery where approved |
| Research consent | Explicit consent/withdrawal; separate from claim submission | Author owner |
| Conflicts and export | List/resolve conflicts; export current consented links | Referee |
| Refresh | Existing manual refresh delegates to R1/R2; settings, preview, log and rollback endpoints | Referee |

Keep the old `/people` response during the client transition. The new clients request the candidate format explicitly. Use one implementation for lookup semantics. Do not keep separate search or claim policies in web and mobile code.

## 7. Tests and acceptance gates

| Gate | Required evidence |
| --- | --- |
| Import | Four selected imports; mixed good/bad/duplicate items; each file's size bound; known-feed mismatch; warnings and hash correctness; synthetic-feed guard; no loss after partial failure |
| Storage/migration | Existing events and archives load; missing legacy fields are explicit; IDs stay stable after restart/interruption; manifest failure preserves current data; no automatic identity merge |
| Claims | Exact paper selection persists; empty draft stays unclaimed; author/content membership checked; archive edits and removals invalidate coverage; stale writes leave stored state unchanged |
| Verification | Code expires at the defined boundary; one use under concurrent decisions; preview does not consume; stale claim rejected; verifier cannot use admin/export/card-recovery routes; tokens absent from responses/logs |
| Public disclosure | Pending/rejected/conflicted/unresolved work absent from cards, relationships, ceremony, credits, public game records and other players' history; private editor retains pending data; legacy prose is treated conservatively |
| Identity and consent | Same owner returns across events; same name/ID does not grant ownership; loaner cannot change global links/consent; conflict resolution is scoped; withdrawal excludes the next export; export contains only allowlisted fields |
| Search | Scoped ID collision cases; CHI 2026 namespace break; matching/nonmatching ORCID; accents, initials and non-Latin names; correct facets before pagination; recent/current ranking; paper-title search; documented five-programme latency |
| Refresh | Same revision: no download; same hash/new revision: no publication; ETag 304; invalid metadata/unsafe URL; shared 30-second throttle; game starts during download; manual/scheduled race; event deletion; defer timeout; rollback and claim reconciliation |
| Calendar | Conference-zone dates, day enablement, interval overlap, DST boundaries, overnight sessions, no quiet time, deduplication, explicit Mode B approval and restart occurrence handling |
| Clients | Browser and native use the same selections/statuses; draft survives stale save; QR expires; manual verifier entry works; cancellation stops polling; origin-scoped cache does not show revoked offline research details |

Use fake clocks and fixture fetchers. Build small synthetic fixtures for each failure. Add a reproducible large-data generator for performance work. Do not put full downloaded CHI programmes, tokens or player records in tests or Git.

Each integrated change must pass `npm run check`. Run browser acceptance for the console, player lobby, verifier and public history. Run accessibility checks from `docs/ui-audit.md`. Test native layout and verification status on Android; do not claim physical acceptance from the gallery. Build Android after native/runtime changes. Test the Docker image and LAN guide after route/page changes. ORCID uses its sandbox only in its conditional acceptance phase.

## 8. Multi-agent work allocation

Use an integration owner and at most **three coding agents at once**. The current collaboration limit is four agents including the owner. Do not assign whole WPs to unrestricted agents: several WPs edit the same central files.

### File ownership

| Owner | Exclusive write area during its task |
| --- | --- |
| Integration owner | `events.ts`, `http.ts`, `server.ts`, `index.ts`, shared protocol exports, shared code/auth adapters, migration wiring, feature activation and cross-feature tests |
| Programme agent | `programme.ts`, new `feeds.ts`, `programme-loader.ts`, `programme-repository.ts`, feed coordinator, import diagnostics and related unit tests |
| Claim/verification agent | New `claims.ts`, `claim-policy.ts`, `verification.ts`, verifier credential helpers and focused tests |
| Public-output agent | `identity.ts`, `feed.ts`, new history projection module and disclosure tests; integration owner wires HTTP routes |
| Search/author agent | New `search.ts`, `authors.ts`, suggestion/conflict/consent services and benchmark; these tasks run sequentially if they share ownership |
| Refresh agent | New `refresh.ts`, pure calendar calculation and scheduler tests; no direct edits to the ticker or event store |
| Web agent | `public/assets/events.js`, new verifier page/script, `apps/web/src/play.ts`, web history/display presentation and accessibility checks |
| Mobile agent | `ProfileScreen.tsx`, new verification/author views, mobile `runtime.ts`, storage and cache adapters; no scanner flow changes |

These are roles, not a requirement to create eight simultaneous agents. Reassign a slot after its task completes. Give `runtime.ts` to one owner at a time. The web agent owns the console and browser editor in separate tasks, or transfers ownership explicitly. Public-output logic must not be duplicated in presentation code.

### Parallel waves

| Wave | Agent slot 1 | Agent slot 2 | Agent slot 3 | Integration gate |
| --- | --- | --- | --- | --- |
| 0 | Read-only model review | Read-only security/migration review | Optional fixture/schema review | Owner lands F0 contracts and approved decisions |
| 1 | F1 snapshot service + I1 metadata | F2 claim service | V1 verifier domain/auth | Owner wires stores; migration and lifecycle tests pass |
| 2 | I2 batch service | V2 public/history projection | Web I2 console using fixed DTOs | WP1 accepted; disclosure tests ready; WP4 client cutover waits for C0 |
| 3 | S1 search/index | V3 verifier UI + C0 browser | C0 native profile verification | Booth verification and public disclosure accepted on both clients |
| 4 | A1 ownership + loaner boundary | C1 browser candidate search | C2 native candidate search | WP3 accepted; ownership cannot bypass scope |
| 5 | A2 suggestions/conflicts/consent | C1 missing-papers/consent extension | C2 missing-papers/consent extension | WP5 accepted after backend and both clients integrate |
| 6 | R1 feed coordinator | R2 pure scheduler/calendar | R3 refresh UI with mocks | Owner integrates coordinator/ticker and enables scheduling after safety tests |
| 7 | Regression/security review | Browser/accessibility acceptance | Android/LAN acceptance | Owner resolves findings and signs off release evidence |
| Later | O1 ORCID backend | ORCID client states after contract freeze | Independent security review | Real field, credentials and coverage policy approved first |

R1/R2 may move earlier after F1/I1 and safety interfaces freeze. The owner must not enable them early. Public-output work can start from F2's test fixtures while verification UI is still under development. Activate its full migration and the new verification policy only when C0 and V1/V3 are ready. C0 requires one web and one mobile owner; neither may edit the other client's files.

### Agent task handoff

Each task brief must name its task ID, input contracts, owned files, forbidden files, dependencies and acceptance tests. Give the agent this plan, the source requirements, `docs/architecture.md`, `CONTRIBUTING.md` and relevant tests.

Use isolated branches/worktrees when agents cannot coordinate a shared checkout safely. Keep domain changes small. A task handoff must include changed paths, tests run, assumptions, migration effects and any contract change. An agent must request a contract change through the owner before editing another role's files. The owner integrates one change to shared route/store/protocol files at a time.

A second agent may review a completed diff without changing it. Review must focus on behaviour and failure cases, not tests that repeat implementation details. Do not merge a task merely because its unit tests pass if its integration gate is still open.

## 9. Requirement coverage

| Source requirements | Tasks |
| --- | --- |
| WP1 FR-1.1–1.14, reports and test-only feed | F0/F1, I1/I2, web console |
| WP2 FR-2.1–2.8, Modes A/B, previous version and log | F1, R1/R2/R3, F2/V2 reconciliation |
| WP3 FR-3.1–3.8, profile steps and performance | F2, S1, C1/C2; D1/D2 resolve selection conflict |
| WP4 FR-4.1–4.6, 4.10–4.14 | F2, I1, V1/V2/V3, C0/C1/C2 |
| WP4 FR-4.7–4.9 and optional Method 2 | O1 after its explicit gate; D10 controls coverage |
| WP5 FR-5.1–5.11 | F1/F2, A1/A2, S1, C1/C2; D6/D7/D9 control policy |
| NFR-1–NFR-8 | Loader limits; verifier scopes/rate limits; secret-free logs; private/public projections; consent/privacy text; source-derived licence notices; V2 history policy |

Licence notices must use the source metadata. Do not label CUI/CSCW data as CHI 2027. Show relevant attribution on scoreboard, ceremony/history and app programme views. The owner must approve research-use wording and the export process. The feature must not contact programme authors outside the game.

## 10. Rollout and owner review

Before feature activation, take a local/volume backup. Run migrations on a copy. Compare profile counts, archive IDs, game statistics and known paper selections. Re-run the migration to prove it does not create duplicate identities. Test restart at the manifest and identity-mapping boundaries.

Keep author credentials and consent out of logs, exports, test fixtures and public errors. Keep API responses non-cacheable where they contain private claim data. Bound batch queues, challenge stores, revision logs, conflict queues and retained snapshots. Review deletion and recovery authority before WP5 activation.

Do not roll old application code back over a new store without a compatible schema reader. Keep a documented backup restoration path. Roll back feature activation through flags or a compatible service version. Programme rollback is a separate tested operation; it is not an application/database downgrade.

For this review, the main approvals are D1–D10. The most consequential are selected-paper storage, legacy verification, historical/offline disclosure, conflict suppression and persistent ownership. After those are agreed, F0 can become the first coding task. This planning change does not start implementation, register ORCID credentials, download full programme feeds, collect consent or publish research exports.

## References checked

- [Competition programme-data documentation](https://chidigitalexperience.org/programme-data/), checked 4 December 2026. It confirms scheme version 7, edition-local stable IDs, immutable revision files, the 30-second minimum poll interval and the licence. It does not establish a cross-edition identity namespace. The source document's cross-year matching statistics remain supplied analysis, not a new measurement by this plan.
- [ORCID public-client registration](https://info.orcid.org/documentation/integration-guide/registering-a-public-api-client/), checked 4 December 2026. Production sign-in needs server credentials and a registered HTTPS redirect. The conditional task must verify the current authentication integration details before coding.
- Local implementation: `programme.ts`, `events.ts`, `identity.ts`, `feed.ts`, `cards.ts`, `http.ts`, `booth.ts`, shared protocol schemas, mobile profile/runtime storage, web lobby and search benchmark.
