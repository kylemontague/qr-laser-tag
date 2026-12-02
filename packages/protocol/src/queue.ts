import { z } from "zod";
import { EventTheme } from "./theme";

/**
 * Booth queue, over its own WebSocket (/queue). A phone signs up for a game,
 * is told when it starts, is buzzed when called, and checks in.
 */

export const QueueClientMessage = z.discriminatedUnion("type", [
  /** First message: which event's queue, and this phone's place if it has one. */
  z.object({
    type: z.literal("hello"),
    eventId: z.string().max(16),
    token: z.string().max(64).nullable().optional(),
    profileTokens: z.array(z.string().max(64)).max(10).optional(),
    /** The app's Expo push token, so the server can buzz a locked phone. */
    pushToken: z.string().max(200).nullable().optional(),
  }),
  z.object({ type: z.literal("signup"), name: z.string().min(1).max(40), singleRider: z.boolean(), pushToken: z.string().max(200).nullable().optional() }),
  z.object({ type: z.literal("checkin") }),
  z.object({ type: z.literal("leave") }),
  z.object({ type: z.literal("rejoin") }),
  z.object({ type: z.literal("single_rider"), on: z.boolean() }),
]);
export type QueueClientMessage = z.infer<typeof QueueClientMessage>;

export const QueueEntryView = z.object({
  name: z.string(),
  status: z.enum(["waiting", "called", "checked_in", "playing", "released", "done", "left"]),
  singleRider: z.boolean(),
  profileToken: z.string(),
  game: z
    .object({
      n: z.number(),
      status: z.enum(["open", "calling", "closed", "playing", "done"]),
      plannedStart: z.number(),
      callAt: z.number(),
      checkInClosesAt: z.number(),
      code: z.string().nullable(),
      gamesAhead: z.number(),
    })
    .nullable(),
});
export type QueueEntryView = z.infer<typeof QueueEntryView>;

export const BoothPublicView = z.object({
  open: z.boolean(),
  now: z.number(),
  capacity: z.number(),
  config: z.record(z.string(), z.unknown()),
  current: z.object({ n: z.number(), code: z.string().nullable() }).nullable(),
  next: z
    .object({
      n: z.number(),
      code: z.string().nullable(),
      status: z.string(),
      plannedStart: z.number(),
      checkInClosesAt: z.number(),
      called: z.array(z.string()),
      checkedIn: z.array(z.string()),
      spaces: z.number(),
    })
    .nullable(),
  waiting: z.number(),
  nextFreeStart: z.number().nullable(),
});
export type BoothPublicView = z.infer<typeof BoothPublicView>;

export const QueueServerMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("state"), token: z.string().nullable(), entry: QueueEntryView.nullable(), booth: BoothPublicView, eventName: z.string(), theme: EventTheme.optional() }),
  z.object({ type: z.literal("error"), message: z.string() }),
]);
export type QueueServerMessage = z.infer<typeof QueueServerMessage>;
