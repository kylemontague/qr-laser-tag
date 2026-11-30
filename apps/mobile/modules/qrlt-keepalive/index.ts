import { requireOptionalNativeModule } from "expo";

interface QrltKeepAliveNative {
  start(title: string, text: string): boolean;
  stop(): boolean;
  isRunning(): boolean;
}

/** Null on iOS (no equivalent) and in builds without the native module. */
export const KeepAliveNative = requireOptionalNativeModule<QrltKeepAliveNative>("QrltKeepAlive");
