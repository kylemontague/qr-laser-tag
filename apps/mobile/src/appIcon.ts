import { Alert, Platform } from "react-native";
import { secureStore } from "./storage";

/**
 * App icon editions for events. Every edition is built into the app
 * (app.json, expo-alternate-app-icons): phones can't download new icons.
 * When a player joins an event whose look names one, the app offers it once;
 * on iPhone the system also confirms the change with its own notice.
 */
export const ICON_EDITIONS: Record<string, string> = {
  Chi2027: "CHI 2027",
};

type IconLibrary = typeof import("expo-alternate-app-icons");

/** The native module, only on phones (the screen gallery runs in a browser). */
function library(): IconLibrary | null {
  if (Platform.OS === "web") return null;
  try {
    const lib = require("expo-alternate-app-icons") as IconLibrary;
    return lib.supportsAlternateIcons ? lib : null;
  } catch {
    return null;
  }
}

/** The edition in use, or null for the standard icon. */
export function currentIcon(): string | null {
  try {
    return library()?.getAppIconName() ?? null;
  } catch {
    return null;
  }
}

/** Offer an event's icon edition, once per edition. */
export async function offerIcon(icon: string | undefined, eventName: string): Promise<void> {
  const lib = library();
  const label = icon ? ICON_EDITIONS[icon] : undefined;
  if (!lib || !icon || !label || currentIcon() === icon) return;
  const asked = `qrlt.icon.asked.${icon}`;
  if (await secureStore.get(asked)) return;
  await secureStore.set(asked, "1");
  Alert.alert(
    `Use the ${label} icon?`,
    `Your home screen icon can wear ${eventName || label}'s colours. You can switch back to the standard icon from the app's home screen at any time.`,
    [
      { text: "Not now", style: "cancel" },
      { text: "Use it", onPress: () => void lib.setAlternateAppIcon(icon).catch(() => undefined) },
    ],
  );
}

/** Back to the standard icon. */
export async function standardIcon(): Promise<void> {
  try {
    await library()?.resetAppIcon();
  } catch {
    /* the standard icon stays */
  }
}
