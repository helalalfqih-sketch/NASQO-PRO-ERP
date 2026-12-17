# NASQO Android printing

## Product boundary

This is an Android feature of the existing offline workspace. The baseline is
`4d46d067ede3bcd29513a38e0a830188fb623272`. The operator opens Settings → Printing
→ Printer center in the bundled React interface. The original browser print
and export paths remain available. There is one native print spool, independent
of the business and synchronization databases.

The center discovers candidates when the operator selects a transport and
starts discovery. It also supports manual endpoints, named profiles, media,
printable width, density, optional heading, footer, bundled logo and symbol,
sample preview and test output. Assign defaults separately for sales, purchases,
returns, vouchers, catalog labels and reports. The local business setup currently
exposes one branch (`main`). The host fixes that branch and refuses another
branch ID. There is no cross-branch default fallback.

* In document preview, direct print passes the saved ID. The existing PDF option
  remains separate. In the catalog, label output reads the saved item and
  selling-price settings. Pending form edits do not appear on the label.
* The existing bounded PDF report export uses the selected report route or
  opens Android's chooser if no report route exists. Browser export, save and
  share use their existing paths. A stored PDF is printed as supplied. Profile
  branding applies to locally composed output only.
* The default for automatic delivery is off. Enable it explicitly per supported
  kind in the defaults pane. Automatic sends require paired Bluetooth, a
  serial-bound USB profile or a validated IPPS destination. Editing a profile
  disables automation. TCP, plain IPP and Wi-Fi Direct need manual confirmation.
* Read the jobs pane after submission. A successful queue request means that
  the job is stored. Submitted means the transport accepted bytes, an IPP
  response acknowledged a job, or Android opened the print dialog. None of
  these observations proves that paper was printed. No automatic repeat follows
  an interrupted or ambiguous send.

## Device compatibility and evidence boundaries

`IMPLEMENTED_UNVERIFIED` denotes an implemented path without model-specific
physical output evidence. Unit and emulator checks do not promote a device.
`BLOCKED` denotes missing prerequisites. `UNSUPPORTED` denotes a deliberately
excluded combination. `VERIFIED` requires evidence appropriate to the stated
scope. Consult the linked Actions run on the exact source revision for software
execution, including failures, before considering even software acceptance.

| Transport | Status for printer delivery | Scope and limitations |
| --- | --- | --- |
| Android USB Host / USB OTG | IMPLEMENTED_UNVERIFIED | Printer class 7, subclass 1, protocol 1 or 2, a single unambiguous bulk OUT. USB-C and Micro USB need working host wiring, sufficient power and Android host support. No connector detection by model. |
| Bluetooth Classic | IMPLEMENTED_UNVERIFIED | Paired device, secure RFCOMM SPP. Select the exact command language manually. |
| Bluetooth LE | IMPLEMENTED_UNVERIFIED | Paired Zebra Link-OS ZPL profile only. Discover and check service, characteristic and writable properties before use. |
| TCP over Wi-Fi or Ethernet | IMPLEMENTED_UNVERIFIED | Local unicast IPv4 only, ports 9100–9102, DNS-SD service `_pdl-datastream._tcp`. Raw output is plaintext. |
| Wi-Fi Direct | IMPLEMENTED_UNVERIFIED | Join through Android settings first. Requires an existing group with the printer as remote owner and a matching local route. No autonomous pairing or arbitrary peer scan. |
| IPP / IPPS | IMPLEMENTED_UNVERIFIED | DNS-SD `_ipp._tcp` or `_ipps._tcp`. Port 631 or 443 for IPPS. No redirects or credentials. Trusted IP-matching certificate and TLS 1.2+ for IPPS. |
| Android Print Framework | IMPLEMENTED_UNVERIFIED | PDF PrintDocumentAdapter and operator chooser. Depends on installed services. The chooser owns subsequent cancellation and selection. |
| Manufacturer SDK | BLOCKED | Native extension contract provided. No vendor SDK, proprietary driver or licensed model is bundled. |
| Arbitrary GATT, unpaired scanning, IPP-over-USB, USB serial bridges, WAN, VPN, discovery by subnet scan | UNSUPPORTED | No generic raw-device, arbitrary URL or driver API exposed. |

| Language | Status for printer delivery | Encoding and media |
| --- | --- | --- |
| ESC/POS | IMPLEMENTED_UNVERIFIED | GS v 0 compatible raster, 58/80/112 mm. No unsolicited cash drawer or cutter commands. |
| ESC/P | IMPLEMENTED_UNVERIFIED | 24-pin ESC * mode 39, 180 dpi raster, rolls or A4/A5. |
| TSPL | IMPLEMENTED_UNVERIFIED | Monochrome BITMAP, labels or rolls. |
| ZPL | IMPLEMENTED_UNVERIFIED | Hex graphic fields, labels or rolls. |
| CPCL | IMPLEMENTED_UNVERIFIED | 203 dpi, at most 832 dots, label mark clearance, labels or rolls. |
| IPP | IMPLEMENTED_UNVERIFIED | Get-Printer-Attributes followed by one PDF Print-Job only if supported and available. |
| PDF | IMPLEMENTED_UNVERIFIED | Arabic Android layout, mixed Unicode, page numbers, custom labels, 58/80/112 mm rolls, A4 and A5. Preview via PdfRenderer. Physical paper and fonts need observation. |

Roll presets (384, 576 and 832 dots at 203 dpi) are editable starting points.
Read the device's self-test for its actual printable width and emulation.
Label range is 20–112 mm by 15–250 mm. Invalid combinations and symbols that
cannot fit fail explicitly. Rendering uses the Android font fallback chain,
bounded 96-row strips and monochrome graphics. Non-PDF devices never interpret
invoice text as printer commands. Code 128 accepts printable ASCII up to 80
characters. QR supports UTF-8 up to the renderer limit. Historical amounts
retain extra decimal precision. No conversion, tax calculation or new posting
is performed by the print subsystem.

## Security and lifecycle

The React `printerAction` command is scoped to the local workspace. Dart
allowlists fields by operation. Web content cannot call internal enqueue,
post-commit or replacement operations, select an arbitrary file, submit native
code or send raw command bytes. Android validates profiles again and shows
native consent for destination changes, routing, history purge and reprints.
Profiles, print data and routes reside under the app's private
`noBackupFilesDir/nasqo-print-v1`. They are excluded from accounting backup,
synchronization and Android auto backup. The sandbox uses Android device storage
protection. No separate print-specific encryption key is created.

Dart reads committed, undeleted entries with a matching journal and currency
inside a read transaction. Stock rows come from stored posting lines and net
amounts plus tax must reconcile to the ledger. Free lines use the existing
reader. Unposted drafts, review archives and unresolvable historical entries
are refused. A post-commit callback validates the committed operation key,
outbox time and persisted result ID. It never reposts, changes counters or
delays accounting success for printer availability. A process death between
accounting commit and print enqueue can leave a document requiring a manual
first print. No inferred historical jobs are backfilled.

There are limits of 32 profiles, 16 active jobs, 100 total retained jobs,
64 MiB combined retained payloads, 1 MiB JSON, 16 MiB per PDF or raster stream,
48 spool pages, 1,500 item rows and 60 million raster pixels. A single worker
processes jobs while the host is attached. Reopening the app resumes safe
queued jobs. There is no background wake lock or cloud worker. A durable
`sending` marker is written before transmission. Process death after that
marker becomes `uncertain`. An earlier interrupted render returns to `queued`.
Attempts are bounded by a watchdog. Retry is operator-driven, only for a
pre-write failure on an unchanged profile, up to three attempts. Superseded
jobs cannot be retried. A reprint creates a separate job and requires native
confirmation. The history copy remains immutable. Cancellation cannot recall
bytes already given to a device.

Original document identities use the branch, type and saved ID. Changed
revisions require fresh consent. Label fingerprints also cover printed item
contents. Reports use exact PDF bytes, so independently regenerated files with
different metadata can have different identities. Clearing history removes
finished payloads but keeps one-way duplicate guards. A workspace replacement
blocks new jobs, requires pending jobs to finish or be cancelled, and on
success removes old print history, duplicate guards and default routes. A
rejected replacement preserves them. An interrupted replacement is treated
as potentially completed on the next cold start, favoring confidentiality.
Device profiles remain available for explicit reassignment.

The app uses the existing network permission, network and Wi-Fi state access
for local binding and existing Direct group inspection, legacy Bluetooth
through API 30, and runtime BLUETOOTH_CONNECT for paired printers from API 31.
USB permission is requested for a selected attachment. The receiver checks
actual USB permission rather than trusting intent extras. No scan, location,
storage or permanent USB intent handler is added. Unencrypted printer protocols
require a trusted private network. The IPPS adapter rejects untrusted
certificates. No invoice payloads are logged or placed in intent extras.

## Extending the host

Implement `PrinterProfiles.Manufacturer` in the native application, provide a
fixed key, bounded discovery and capability validation, then pass an instance
to the PrintEngine constructor. Register only reviewed adapters and corresponding
UI choices. Never accept executable class names from WebView. Check cancellation,
arm interruptible resources, call `PrintControl.starting()` before the first
possible payload write and release everything even on error. Do not retry an
ambiguous send. Add model-specific tests and record a real sample before
claiming a verified printer.

The only new library is [ZXing Core 3.5.3](https://github.com/zxing/zxing/tree/zxing-3.5.3/core)
at upstream revision `f0f1a94439db0300ff0c4618f4e0a41aa630aeac`, Apache-2.0.
The license and notice ship in the Android assets. This maintenance-mode
library has no new runtime transitive dependency here. Java 8 compatibility
was checked against Android stubs. Only bounded QR and Code 128 encoding runs
in the application. Decode assertions run only in the test package. The
dependency adds no service or runtime permission. CI logs the downloaded JAR
and debug APK sizes. A release-size delta is not inferred from debug builds.
The BLE allowlist uses the [Zebra Link-OS application note, pp. 5–6](https://www.zebra.com/content/dam/support-dam/en/documentation/unrestricted/application-notes/AppNote-BlueToothLE-v4.pdf).
A matching GATT service authenticates neither brand nor physical delivery.

## Validation and rollback

[Android offline printing acceptance](../.github/workflows/android-print-acceptance.yml)
runs a Web build, protected runtime checks, the hybrid UI, financial regressions,
Flutter analysis and the project's audit suite. The audit script preserves its
existing exclusions of the deferred late-return suite and two private historical
fixture suites. It builds only debug app and instrumentation APKs. The emulator
jobs run the existing home regression on API 30 and 36, inject isolated
test-only adapters via instrumentation and compare typed SQLite snapshots.
The live bridge test deliberately exercises an absent USB destination, checks
preview persistence after cold restart and fails if transmission is claimed.

First physical target, **Xprinter XP-C260M** — **BLOCKED** until attached.

1. Use an isolated Android test installation with invented records and the
   same verified debug APK digest. Record OS, firmware, host cable, power,
   printer self-test emulation and width. Do not use a live business workspace.
2. Select USB discovery. Compare VID 0x1FC9 (8137), PID 0x2016 (8214),
   printer class, OUT 1, IN 2 and 64-byte packet size with the actual USB
   descriptor. The adapter selects bulk OUT by type and direction dynamically.
   It does not depend on these IDs or require an IN endpoint.
3. Deny access and confirm that nothing is sent. Select again and grant
   access. Configure 80 mm and only the protocol and dot width established
   by the self-test. Review the sample and print one copy.
4. Use an Arabic synthetic sale with a mixed-script item, fractional quantity,
   discount, tax and multi-page content. Compare amounts, company, number,
   alignment, page boundaries, logo, QR and barcode against the preview.
   Scan the physical symbols. Record the print and an operator observation.
5. Disconnect before transmission and mid-job. Confirm that no ambiguous
   copy replays, including after a restart. Confirm a deliberate reprint.
   Compare financial rows, stock and numbering before and after. Repeat on
   each additional protocol, printer family and transport claimed.
6. Keep physical evidence separate from automated evidence. Include source SHA,
   APK hash, synthetic fixture, device model, interface, denial and grant,
   paper observation, code scans and exact accounting comparison.

To stop automatic sends, remove the default routes and cancel outstanding
jobs. Review uncertain jobs before reprinting. For a code rollback revert the
feature branch commits together in reverse order on a separate branch and
rerun the original build checks. Keep the private spool until its delivery
history has been reviewed. No accounting schema rollback is required.
