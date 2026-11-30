import { useFonts } from "expo-font";
import { BarlowCondensed_600SemiBold, BarlowCondensed_700Bold } from "@expo-google-fonts/barlow-condensed";
import { Barlow_400Regular, Barlow_600SemiBold } from "@expo-google-fonts/barlow";

/** Same typefaces as the web pages: condensed signage type for headings and buttons. */
export function useAppFonts() {
  const [loaded, error] = useFonts({ BarlowCondensed_600SemiBold, BarlowCondensed_700Bold, Barlow_400Regular, Barlow_600SemiBold });
  return loaded || !!error; // fall back to system fonts rather than block the app
}
