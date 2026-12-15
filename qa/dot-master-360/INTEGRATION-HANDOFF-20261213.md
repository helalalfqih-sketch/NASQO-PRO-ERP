# Dot work preservation and integration handoff — 13 December 2026

Owner requested integration so completed Dot work is not lost. This isolated development integration merges the exact PR #59 source history and campaign evidence history; it is NOT production approval, an independent acceptance decision, a merge of PR #59 into its shared target, or a release candidate approval.

- PR #30 base: 4001cbcae9700e0a0445cdefca27bcb046de5f18
- PR #59 source parent: f5bae7667f943ae6325052f69b1be2c30acaf3f8
- Dot evidence parent: af0ce57acaefeb35f453cf307aaf8ccfc6661d16
- Source tree before evidence union: 30eaa55a2adf06b40ae6d93474bcf05eaa8d9fd9
- Evidence blobs copied verbatim by Git object identity: 179
- Main at preservation: 0336af94f47885fbe9b0d9f676ee2832c88f1207
- Original source and evidence branches remain untouched. Preserve original 17 source commits, all evidence commits, and original test assertions. Do not delete either branch until independent review and downstream integration are verified.

## Acceptance boundaries

Latest Dot handoff reports 81 passing host tests, 0 failures and 5 unavailable-fixture skips (86 listed), successful TypeScript/runtime/Web/Hybrid builds. These are scoped claims, not a full release or installed Android pass. Latest exact-source CI 49103209549 is pending at the observed checkpoint; older editor CI 49102924332 is separate. The existing mandatory architecture and backup-message oracles returned 19 pass / 2 fail locally on both the prior baseline and editor head. Preserve both assertions and resolve their actual semantic expectations with independent review; do not weaken tests to obtain green CI. Historical valuation and missing eligible cost remain open. The latest source adds a Web purchase-price editor and a proposed Android fail-closed import guard; native persistence is not complete and the Flutter guard must be tested. Full UI, device, Profile, original browser matrix, and signed upgrade acceptance remain outstanding. No new release approval, signing, publication or customer data mutation.

## Next integration actions

1. Review exact latest source CI and independently validate mandatory failures. Do not assume old passing evidence applies to the merged tree.
2. Carry the source delta into the approved unified candidate after resolving PR20/PR30 divergence and overlapping changes; do not overwrite existing contributions.
3. Ensure focused pricing tests execute on the actual integration branch, not solely the Dot branch (the current workflow has a branch-specific condition). Review workflow scope and re-run no-release CI; no mandatory test may be silently omitted.
4. Close only independently proven requirements. Preserve the 9/28 registry state until the authoritative owner verifies a change. Main, signing, deployment, and Google Play remain NO-GO.

Actual evidence: [campaign handoff](./20261213-final-acceptance/HANDOFF.md). Source and evidence histories are intentionally retained in the merge parents.
