// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: APP-STORE-PERMISSION.md (AGPL section 7)
// Copyright 2026 Bipe contributors

import Foundation

// One timeline rebuild parses the text of every loaded message. Run: tools/bench/message-text.sh
let plain = [
    "oi, tudo bem?", "Chego já", "kkkkkkkk muito bom", "Pode ser amanhã de manhã? Eu passo aí depois do trabalho.",
    "👍", "Valeu!", "Então fica combinado, qualquer coisa me avisa. Abraço",
    "Reunião às 17:30 na sala 2", "Foram R$ 45,90 no total", "Segue o resumo da semana: entregamos o que faltava e o cliente aprovou.",
]
let linked = [
    "olha isso https://bipe.chat/versoes/ (muito bom).", "manda para contato@bipe.chat", "me liga: +55 11 91234-5678",
    "WWW.exemplo.com.br!", "cpf 12345678901 e (11) 3333-4444",
]
// 19 of 20 messages carry no link.
let corpus = (0..<1000).map { $0 % 20 == 0 ? linked[($0 / 20) % linked.count] : plain[$0 % plain.count] + " " + String($0 % 7) }

nonisolated(unsafe) var digest: UInt64 = 1469598103934665603
func mix(_ text: String) { for byte in text.utf8 { digest = (digest ^ UInt64(byte)) &* 1099511628211 } }
for body in corpus + linked + plain {
    for run in BipeMessageText(body: body).runs { mix(run.text); mix("|"); mix(run.link ?? "-") }
}

var times: [Double] = []
var runs = 0
for _ in 0..<31 {
    let start = clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID)
    for body in corpus { runs &+= BipeMessageText(body: body).runs.count }
    times.append(Double(clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) - start) / 1e6)
}
times.sort()
print(String(format: "messages %d  CPU median %.3f ms  p90 %.3f ms  per message %.2f us  digest %016llx",
             corpus.count, times[15], times[27], times[15] * 1000 / Double(corpus.count), digest))
