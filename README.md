# bipe-app

Bipe's own messenger client for iOS (`ios/`, SwiftUI) and Android (`android/`, Jetpack Compose), built on [matrix-rust-sdk](https://github.com/matrix-org/matrix-rust-sdk). It replaces the old forked apps, archived on 26 October 2026. The decision is in [ADR 0143](https://github.com/bipe-chat/bipe/blob/main/docs/adr/0143-own-client-on-matrix-rust-sdk.md).

Licence: [AGPL-3.0-only](LICENSE) with an additional permission for app stores ([APP-STORE-PERMISSION.md](APP-STORE-PERMISSION.md)).

The native Mac feasibility target is in [`macos/`](macos/README.md). It starts with phone-approved QR linking, encrypted local storage and text messaging. Full personal/work parity is tracked in [bipe#1018](https://github.com/bipe-chat/bipe/issues/1018); Windows follows the Mac spike evidence.

Windows has a merged [SDK/core x64 proof](android/desktop-spike/README.md), [secure runtime](android/desktop-runtime/README.md) and [native Compose window](android/desktop-app/README.md). Build 805 runs on the Windows 365 test PC with phone linking, saved-account restore and a working text timeline. Feature work continues under MZ's authorization; no installer is available. Full Windows parity remains planned in [bipe#1019](https://github.com/bipe-chat/bipe/issues/1019).

iPhone Duo research, first layout changes and the device validation matrix: [docs/iphone-duo.md](docs/iphone-duo.md).

## Build

CI is the reference: `.github/workflows/ios.yml` and `.github/workflows/android.yml`.

iOS (a Mac with Xcode 27.1). The project file is generated and is not in git.

```bash
brew install xcodegen
cd ios && xcodegen generate
open Bipe.xcodeproj
```

Pick the `Bipe` scheme, the Debug configuration and an iPhone simulator, then build. CI builds Debug and Release with `CODE_SIGNING_ALLOWED=NO`.

Android (Linux or Mac, JDK 17).

```bash
cd android && ./gradlew assembleDebug
```

There are two flavours: `play` (tester and store builds, with Google Play services) and `foss` (no Google Play services). The `play` debug APK is in `android/app/build/outputs/apk/play/debug/`.

Version numbers: `node tools/version.mjs` prints the version, build number and commit. CI passes them to the build (`node ../tools/version.mjs --gradle` for Android). Without them a build shows `0.1.0 (1)`.

Generated files come from [bipe-shared](https://github.com/bipe-chat/bipe-shared) and are not edited by hand. Change the source there and run its generator (see `AGENTS.md`, "Specs and generated files").

Read the org [CONTRIBUTING.md](https://github.com/bipe-chat/.github/blob/main/CONTRIBUTING.md) before a pull request. bipe-app holds no Element code (ADR 0144, ADR 0274).
