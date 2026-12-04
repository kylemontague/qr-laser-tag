# Scanners

Players use consumer Bluetooth barcode scanners as blasters. The supported model is the **Netum NT-1228BL**; others can be added.

## Netum NT-1228BL and the Arcade Controller Kit

Scanner support builds on the [Arcade Controller Kit](https://github.com/kylemontague/arcade-controller-kit) (Apache-2.0), pinned to commit `4197f300`. `packages/controller/src/netum.ts` reuses the kit's transport-independent protocol code: the FFF0/FFF1/FFF2 Bluetooth identifiers, the stream router that separates reading-start packets (`05 F6 00 00 02 FF 03`) and command replies from scans, the reply parser and the command framing. The app talks Bluetooth through react-native-ble-plx.

Tests replay the kit's real hardware captures through the app's decoder and check the documented counts: five reading starts for five empty pulls, one for a held pull, starts plus codes for successful scans, and no command reply ever becoming a target. Command bytes are checked against captured writes.

Browsers are not used for scanners: a browser can't keep a Bluetooth connection when the screen locks.

The event team prepares each controller in **Event team setup** on the app's home screen: scan the **Bluetooth transmission** setup barcode, then the **BLE mode** barcode from the Netum manual (also bundled with Arcade Controller Kit). A flashing blue light means disconnected; solid means connected. Connect inside the app rather than pairing as a keyboard in Android Settings. The advertised name can vary, for example `NT barcode scanner`; discovery never requires a particular name. Android's general discovery path is selected automatically for players.

Players tap **Find controller**. Candidates are prioritized by service/name hints and signal strength, then must expose the required notifying/writable FFF0/FFF1/FFF2 channels and return the NT212-family hardware identity to the kit's module query. A shared UART service or a matching name alone is insufficient. No settings or cues are sent to candidates that fail this check. The controller beeps three times at high volume and lights its scanner for a bounded three-second attempt, then restores held-trigger mode. Players never choose from a conference-wide Bluetooth list.

## Counting missed shots

The event team enables reading-start reporting once, using **Configure and check trigger reporting**. Following the kit's manual-attempts setup, this diagnostic:

1. switches the scanner to held-trigger mode over Bluetooth (`%SCMD#00#`);
2. shows the reading-start enable code (3030A31) for the helper to scan;
3. checks for 3 seconds that the scanner is silent, then asks for five pulls at a blank wall, which must produce exactly five reading starts and no reads.

Players do a shorter practice on each new connection: scan a unique target on their own phone, release the trigger, then squeeze once at an empty target. The first action proves the controller in their hand is connected to that phone; the second verifies a miss produces a reading-start event. Both actions must report one reading start, with no repeat starts or late decode on the miss. Only then are misses enabled. Setup/practice input is isolated from gameplay, and a failed practice sends the player to a helper. There is no verified query for effective scan/trigger-reporting mode; a successful BLE write or firmware reply cannot replace this observation.

The scanner sends no release or failed-read message, so gameplay still confirms a miss when the three-second shot window ends. The referee console shows each player's controller and whether misses count.

## Feedback on the scanner

The scanner is loud for identification and muted after successful pairing/practice. During play the shooter's phone sounds once on the trigger pull; the target's phone sounds on confirmed damage or elimination. There are no scanner hit beeps and no extra shooter hit sound (success haptics remain). Remote beep/unmute requests cannot override the muted play state.

**Play again** retains the muted controller and its practice result. **Finish and return controller** restores high beeper volume before attempting the kit's power-off command, then disconnects in a `finally` cleanup even if a write fails. The app reports release, not confirmed physical power-off. Abandoned pairing restores held-trigger mode and high volume before disconnecting, so another player can identify that controller. A radio loss prevents outgoing restoration; the next connection explicitly sets high volume before beeping. Writes are serialized to prevent a late mute from overriding the restored state.

## Adding another scanner

The player flow is intentionally restricted to the Netum profile. To support another family, implement and test its `ScannerProfile`, identity validation, decoder and safe onboarding/release commands, then explicitly add it to the player flow. Generic/Nordic profiles remain internal controller-library examples and are not player options.

The app's **Bluetooth inspector** (from the controller screen) shows a device's services and raw notifications, which helps when writing a profile.
