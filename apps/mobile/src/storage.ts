import * as SecureStore from "expo-secure-store";
import type { KeyValueStore } from "@qrlt/gateway";
import { storageKey } from "./storageKey";

/** Resume tokens survive app restarts so a player can rejoin the same game. */
export const secureStore: KeyValueStore = {
  get: (k) => SecureStore.getItemAsync(storageKey(k)),
  async set(k, v) {
    if (v === null) await SecureStore.deleteItemAsync(storageKey(k));
    else await SecureStore.setItemAsync(storageKey(k), v);
  },
};
