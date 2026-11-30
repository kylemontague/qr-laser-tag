import { registerRootComponent } from "expo";
import App from "./App";

// EXPO_PUBLIC_GALLERY=1 renders the design preview instead of the app.
registerRootComponent(process.env.EXPO_PUBLIC_GALLERY === "1" ? require("./gallery/Gallery").default : App);
