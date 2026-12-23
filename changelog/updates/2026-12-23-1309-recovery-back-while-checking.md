---
id: 2026-12-23-1309-recovery-back-while-checking
date: 2026-12-23
kind: fixed
platforms: [android]
refs: [bipe#1309]
---

**Back does nothing while Bipe checks your PIN during recovery.** Before, going back at that moment could send you to the start screen and then jump you to the waiting screen when the answer came.
