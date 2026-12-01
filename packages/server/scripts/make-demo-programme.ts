/**
 * Writes a small, entirely fictional conference programme in the SIGCHI
 * export format (schemeVersion 7), for demos, screenshots and tests without
 * real people's names.
 *
 *   npm run demo-programme -w @qrlt/server -- [out.json] [startDate]
 */
import { writeFileSync } from "node:fs";

const out = process.argv[2] ?? "demo-programme.json";
const TZ = "America/New_York";
/** Local midnight in the conference time zone, whatever the daylight saving rules that day. */
function localMidnight(date: string, timeZone: string): number {
  // At noon UTC the conference clock reads `hour`, so its UTC offset is hour - 12.
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(new Date(`${date}T12:00:00Z`)));
  return Date.parse(`${date}T00:00:00Z`) + (12 - hour) * 3_600_000;
}
const day0 = localMidnight(process.argv[3] ?? "2027-05-10", TZ); // conference day 1, Pittsburgh
const H = 3_600_000;

const institutions = [
  ["University of Example", "Exampleton", "United Kingdom"],
  ["Northfield Institute of Technology", "Northfield", "United States"],
  ["Lakeside University", "Lakeside", "Canada"],
  ["Coastal College of Design", "Porthaven", "Australia"],
  ["Hilltop Research Lab", "Hilltop", "Germany"],
  ["Riverside Polytechnic", "Riverside", "Japan"],
];
const people = [
  "Alex Example", "Sam Sample", "Priya Placeholder", "Jordan Testcase", "Mei Mockup", "Tom Prototype",
  "Camila Draft", "Kai Fixture", "Noor Variable", "Ola Stub", "Ravi Persona", "Lena Wireframe",
].map((n, i) => ({ id: 9001 + i, firstName: n.split(" ")[0], lastName: n.split(" ")[1], inst: institutions[i % institutions.length]! }));

const papers = [
  ["Designing for Slow Play: Tangible Timers in Shared Spaces", [0, 1], 1, 10.5, "Slow Technology", "BEST_PAPER"],
  ["Reviewer Two Is Watching: A Field Study of Peer Review Anxiety", [2, 3, 0], 1, 14, "Research Practices", null],
  ["Barcode Blasters: Repurposing Retail Scanners for Active Play", [4, 5], 2, 9, "Playful Interaction", "HONORABLE_MENTION"],
  ["Hearing the Room: Ambient Sound Cues for Remote Meetings", [6, 7], 2, 11, "Remote Collaboration", null],
  ["Where Did My Afternoon Go? Visualising Meeting Overload", [8, 9, 1], 3, 9, "Personal Informatics", null],
  ["Paper Prototypes Forever: Low-Fidelity Methods in Industry", [10, 11], 3, 14, "Design Methods", null],
  ["Lanyards as Interfaces: Wearable Codes at Academic Conferences", [3, 6], 4, 10.5, "Playful Interaction", null],
] as const;

const rooms = [
  { id: 501, name: "Room 301", setup: "THEATER", typeId: 1, capacity: 200 },
  { id: 502, name: "Room 302", setup: "THEATER", typeId: 1, capacity: 150 },
];
const timeSlots: object[] = [];
const sessions: object[] = [];
const contents: object[] = [];
papers.forEach(([title, authors, day, hour, sessionName, award], i) => {
  const start = day0 + (day - 1) * 24 * H + hour * H;
  timeSlots.push({ id: 700 + i, type: "SESSION", startDate: start, endDate: start + 1.5 * H });
  sessions.push({ id: 800 + i, name: sessionName, typeId: 1, roomId: rooms[i % 2]!.id, chairIds: [], contentIds: [900 + i], timeSlotId: 700 + i, source: "DEMO" });
  contents.push({
    id: 900 + i, typeId: 1, title, isBreak: false, trackId: 1, tags: [], keywords: [], sessionIds: [800 + i], eventIds: [],
    abstract: "A fictional paper for demonstrating QR Laser Tag.",
    authors: authors.map((a) => ({ personId: people[a]!.id, affiliations: [{ institution: people[a]!.inst[0], city: people[a]!.inst[1], country: people[a]!.inst[2] }] })),
    addons: { doi: { name: "doi", title: "Open in ACM DL", type: "doiLink", url: `https://doi.org/10.1145/0000000.${1000 + i}` } },
    ...(award ? { award } : {}),
  });
});

const file = {
  schemeVersion: 7,
  cc_licence: "Fictional demonstration data, free to use.",
  conference: { id: 1, shortName: "DEMO", year: 2027, name: "Demo Conference 2027", fullName: "A Fictional Conference for Demonstrating QR Laser Tag", startDate: day0, endDate: day0 + 4 * 24 * H, location: "Pittsburgh, PA, USA", timeZoneOffset: -240, timeZoneName: TZ },
  publicationInfo: { version: 1 },
  rooms,
  tracks: [{ id: 1, name: "Papers" }],
  contentTypes: [{ id: 1, name: "Paper", displayName: "Papers" }],
  timeSlots,
  sessions,
  events: [],
  contents,
  people: people.map((p) => ({ id: p.id, firstName: p.firstName, lastName: p.lastName, middleInitial: "", affiliations: [] })),
  recognitions: [],
};
writeFileSync(out, JSON.stringify(file, null, 1));
console.log(`Wrote ${out}: ${people.length} people, ${contents.length} papers`);
