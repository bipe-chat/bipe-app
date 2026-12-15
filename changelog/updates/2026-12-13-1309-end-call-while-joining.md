---
id: 2026-12-13-1309-end-call-while-joining
date: 2026-12-13
kind: fixed
platforms: [ios, android]
refs: [bipe#1309]
---

**Ending a call while it connects now ends it.** Before, a call that you ended during the connection could still join, switch on the microphone and show you as a member. Two quick taps on the call button no longer start two calls. A call that failed to connect no longer blocks the next call.
