# Scanners

Players use consumer Bluetooth barcode scanners as blasters. The supported model is the **Netum NT-1228BL**; others can be added.

## Netum NT-1228BL and the Arcade Controller Kit

Scanner support builds on the [Arcade Controller Kit](https://github.com/kylemontague/arcade-controller-kit) (Apache-2.0), pinned to commit `4197f300`. `packages/controller/src/netum.ts` reuses the kit's transport-independent protocol code: the FFF0/FFF1/FFF2 Bluetooth identifiers, the stream router that separates reading-start packets (`05 F6 00 00 02 FF 03`) and command replies from scans, the reply parser and the command framing. The app talks Bluetooth through react-native-ble-plx.

Tests replay the kit's real hardware captures through the app's decoder and check the documented counts: five reading starts for five empty pulls, one for a held pull, starts plus codes for successful scans, and no command reply ever becoming a target. Command bytes are checked against captured writes.

Browsers are not used for scanners: a browser can't keep a Bluetooth connection when the screen locks.

## Counting missed shots

Out of the box the scanner reports only successful reads, so only hits count. In the app, tap **Count missed shots** before the game starts. Following the kit's manual-attempts setup, this:

1. switches the scanner to held-trigger mode over Bluetooth (`%SCMD#00#`);
2. shows the reading-start enable code (3030A31) for the player to scan with the scanner;
3. checks for 3 seconds that the scanner is silent, then asks for five pulls at a blank wall, which must produce exactly five reading starts and no reads.

Only then does a reading start count as a trigger pull. The check is repeated on each connection, since the scanner's settings can't be read back. The scanner sends no release or failed-read message, so a miss is confirmed when the 3-second shot window ends. The referee console shows each player's controller and whether misses count.

## Feedback on the scanner

The scanner has one beep, so the game uses it only for hits the server confirms. Its own read beep still sounds on every scan.

## Adding another scanner

Create a `ScannerProfile` in `packages/controller/src/profiles.ts`: the Bluetooth identifiers (or leave them out to discover them), a decoder from notification bytes to `trigger_pressed`, `trigger_released`, `target_detected` and `scan_failed`, and optionally a command encoder; then add it to `SCANNER_PROFILES`. For a scanner with a vendor SDK, wrap the SDK in an Expo module and implement `Controller` around it.

The app's **Bluetooth inspector** (from the controller screen) shows a device's services and raw notifications, which helps when writing a profile.
