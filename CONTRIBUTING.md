# Contributing

Thank you for helping. Issues and pull requests are welcome.

## Before you start

- Run `npm run check` (typecheck and tests) before opening a pull request; GitHub runs it too.
- [TESTING.md](TESTING.md) explains the manual tests, and [docs/architecture.md](docs/architecture.md) how the code fits together.
- Keep the design principles: the server decides everything, codes carry no game state, and no event is ever invented.
- Never commit real people's data. Use the fictional demo programme (`npm run demo-programme -w @qrlt/server`).

## Licensing your contribution

QR Laser Tag is licensed under the AGPL 3.0 or later, with the additional terms in [ADDITIONAL-TERMS.md](ADDITIONAL-TERMS.md). So that the project can stay free while its maintainers can still offer commercial licences for uses the AGPL doesn't suit, contributions come with this agreement:

> By submitting a contribution, I confirm that I have the right to do so, and I license it to the project under the AGPL 3.0 or later, and grant the QR Laser Tag copyright holders a perpetual, worldwide, non-exclusive, royalty-free licence to use, modify and relicense my contribution, including under other licence terms.

Add a line saying "I agree to the contribution terms in CONTRIBUTING.md" to your pull request description.
