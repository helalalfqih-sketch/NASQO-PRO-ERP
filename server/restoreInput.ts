import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';

/** Same ceiling as the supported uncompressed chunked upload, now enforced after gzip too. */
export const MAX_RESTORE_BYTES = 256 * 1024 * 1024;
const gunzipAsync = promisify(gunzip);

export class RestoreInputError extends Error {
  readonly status: 400 | 413;
  readonly code: 'RESTORE_TOO_LARGE' | 'RESTORE_GZIP_INVALID' | 'RESTORE_EMPTY';
  constructor(status: 400 | 413, code: RestoreInputError['code'], message: string) {
    super(message);
    this.name = 'RestoreInputError';
    this.status = status;
    this.code = code;
  }
}

function tooLarge(): RestoreInputError {
  return new RestoreInputError(413, 'RESTORE_TOO_LARGE', 'حجم النسخة بعد فك الضغط يتجاوز الحد المسموح؛ لم تتغير البيانات.');
}

/**
 * Decode at most one gzip layer without changing original file or monetary bytes.
 * maxBytes is an internal tighter budget, never sourced from an HTTP request.
 * zlib's asynchronous convenience API enforces cumulative maxOutputLength;
 * a streaming zlib instance alone would not enforce this cumulative bound.
 */
export async function decodeRestorePayload(input: Buffer, maxBytes = MAX_RESTORE_BYTES): Promise<Buffer> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_RESTORE_BYTES) {
    throw new RangeError('Invalid internal restore byte limit');
  }
  if (input.length === 0) {
    throw new RestoreInputError(400, 'RESTORE_EMPTY', 'ملف النسخة فارغ؛ لم تتغير البيانات.');
  }
  if (input.length > maxBytes) throw tooLarge();
  if (input.length < 2 || input[0] !== 0x1f || input[1] !== 0x8b) return input;
  let decoded: Buffer;
  try {
    decoded = await gunzipAsync(input, { maxOutputLength: maxBytes });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ERR_BUFFER_TOO_LARGE') throw tooLarge();
    throw new RestoreInputError(400, 'RESTORE_GZIP_INVALID', 'تعذر فك ضغط ملف النسخة المضغوط (gzip).');
  }
  if (decoded.length === 0) {
    throw new RestoreInputError(400, 'RESTORE_EMPTY', 'ملف النسخة فارغ؛ لم تتغير البيانات.');
  }
  return decoded;
}
