import { NETUM, buildResearchCommand, createNetumStreamRouter, parseNetumReply } from "arcade-controller-kit";
import type { BleLink } from "./gatt";

/** FFF0 is shared by many BLE devices; require the scanner's actual module reply too. */
export async function validateNetumConnection(link: BleLink, timeoutMs = 3000): Promise<void> {
  const chars = await link.discover();
  const notify = chars.find((c) => c.service.toLowerCase() === NETUM.service && c.uuid.toLowerCase() === NETUM.notify);
  const write = chars.find((c) => c.service.toLowerCase() === NETUM.service && c.uuid.toLowerCase() === NETUM.write);
  if (!notify || (!notify.notify && !notify.indicate) || !write || (!write.write && !write.writeWithoutResponse)) {
    throw new Error("Not a compatible Netum controller");
  }
  let buffer = "";
  let accept!: () => void;
  let reject!: (error: Error) => void;
  const reply = new Promise<void>((yes, no) => { accept = yes; reject = no; });
  // Attach rejection handling before any transport operation can suspend.
  void reply.catch(() => undefined);
  const timer = setTimeout(() => reject(new Error("Controller did not identify itself as a supported Netum")), timeoutMs);
  let unsubscribe: (() => void) | undefined;
  const decoder = new TextDecoder();
  const router = createNetumStreamRouter({
    onScanStart: () => {},
    onFrame: () => {},
    onData: ({ bytes }) => {
      buffer += decoder.decode(bytes, { stream: true });
      if (buffer.length > 2048) return reject(new Error("Invalid controller identity reply"));
      let end: number;
      while ((end = buffer.search(/[\r\n]/)) >= 0) {
        const value = buffer.slice(0, end).replace(/[\x00-\x1f\x7f]/g, "");
        buffer = buffer.slice(end + 1);
        const parsed = parseNetumReply(value);
        if (parsed?.kind === "module" && typeof parsed.value === "string" && /^NT212/i.test(parsed.value)) accept();
      }
    },
  });
  try {
    unsubscribe = await link.subscribe(NETUM.service, NETUM.notify, (bytes) => {
      router.push({ bytes, time: Date.now(), text: "", characteristic: NETUM.notify });
    });
    await link.write(NETUM.service, NETUM.write, buildResearchCommand("module").bytes, !!write.write);
    await reply;
  } finally {
    clearTimeout(timer);
    unsubscribe?.();
  }
}
