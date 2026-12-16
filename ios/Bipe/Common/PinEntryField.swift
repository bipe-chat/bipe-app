// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

import SwiftUI

/// The field behind a PIN's cells, on the system digit keyboard.
///
/// The model can empty the PIN on the keystroke that filled it (a weak PIN). A text field keeps the typed text when
/// its binding changes inside the setter, and then every next key makes the same full PIN. So the field holds its own
/// text and takes the model's value in a later update.
struct PinEntryField: View {
    /// The model's PIN, read live.
    let pin: () -> String
    let edit: (String) -> Void
    @State private var text = ""

    var body: some View {
        TextField("", text: $text)
            .keyboardType(.numberPad)
            .textContentType(.oneTimeCode)
            .onChange(of: text) { _, typed in
                guard typed != pin() else { return }
                edit(typed)
                if pin() != typed { text = pin() }
            }
            .onChange(of: pin()) { _, _ in
                if text != pin() { text = pin() }
            }
            .onAppear { text = pin() }
    }
}
