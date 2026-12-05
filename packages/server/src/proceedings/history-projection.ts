import { createHash } from "node:crypto";
import type { ConferenceEvent } from "./events";
import type { GameRecord, PublicWork } from "./feed";
import { canonicalEditionKey } from "./programme";
import { claimPolicyActive, publicIdentityOf, type PublicPolicyEvent } from "./identity";

/** This stamp contains no profile credentials. */
export function disclosureFingerprint(ev: ConferenceEvent | null, profileIds?: Iterable<string>): string {
  if (!ev || !claimPolicyActive(ev)) return "legacy";
  const ids = [...new Set(profileIds ?? Object.keys(ev.profiles))].sort();
  const state = {
    policy: 1, preview: !!(ev as PublicPolicyEvent).showClaimsBeforeVerification,
    generation: (ev as PublicPolicyEvent).disclosureGeneration ?? 0,
    programme: ev.source?.sourceSnapshotRef ?? ev.source?.importedAt ?? null,
    archive: ev.archive.map((a) => [a.id, a.source.sourceSnapshotRef ?? a.source.importedAt]),
    profiles: ids.map((id) => {
      const p = ev.profiles[id];
      return p ? [id, p.claim ?? null, p.personCheck ?? null, p.custom, p.championId, p.topic, p.firstTime, p.verified, ev.authorEligible?.(p)] : [id, null];
    }),
  };
  return createHash("sha256").update(JSON.stringify(state)).digest("hex");
}

/** Project the stored record without changing the original evidence. */
export function projectGameRecord(ev: ConferenceEvent, record: GameRecord): GameRecord {
  if (!claimPolicyActive(ev)) return record;
  const versioned = record.disclosure?.version === 1;
  const sameGeneration = versioned && record.disclosure?.fingerprint === disclosureFingerprint(ev, record.players.flatMap((p) => p.profileId ? [p.profileId] : []));
  return {
    ...record,
    players: record.players.map((player) => {
      const profile = player.profileId ? ev.profiles[player.profileId] : null;
      const identity = profile ? publicIdentityOf(ev, profile, Date.now()) : null;
      const sameClaim = versioned && profile?.claim?.revision === player.claimRevision;
      const works = versioned && profile ? player.works.filter((work) => {
        const provenance = work.provenance;
        if (!provenance) return false;
        if (provenance.kind === "recommendation") {
          return provenance.editionKey === (ev.programme ? canonicalEditionKey(ev.programme.conference) : null) &&
            profile.championId === provenance.contentId && identity?.champion?.id === provenance.contentId;
        }
        return sameClaim && profile.claim?.revision === provenance.claimRevision && identity?.works.some((w) =>
          w.editionKey === provenance.editionKey && w.contentId === provenance.contentId && w.personId === provenance.personId);
      }).map((work): PublicWork => ({ ...work, verification: work.provenance?.kind === "authorship" ?
        profile.claim?.state === "verified" ? "verified" : "claimed" : undefined })) : [];
      return { ...player, institution: sameClaim && identity?.works.length ? player.institution : null, works };
    }),
    // Legacy prose has no reliable claim provenance. Preserve the game facts.
    timeline: record.timeline.map((event) => ({ ...event, lines: sameGeneration ? [...event.lines] : [] })),
    awards: record.awards.map((award) => ({ ...award, line: sameGeneration ? award.line : null })),
  };
}
