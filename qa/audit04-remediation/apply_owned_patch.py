#!/usr/bin/env python3
"""Materialize exactly one reviewed source patch; reject unknown source or partial edits.

Used only on AUDIT04's isolated implementation branch. This is not an application
startup hook. No dependencies, schemas, financial policies or user data are changed.
"""
from pathlib import Path
import hashlib

TARGET = Path('server/sqliteApi.ts')
BEFORE = '896a9a3f89edd40d3acaa4f792a839bc89058eb7'
AFTER = '9504d7d0fb7205e5c53d51270d800ae593bc9fdc'

def blob(data: bytes) -> str:
    return hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()

raw = TARGET.read_bytes()
if blob(raw) == AFTER:
    print('OWNED_PATCH_ALREADY_PRESENT ' + AFTER)
    raise SystemExit(0)
if blob(raw) != BEFORE:
    raise SystemExit('Unknown sqliteApi source; reconcile owner changes instead of overwriting')
text = raw.decode('utf-8')
replacements = [
    ('import zlib from "node:zlib";', 'import { decodeRestorePayload, MAX_RESTORE_BYTES, RestoreInputError } from "./restoreInput.ts";', 1),
    ('if (error instanceof HttpError || error instanceof ErpValidationError) {', 'if (error instanceof HttpError || error instanceof ErpValidationError || error instanceof RestoreInputError) {', 1),
    ('const MAX_CHUNKED_UPLOAD_BYTES = 256 * 1024 * 1024;', 'const MAX_CHUNKED_UPLOAD_BYTES = MAX_RESTORE_BYTES;', 1),
    ('if (item.createdAt < cutoff) {', 'if (item.createdAt <= cutoff) {', 1),
    ('const uploadId = paramStr(req, "uploadId").trim();\n      const entry = pendingUploads.get(uploadId);', 'const uploadId = paramStr(req, "uploadId").trim();\n      prunePendingUploads();\n      const entry = pendingUploads.get(uploadId);', 2),
    ('"/workspace/:uid/restore/upload/:uploadId/commit",\n    route((req, res, db) => {', '"/workspace/:uid/restore/upload/:uploadId/commit",\n    route(async (req, res, db) => {', 1),
    ('''        let rawBuffer: Buffer = fs.readFileSync(entry.filePath);
        if (rawBuffer.length >= 2 && rawBuffer[0] === 0x1f && rawBuffer[1] === 0x8b) {
          try {
            rawBuffer = zlib.gunzipSync(rawBuffer);
          } catch {
            throw new HttpError(400, "تعذر فك ضغط ملف النسخة المضغوط (gzip).");
          }
        }''', '''        const rawBuffer = await decodeRestorePayload(fs.readFileSync(entry.filePath));''', 1),
]
for before, after, count in replacements:
    if text.count(before) != count:
        raise SystemExit('Source patch context/count changed; refusing a partial patch')
    text = text.replace(before, after)
result = text.encode('utf-8')
if blob(result) != AFTER:
    raise SystemExit('Unexpected patch result; nothing written')
TARGET.write_bytes(result)
print('OWNED_PATCH_APPLIED ' + BEFORE + ' -> ' + AFTER)
