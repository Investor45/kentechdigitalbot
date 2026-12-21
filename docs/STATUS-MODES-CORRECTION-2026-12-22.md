# Restore status on semantics

Supersedes the on-to-no-dl normalization documented in STATUS-FIX-2026-12-22.md. That change removed the legacy download-enabled path from `.status on`, which was inappropriate for owners expecting downloaded statuses in private chat.

`.status on` now stores true, `.status off` stores false, and `.status no-dl` stores no-dl. Setvar's on alias uses the same true value. This restores routing into the existing legacy download/forward handler; actual media download/private delivery has not been verified. Existing saved no-dl preferences are deliberately not silently changed. Owners wanting downloads must issue `.status on` after updating.

25 Node tests passed: status-setting, variable-command, status-viewer and connection-policy suites. The status-setting suite invokes the actual misc.js registration/handler and verifies persisted modes and per-instance ID. Socket receipts and legacy routing use isolated fixtures; no live WhatsApp test was performed.

The owner's active bot diagnostics still reported raw_statuses=0. The owner also reported inability to see the test status. If this means the post is absent from the linked account's main WhatsApp Updates list, review the posting audience and contact visibility first. The absence of a status event prevents both automated receipts and forwarding. This patch does not claim to solve that delivery failure.
