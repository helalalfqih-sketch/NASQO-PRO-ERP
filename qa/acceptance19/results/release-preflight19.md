# Android release preflight · NASQO-PRO-ERP

Codex · قسم ترحيب المستخدم · 12 December 2026, 18:19 Asia/Aden · **Metadata checks passed, signed acceptance pending**

Local stage `a39b1d8ac0c67e5030b5f2e679901d25365fc336` differed from the observed [PR #15](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/pull/15) head [2b73d81](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/commit/2b73d8102cc4923441411e54e0cc979d9e6515b9) only in one Flutter test. The [workflow](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/2b73d8102cc4923441411e54e0cc979d9e6515b9/.github/workflows/flutter-hybrid-preview.yml#L485-L504), [matrix resolver](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/2b73d8102cc4923441411e54e0cc979d9e6515b9/scripts/resolve-upgrade-matrix.py#L111-L146) and [gate](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/2b73d8102cc4923441411e54e0cc979d9e6515b9/scripts/release_gates.py#L303-L354) were identical.

## Published baselines

The read-only [GitHub release metadata](https://api.github.com/repos/helalalfqih-sketch/NASQO-PRO-ERP/releases?per_page=12) showed five distinct uploaded APK digests with checksum assets. The two newer draft entries were excluded. The resolver's `--latest-tags` returned 1141 and 1199. Local `build_matrix` and `validate_matrix_contract` on the API digests resolved five mandatory rows. The two latest rows also require the separate pending-cost fixture. The upgraded-database purchase is mandatory on all five.

| Release | Selection | Chosen asset | Bytes | GitHub SHA-256 |
| --- | --- | --- | ---: | --- |
| [android-v1138](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/releases/tag/android-v1138) | historical | NASQO-PRO-ERP.apk | 59,580,601 | `24b199bff5bb065f5f4296d06dd4958a69b51e81ed1994fa07948617ad667350` |
| [android-v1141](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/releases/tag/android-v1141) | latest stable | NASQO-PRO-ERP.apk | 59,664,817 | `79450f26a2e08424fbf109f6a4087756c1f4ec7419eafa701b4fcb8ebe33a361` |
| [android-preview-v1170](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/releases/tag/android-preview-v1170) | historical | NASQO-PRO-ERP-1.0.170.apk | 59,901,897 | `f242cfde445e0a2406cbeba4dde4c66340340cf0031270d25f0faa236d1aea37` |
| [android-preview-v1187](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/releases/tag/android-preview-v1187) | historical | NASQO-PRO-ERP.apk | 60,019,127 | `c9a90a9ad27fd029c868c7112489d2a82d8d974ad7b9c650a9f7254b7b74ac67` |
| [android-preview-v1199](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/releases/tag/android-preview-v1199) | latest prerelease | NASQO-PRO-ERP.apk | 60,019,599 | `848f8ffdee210d1c0ed04793479fa11ee07cda1a1fdedb558a7bc5b530b14d46` |

## Identity and progression

- Expected application ID `com.indexesstore.nasqo_pro_erp` and pinned public certificate SHA-256 `649b56061f950867ad562402367787e18a76fa5a5961ad45285f384ebcc79197`. [APK configuration](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/2b73d8102cc4923441411e54e0cc979d9e6515b9/.github/workflows/flutter-hybrid-preview.yml#L374-L400) and [bundle script](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/blob/2b73d8102cc4923441411e54e0cc979d9e6515b9/scripts/build-play-bundle.sh#L5-L20) override the Flutter template version with `1.0.N` and `1000 + N`. Run number N must exceed 199 for these baselines. The [observed PR run](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48989793566) used N=283 and failed Flutter analysis/testing. Its signed jobs were skipped. No candidate version or Play Console availability is inferred.
- Signed requests default off. Local input validation required API 36 for the signed candidate, Play bundle and pending-purchase combination. Publication and key export stay disabled. [Historical run 48642289825](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48642289825) on `b915dae` showed five successful upgrades and a [successful aggregate job](https://github.com/helalalfqih-sketch/NASQO-PRO-ERP/actions/runs/48642289825/job/149512730668). That older run predates the v11 purchase requirement.

## Remaining proof

A separately authorized final revision needs five successful in-place upgrades and an aggregate gate success. Verify actual APK and manifest hashes, signer, package, increasing version codes, retained UID and database identity, v10→v11 migration and backup, 26-table history, operational Home, and the single credit purchase after restart on each device. This review used metadata only. No binaries, checksum files or keys were downloaded. No workflow, release, merge or deployment was initiated.
