import { useFonts } from "expo-font";
import { BarlowCondensed_600SemiBold, BarlowCondensed_700Bold } from "@expo-google-fonts/barlow-condensed";
import { Barlow_400Regular, Barlow_600SemiBold } from "@expo-google-fonts/barlow";
import { Rubik_400Regular, Rubik_600SemiBold, Rubik_700Bold, Rubik_800ExtraBold_Italic } from "@expo-google-fonts/rubik";
import { AtkinsonHyperlegible_400Regular, AtkinsonHyperlegible_700Bold } from "@expo-google-fonts/atkinson-hyperlegible";

/**
 * Same typefaces as the web pages: Barlow for QR Laser Tag's own look, and
 * those an event's look can choose (Rubik for CHI 2027, Atkinson Hyperlegible),
 * bundled so nothing downloads mid-game.
 */
export function useAppFonts() {
  const [loaded, error] = useFonts({
    BarlowCondensed_600SemiBold, BarlowCondensed_700Bold, Barlow_400Regular, Barlow_600SemiBold,
    Rubik_400Regular, Rubik_600SemiBold, Rubik_700Bold, Rubik_800ExtraBold_Italic,
    AtkinsonHyperlegible_400Regular, AtkinsonHyperlegible_700Bold,
  });
  return loaded || !!error; // fall back to system fonts rather than block the app
}
