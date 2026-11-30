import * as SecureStore from "expo-secure-store";
import type { KeyValueStore } from "@qrlt/gateway";

/** Resume tokens survive app restarts so a player can rejoin the same game. */
export const secureStore: KeyValueStore = {
  get: (k) => SecureStore.getItemAsync(k),
  async set(k, v) {
    if (v === null) await SecureStore.deleteItemAsync(k);
    else await SecureStore.setItemAsync(k, v);
  },
};
