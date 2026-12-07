import { ALLOWED_MIME_TYPES } from '../files/common/constants';

/** file-type needs at most this many bytes to identify a file */
export const MAGIC_BYTES_LENGTH = 4100;

// .doc, .xls and .ppt share one container format, which file-type reports as
// application/x-cfb without telling them apart
const LEGACY_OFFICE_TYPES = new Set([
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
]);

const ALLOWED_TYPES = new Set<string>(ALLOWED_MIME_TYPES);

export type FileTypeCheck =
  | { allowed: true; contentType: string }
  | { allowed: false; detected: string | null };

export async function detectMimeType(
  bytes: Uint8Array,
): Promise<string | undefined> {
  const { fileTypeFromBuffer } = await import('file-type');

  const result = await fileTypeFromBuffer(bytes);

  return result?.mime.split(';')[0].trim();
}

// decides from the detected type
// an allowed filetype gets the content type it should be stored with
export function checkFileType(
  declared: string,
  detected: string | undefined,
): FileTypeCheck {
  // plain text has no magic bytes, so it's the only type allowed undetected
  if (!detected) {
    return declared === 'text/plain'
      ? { allowed: true, contentType: declared }
      : { allowed: false, detected: null };
  }

  if (detected === 'application/x-cfb') {
    return LEGACY_OFFICE_TYPES.has(declared)
      ? { allowed: true, contentType: declared }
      : { allowed: false, detected };
  }

  return ALLOWED_TYPES.has(detected)
    ? { allowed: true, contentType: detected }
    : { allowed: false, detected };
}
