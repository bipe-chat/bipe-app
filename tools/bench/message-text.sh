#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-only
# Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
# Copyright 2026 Bipe contributors
# Times BipeMessageText on plain-text bodies with swiftc -O. No SwiftPM, no Xcode build.
# The HTML path needs SwiftSoup, so the script leaves it out.
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
kit="$root/ios/BipeKit/Sources/BipeKit"
sed -e '/^import SwiftSoup/d' -e '/private final class Builder/,$d' -e 's/try? Builder().parse(value)/Optional<[Run]>.none/' \
    "$kit/BipeMessageText.swift" > "$work/MessageText.swift"
echo "}" >> "$work/MessageText.swift"
cp "$root/tools/bench/message-text.swift" "$work/main.swift"
swiftc -O -swift-version 6 -o "$work/bench" "$work/MessageText.swift" "$kit/Generated/BipeMessageFormatting.swift" "$work/main.swift"
"$work/bench"
