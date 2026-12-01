/**
 * The scoreboard message library: generic, academic-themed lines with slots,
 * drafted with Claude and reviewed by the organisers. Mirrors the review doc
 * "QR Laser Tag: scoreboard message library". Every line starts unapproved;
 * only lines approved for an event (in the referee console) are ever shown.
 *
 * Slots for the speaker (the shooter in a calling card, the hit player in
 * last words, the player in commentary): {topic} {paper} {talk} {when}
 * {room} {institution}. Named slots: {shooter} {target} {player}
 * {targetInstitution} {count} {accuracy}.
 */

export type LineKind = "calling" | "last" | "schedule" | "commentary" | "award" | "relationship" | "discovery";
export type ScheduleWhen = "upcoming" | "soon" | "during" | "past";

export interface LibraryLine {
  id: string;
  kind: LineKind;
  text: string;
  /** Schedule lines: which talk status they suit ("upcoming" also covers "soon"). */
  when?: ScheduleWhen;
  /** Commentary lines: the game situation that triggers them. */
  trigger?: string;
  /** Award lines: the award they announce. */
  award?: string;
  /** Who it is given to (shown in the console). */
  note?: string;
  /** Calling cards and last words only used for some players. */
  requires?: "champion" | "attendee";
  /** Award lines: what the award is given for. Lines sharing a criterion are alternative names. */
  criterion?: string;
}

const L = (kind: LineKind, prefix: string, texts: string[], extra: (i: number) => Partial<LibraryLine> = () => ({})) =>
  texts.map((text, i) => ({ id: `${prefix}-${i + 1}`, kind, text, ...extra(i) }));

const CALLING = [
  "{target}, your submission has been desk-rejected.",
  "Reviewer 2 has entered the arena.",
  "Major revisions required. Starting with your aim.",
  "{target} was tagged by a leading expert in {topic}.",
  "That's what I call a strong reject.",
  "Your rebuttal has been noted. And ignored.",
  "Please cite this hit in your camera-ready.",
  "Out of scope for this conference, {target}.",
  "You didn't cite me in your related work. Now you will.",
  "Consider this my meta-review.",
  "Limitations: you stood still.",
  "Future work: learning to dodge.",
  "This hit was pre-registered.",
  "Statistically significant at p < 0.05.",
  "N = 1. Effect size: enormous.",
  "Thematic analysis complete. Theme 1: you lost.",
  "Deadline extended for everyone except you, {target}.",
  "I'd like to thank my co-authors. And my scanner.",
  "Brought to you by the {topic} community.",
  "Hit with the confidence of a first-year PhD student.",
  "Peer review is brutal. So am I.",
  "Submitted at 23:59 AoE. Landed at 23:59 AoE.",
  "Your contribution is unclear. Your defeat is not.",
  "Lacks novelty. Like that hiding spot.",
  "Recommend reject. Reviewer confidence: expert.",
  "{target}, the reviewers were unanimous.",
  "Tagged by someone who actually read the call for papers.",
  "That was a short paper. A very short paper.",
  "Accepted. You, however, were not.",
  "I've seen more resistance from an ethics form.",
  "Rejected, but you're welcome to resubmit in ten seconds.",
  "Fieldwork complete. You were the field.",
];

const LAST = [
  "Cite my latest paper on {topic}. It's all I ask.",
  "Tell reviewer 2… they were right.",
  "Tell reviewer 2… they were wrong.",
  "My h-index will remember this.",
  "I never got to write the discussion section.",
  "Read \"{paper}\" while I respawn.",
  "Bury me with my camera-ready.",
  "At least my code is open source.",
  "Data available on request. So am I, in ten seconds.",
  "I'd have dodged, but I was writing a rebuttal.",
  "This counts as fieldwork, right?",
  "Remember me as I was: over the page limit.",
  "I regret nothing except that third revision.",
  "Leave my supplementary material to the lab.",
  "Finish my literature review. It's only 400 papers.",
  "Back in ten seconds. Unlike my ethics approval.",
  "This wasn't in my study protocol.",
  "Back in ten. Like every \"quick\" meeting.",
  "Avenge me, co-authors.",
  "Add \"revenge\" to my future work.",
  "I was told this conference would be relaxing.",
  "Put me in the acknowledgements.",
  "Tell my supervisor I was working.",
  "I'll be back. With a journal extension.",
  "And I didn't even get to the Q&A.",
  "Worth it for the citation.",
  "Nothing in {topic} prepared me for this.",
  "Someone tell my students to keep writing.",
  "This is going in the limitations section.",
  "Shot down again. I'm used to it; I submit to CHI.",
];

const SCHEDULE: Array<[string, ScheduleWhen]> = [
  ["Who's going to present \"{talk}\" {when}?", "upcoming"],
  ["Someone give my talk {when} in {room}. The slides are nearly done.", "upcoming"],
  ["Come to \"{talk}\" {when} in {room}. Assuming I respawn.", "upcoming"],
  ["{when}, {room}: \"{talk}\". Be there. Avenge me.", "upcoming"],
  ["I have a talk {when}. This was not in the rehearsal.", "upcoming"],
  ["My talk is {when} in {room}. I just need to respawn first.", "soon"],
  ["Still haven't rehearsed \"{talk}\". Now this.", "soon"],
  ["Talk {when}. My heart rate is already presenting.", "soon"],
  ["Shouldn't I be presenting in {room} right now?", "during"],
  ["At least I gave my talk first.", "past"],
  ["Gave my talk, lost my life. Fair trade.", "past"],
  ["Missed my talk? Read \"{talk}\" instead.", "past"],
];

const COMMENTARY: Array<[string, string, string]> = [
  ["{count} hits on {player} today. Practically a longitudinal study.", "hit_3_today", "A player is hit 3 or more times in one day"],
  ["{player}: {accuracy}% accuracy. Higher than most acceptance rates.", "accuracy_30", "Accuracy above 30%, after 10 or more shots"],
  ["{player} has hit {count} different people. A decent participant pool.", "distinct_5", "5 or more different players hit"],
  ["{player} is on a streak of {count}. Alert the programme committee.", "streak_3", "3 or more hits without being hit"],
  ["{player} hasn't been hit yet. Suspiciously well reviewed.", "untouched_3min", "Untouched after 3 minutes of play"],
  ["{count} shots, no hits. {player} is taking an exploratory approach.", "dry_8", "8 or more shots without a hit"],
  ["{player} hit back at {target}. Rebuttal accepted.", "revenge", "A revenge hit on the last player who hit them"],
  ["{player} aimed at a team-mate. Self-citation detected.", "friendly", "A shot at a team-mate"],
  ["{player} is out of ammo. The funding has run out.", "ammo_empty", "Ammunition reaches zero"],
  ["{player} found ammo. Grant approved.", "pickup_ammo", "Ammunition pickup"],
  ["{player} found health. Sabbatical granted.", "pickup_health", "Health pickup"],
  ["First hit of the game: {player}. First author, naturally.", "first_hit", "The first hit of a game"],
  ["Final hit of the game: {player}. Just made the deadline.", "last_hit", "The last hit before time runs out"],
  ["{player} has been hit {count} times. Highly cited.", "hit_5", "A player is hit 5 or more times"],
];

/** [line, award name, given to, criterion] */
const AWARDS: Array<[string, string, string, string]> = [
  ["The committee's decision is final. {player}, take a bow.", "Best Paper Award", "Highest score", "best_score"],
  ["Everyone referenced {player}. Some of them twice.", "Most Cited", "Hit the most times", "most_hit"],
  ["{player} made a lasting impression on {count} colleagues.", "Highest Impact", "Most eliminations", "most_eliminations"],
  ["Thorough, precise and slightly merciless.", "Best Reviewer", "Best accuracy, 10 or more shots", "accuracy"],
  ["{player} kept returning to their own team's work.", "Self-Citation Award", "Most shots at team-mates, if any", "friendly"],
  ["{player} published first. The field followed.", "Early Career Award", "First hit of the game", "first_hit"],
  ["{player} survived every review cycle.", "Tenure Track", "Hit the fewest times, playing the whole game", "fewest_hit"],
  ["{count} shots. Not every hypothesis can be confirmed.", "Most Exploratory", "Most shots fired", "most_shots"],
];

/** Alternatives drafted for the two rejected awards (review doc, approved 1 December 2026). [id, line, award, given to, criterion] */
const AWARD_ALTERNATIVES: Array<[string, string, string, string, string]> = [
  ["aw-4a", "{player} hit {accuracy}% of their shots. Remarkable rigour.", "Sharpest Eye", "Best accuracy, 10 or more shots", "accuracy"],
  ["aw-4b", "Precise, replicable and well aimed: {player}.", "Methods Award", "Best accuracy, 10 or more shots", "accuracy"],
  ["aw-4c", "{player} only fired when the evidence was clear.", "Most Rigorous", "Best accuracy, 10 or more shots", "accuracy"],
  ["aw-4d", "{player} hit the target again and again. Fully reproducible.", "Reproducibility Award", "Best accuracy, 10 or more shots", "accuracy"],
  ["aw-5a", "{player} took a keen interest in their own team's work.", "Team Player (Technically)", "Most shots at team-mates, if any", "friendly"],
  ["aw-5b", "{player} reviewed their own team more thoroughly than anyone.", "Internal Review Award", "Most shots at team-mates, if any", "friendly"],
  ["aw-5c", "{player} was knocked out {count} times and kept resubmitting.", "Resubmission Award", "Knocked out most often, still scored at least one hit", "resubmission"],
  ["aw-5d", "{player}'s first CHI, and already on the leaderboard.", "Best Newcomer", "The highest-scoring first-timer", "newcomer"],
];

/** New in this branch: lines using institutions from the programme. */
const INSTITUTION_CALLING = [
  "Tell {targetInstitution} that {target} won't be coming in next week.",
  "{institution} 1, {targetInstitution} 0.",
  "{target}'s head of department at {targetInstitution} has been informed.",
  "Sorry, {targetInstitution}. {target} is out of office until respawn.",
];
const INSTITUTION_LAST = [
  "Tell {institution} I'll need an extension.",
  "Someone tell {institution} I won't make the department meeting.",
  "I represented {institution} with honour. Briefly.",
  "{institution}, put this in the impact case study.",
];

/**
 * Past proceedings and attendees (review doc: "Past proceedings and attendee
 * lines"). Extra slots: {sharedPaper} {shooterVenue} {targetVenue} {venue}
 * {year} {otherPaper} {venueCount} {ordinal} {championPaper} {championWhen}
 * {championRoom}.
 */
const RELATIONSHIP: Array<[string, string, string]> = [
  ["Shot by your own co-author. Collaboration terminated.", "coauthor", "Co-authors"],
  ["{shooter} and {target} wrote \"{sharedPaper}\" together. Awkward.", "coauthor", "Co-authors"],
  ["Peer review between co-authors. Brutal.", "coauthor", "Co-authors"],
  ["Internal review at {institution} has been harsh this year.", "institution", "Same institution"],
  ["{institution} versus {institution}. Someone's getting a stern email.", "institution", "Same institution"],
  ["Two {topic} researchers enter. One leaves.", "topic", "Same topic"],
  ["{shooterVenue} 1, {targetVenue} 0.", "venue", "Different home venues"],
  ["A {shooterVenue} regular just took out a {targetVenue} regular.", "venue", "Different home venues"],
];
const EXPERIENCE: Array<[string, string, string]> = [
  ["{player}'s first CHI. Welcome, and duck.", "first_timer_hit", "A first-timer is hit for the first time"],
  ["First CHI, first hit. Welcome to the community, {player}.", "first_timer_first_hit", "A first-timer makes their first hit"],
  ["{player}'s {ordinal} year at CHI. Still dodging reviewer 2.", "chi_regular_hit", "A player with CHI papers in 4 or more years is hit"],
  ["{player} has published at {venueCount} SIGCHI venues. A true generalist.", "generalist_hit", "A player with papers at 3 or more venues makes a hit"],
];
const DISCOVERY = [
  "Liked this? {target} also published at {venue} {year}: \"{otherPaper}\".",
  "More from {target}: \"{otherPaper}\" ({venue} {year}).",
];
const CHAMPION_CALLING = [
  "{shooter} recommends \"{championPaper}\", {championWhen} in {championRoom}.",
  "{shooter} says read \"{championPaper}\". That's an order.",
];
const CHAMPION_LAST = [
  "Promise me you'll go to \"{championPaper}\" {championWhen}.",
  "My last wish: cite \"{championPaper}\".",
  "I don't have a paper here, but \"{championPaper}\" is brilliant.",
];
const ATTENDEE_LAST = [
  "No paper this year. Just here for the coffee and the laser tag.",
  "Not an author, just an enthusiast. Respawning enthusiastically.",
  "Next year, I'm submitting a paper about this.",
];
const ARCHIVE_AWARDS: Array<[string, string, string, string]> = [
  ["{player} connected with {count} institutions today.", "Community Award", "Tagged players from the most different institutions", "institutions"],
  ["Most generous reader: {player} kept \"{championPaper}\" in the spotlight.", "Most Generous Reader", "Their championed paper appeared on screen most often", "champion"],
];

export const LIBRARY: LibraryLine[] = [
  ...L("calling", "cc", CALLING),
  ...L("calling", "ci", INSTITUTION_CALLING),
  ...L("last", "lw", LAST),
  ...L("last", "li", INSTITUTION_LAST),
  ...SCHEDULE.map(([text, when], i) => ({ id: `sch-${i + 1}`, kind: "schedule" as const, text, when })),
  ...COMMENTARY.map(([text, trigger, note], i) => ({ id: `gc-${i + 1}`, kind: "commentary" as const, text, trigger, note })),
  ...AWARDS.map(([text, award, note, criterion], i) => ({ id: `aw-${i + 1}`, kind: "award" as const, text, award, note, criterion })),
  ...AWARD_ALTERNATIVES.map(([id, text, award, note, criterion]) => ({ id, kind: "award" as const, text, award, note, criterion })),
  ...RELATIONSHIP.map(([text, trigger, note], i) => ({ id: `rel-${i + 1}`, kind: "relationship" as const, text, trigger, note })),
  ...EXPERIENCE.map(([text, trigger, note], i) => ({ id: `exp-${i + 1}`, kind: "commentary" as const, text, trigger, note })),
  ...L("discovery", "xp", DISCOVERY, () => ({ note: "Under a hit card, when the hit player has archived papers" })),
  ...L("calling", "ch", CHAMPION_CALLING, () => ({ requires: "champion" as const, note: "The shooter champions a paper" })),
  ...CHAMPION_LAST.map((text, i) => ({ id: `ch-${i + 3}`, kind: "last" as const, text, requires: "champion" as const, note: "The hit player champions a paper" })),
  ...L("last", "at", ATTENDEE_LAST, () => ({ requires: "attendee" as const, note: "The hit player has no linked papers" })),
  ...ARCHIVE_AWARDS.map(([text, award, note, criterion], i) => ({ id: `aw-${i + 9}`, kind: "award" as const, text, award, note, criterion })),
];

export const LIBRARY_BY_ID = new Map(LIBRARY.map((l) => [l.id, l]));
