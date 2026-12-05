import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  canonicalEditionKey, canonicalOrcid, normaliseProgramme, normaliseProgrammeWithReport,
} from "../src/proceedings/programme";
import { PROGRAMME_FEEDS, knownProgrammeFeed } from "../src/proceedings/feeds";

const demo = () => JSON.parse(readFileSync(new URL("./fixtures/demo-programme.json", import.meta.url), "utf8"));

test("programme metadata retains source evidence, all affiliations and schedule types", () => {
  const raw = demo();
  raw.cc_licence = "Synthetic test licence";
  raw.conference.importedId = "edition-2027";
  raw.conference.source = "DEMO";
  raw.people[0].importedId = 1234;
  raw.people[0].source = "PCS";
  raw.people[0].affiliations = [{ institution: "Group || First University" }, { institution: "Second University" }];
  raw.contents[0].authors[0].affiliations = [{ institution: "Third University" }];
  raw.timeSlots.push({ id: 710, type: "LUNCH", startDate: raw.conference.startDate + 1000, endDate: raw.conference.startDate + 2000 });
  raw.events.push({ id: 820, name: "Evening event", typeId: 1, startDate: raw.conference.startDate + 1000, endDate: raw.conference.startDate + 2000, importedId: "event-820", source: "DEMO" });
  const { programme, report } = normaliseProgrammeWithReport(raw);
  assert.equal(programme.metadataVersion, 2);
  assert.equal(programme.editionKey, "demo:2027");
  assert.equal(programme.licence, "Synthetic test licence");
  assert.equal(programme.conference.importedId, "edition-2027");
  assert.equal(programme.conference.source, "DEMO");
  assert.equal(programme.people[9001]!.importedId, "1234");
  assert.equal(programme.people[9001]!.source, "PCS");
  assert.ok(programme.people[9001]!.affiliations!.includes("First University"));
  assert.ok(programme.people[9001]!.affiliations!.includes("Second University"));
  assert.ok(programme.people[9001]!.affiliations!.includes("Third University"));
  assert.equal(programme.timeSlots!.find((slot) => slot.id === 710)!.type, "LUNCH");
  assert.equal(programme.schedule!.find((interval) => interval.kind === "session")!.type, "Paper");
  assert.equal(programme.schedule!.find((interval) => interval.id === 820)!.importedId, "event-820");
  assert.equal(report.conference.timeZone, "America/New_York");
  assert.deepEqual(normaliseProgramme(raw), programme);
});

test("import diagnostics count missing source data and bound warning samples", () => {
  const raw = demo();
  raw.people.forEach((person: any) => { person.affiliations = []; });
  raw.contents.forEach((content: any) => {
    content.addons = {};
    content.authors.forEach((author: any) => { author.affiliations = []; });
  });
  const invalidSessions = Array.from({ length: 25 }, (_, index) => ({ id: 9900 + index, name: "No slot", timeSlotId: -1 }));
  raw.sessions.push(...invalidSessions);
  const { report } = normaliseProgrammeWithReport(raw, { warningSampleLimit: 999 });
  const warnings = new Map(report.warnings.map((warning) => [warning.code, warning]));
  assert.equal(warnings.get("session_without_time_slot")!.count, 25);
  assert.equal(warnings.get("session_without_time_slot")!.samples.length, 20);
  assert.equal(warnings.get("author_without_affiliation")!.count, report.counts.people);
  assert.equal(warnings.get("contribution_without_doi")!.count, report.counts.contents);
  assert.equal(report.expectedEdition, null);
  assert.equal(report.editionMatches, null);
});

test("edition reports compare canonical namespaces and warn about invalid dates and zones", () => {
  const raw = demo();
  raw.conference.shortName = "CHI";
  const matching = normaliseProgrammeWithReport(raw, { expectedEdition: { venue: " chi ", year: 2027 } });
  assert.equal(matching.report.editionMatches, true);
  raw.conference.timeZoneName = "Not/AZone";
  raw.conference.startDate = Date.parse("2026-05-10T12:00:00Z");
  raw.conference.endDate = raw.conference.startDate - 1;
  const { programme, report } = normaliseProgrammeWithReport(raw, { expectedEdition: { venue: "CHI", year: 2026 } });
  assert.equal(report.editionMatches, false);
  assert.equal(programme.conference.timeZone, "UTC");
  assert.equal(report.conference.providedTimeZone, "Not/AZone");
  const codes = report.warnings.map((warning) => warning.code);
  assert.ok(codes.includes("edition_mismatch"));
  assert.ok(codes.includes("invalid_time_zone"));
  assert.ok(codes.includes("invalid_conference_dates"));
  assert.ok(codes.includes("conference_dates_outside_year"));
  assert.equal(canonicalEditionKey({ venue: "CHI", year: 2026 }), "chi:2026");
  assert.equal(canonicalEditionKey({ venue: "CHI", year: null }), null);
  assert.equal(canonicalEditionKey({ venue: "", year: 2026 }), null);
  assert.equal(canonicalEditionKey({ venue: "CHI", year: 2026.5 }), null);
});

test("invalid dates remain diagnostics and cannot create a non-finite edition year", () => {
  const raw = demo();
  delete raw.conference.year;
  raw.conference.startDate = 1e100;
  raw.conference.endDate = 1e101;
  raw.timeSlots.push({ id: 999, type: "BREAK", startDate: 20, endDate: 10 });
  const { programme, report } = normaliseProgrammeWithReport(raw);
  assert.equal(programme.conference.year, null);
  assert.equal(programme.editionKey, null);
  assert.ok(report.warnings.some((warning) => warning.code === "invalid_conference_dates"));
  assert.equal(report.warnings.find((warning) => warning.code === "invalid_time_slot")!.count, 1);
});

test("ORCID mapping is opt-in and rejects malformed or incorrect checksums", () => {
  const raw = demo();
  raw.people[0].futureOrcid = "0000-0002-1825-0097";
  raw.people[1].futureOrcid = "0000-0002-1825-0098";
  assert.equal(normaliseProgramme(raw).people[9001]!.orcid, null);
  const { programme, report } = normaliseProgrammeWithReport(raw, { readOrcid: (person) => person.futureOrcid });
  assert.equal(programme.people[9001]!.orcid, "0000-0002-1825-0097");
  assert.equal(programme.people[9002]!.orcid, null);
  assert.equal(report.counts.orcid, 1);
  assert.equal(report.warnings.find((warning) => warning.code === "invalid_orcid")!.count, 1);
  assert.equal(canonicalOrcid("0000-0002-9079-593X"), "0000-0002-9079-593X");
  for (const value of ["0000000218250097", "https://orcid.org/0000-0002-1825-0097", "0000-0002-1825-0098", " 0000-0002-1825-0097", null]) {
    assert.equal(canonicalOrcid(value), null);
  }
});

test("known-feed defaults separate frozen programmes, current data and synthetic tests", () => {
  assert.deepEqual(PROGRAMME_FEEDS.filter((feed) => feed.selectedByDefault).map((feed) => feed.id), ["chi2026", "chi2025", "chi2024", "chi2023"]);
  assert.ok(PROGRAMME_FEEDS.filter((feed) => feed.selectedByDefault).every((feed) => feed.use === "past"));
  assert.equal(knownProgrammeFeed("https://chidigitalexperience.org/data/sandbox/latest.json?t=42")!.use, "test");
  assert.equal(knownProgrammeFeed("https://chidigitalexperience.org/data/chi2027/latest.json")!.use, "current");
  assert.equal(knownProgrammeFeed("https://user:password@chidigitalexperience.org/data/sandbox/latest.json"), null);
  assert.equal(knownProgrammeFeed("https://example.org/data/chi2026/latest.json"), null);
});
