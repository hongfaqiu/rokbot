/**
 * Host image delivery for issue #100.
 *
 * GenerateImage succeeds and writes the PNG under the agent's `assets/` directory, but it only
 * hands the model a path to re-attach with SendToUser. On a self-hosted Host the model often does
 * not attach it, so the user never sees the image: the tool result carried no attachable media,
 * the transcript stayed empty, and the bot reported a generation failure and retried.
 *
 * This module makes the Host deliver the generated image itself: the asset is copied into the
 * agent's `attachments/` folder (what nginx and the Library serve) and reported as a send-message
 * entry, while the GenerateImage tool result carries the image inline from the same bytes.
 */

const EXTENSION_BY_MIME = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const IMAGE_MIME_BY_EXTENSION = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/** Every extension the upstream base64 helpers look up in a table; an unknown one used to throw. */
const KNOWN_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.jfif', '.webp', '.avif', '.gif', '.bmp', '.tif', '.tiff',
  '.heic', '.heif', '.svg', '.ico', '.pdf', '.json', '.txt', '.html', '.htm', '.css', '.js',
  '.xml', '.csv', '.md',
]);

/** True when `extension` (e.g. `.png`) is one the upstream mime helpers recognise. */
export function isKnownPathExtension(extension) {
  if (typeof extension !== 'string') return false;
  return KNOWN_EXTENSIONS.has(extension.trim().toLowerCase());
}

export function imageMimeTypeForPath(path) {
  if (typeof path !== 'string') return 'image/png';
  const dot = path.lastIndexOf('.');
  const extension = dot >= 0 ? path.slice(dot).toLowerCase() : '';
  return IMAGE_MIME_BY_EXTENSION[extension] ?? 'image/png';
}

/** The `generated-<n>.<ext>` name of a path under `<agentDir>/assets/`, or null for any other path. */
export function generatedImageAssetName(agentDir, filePath) {
  if (typeof agentDir !== 'string' || agentDir.length === 0 || typeof filePath !== 'string') return null;
  const prefix = `${agentDir}/assets/`;
  if (!filePath.startsWith(prefix)) return null;
  const name = filePath.slice(prefix.length);
  if (name.length === 0 || name.includes('/') || !/^generated-\d+\.[A-Za-z0-9]+$/.test(name)) return null;
  return name;
}

/**
 * The image bytes available for a GenerateImage result: the service's own bytes, or the saved
 * `assets/generated-*.png` file the user already has on disk.
 */
export function readGeneratedImageBytes(result, readFileSync) {
  if (Buffer.isBuffer(result?.bytes)) return result.bytes;
  if (result?.bytes instanceof Uint8Array) return Buffer.from(result.bytes);
  const filePath = typeof result?.filePath === 'string' ? result.filePath : '';
  if (filePath.length === 0) return null;
  try {
    const bytes = readFileSync(filePath);
    return bytes.length > 0 ? bytes : null;
  } catch {
    return null;
  }
}

export function generatedImageExtension(mimeType) {
  const normalized = typeof mimeType === 'string' ? mimeType.split(';', 1)[0].trim().toLowerCase() : '';
  return EXTENSION_BY_MIME[normalized] ?? 'png';
}

/**
 * Issue #100 follow-up: the reporter's Host log said nothing when an image that had already been
 * generated and saved never reached the chat, so there was no way to tell which field broke. Every
 * stage of the delivery path has a stable label, and a failure logs one grep-able line carrying the
 * error's identity, the first stack frames, and a snapshot of the fields the stage was working with.
 */
export const IMAGE_DELIVERY_STAGES = Object.freeze({
  SAVE_IMAGE: 'save-image',
  COPY_TO_ATTACHMENTS: 'copy-to-attachments',
  POST_TO_TRANSCRIPT: 'post-to-transcript',
  RENDER_RESULT: 'render-result',
  READ_BYTES: 'read-bytes',
});

const IMAGE_DELIVERY_LOG_TAG = '[host:image-delivery]';
const STACK_FRAMES = 6;
const FIELD_TEXT_LIMIT = 300;

/** `Cannot read properties of undefined (reading 'replace')` → `replace`, so the missing field is searchable. */
export function missingFieldOf(error) {
  const message = typeof error?.message === 'string' ? error.message : '';
  const match = /(?:reading|of) '([^']+)'/.exec(message);
  return match ? match[1] : null;
}

function trimmed(value, limit = FIELD_TEXT_LIMIT) {
  if (value == null) return null;
  const text = String(value);
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function stackHead(error, frames = STACK_FRAMES) {
  const stack = typeof error?.stack === 'string' ? error.stack : '';
  if (stack.length === 0) return null;
  return trimmed(stack.split('\n').slice(0, frames + 1).join('\n'), 1200);
}

/**
 * A one-line JSON snapshot of the delivery fields. Buffers are reduced to their length so the log
 * never carries image bytes, and long strings are truncated.
 */
export function describeImageDeliveryFields(fields = {}) {
  const out = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) out[`${key}Bytes`] = value.length;
    else if (typeof value === 'string') out[key] = trimmed(value);
    else out[key] = value;
  }
  return out;
}

/**
 * Writes the one diagnostic line for a failed delivery stage and returns it (so tests and callers
 * can assert on exactly what the operator will see). `console.error` is used on purpose: the
 * default log level keeps it, and issue #100 was invisible because the failure never reached it.
 */
export function logImageDeliveryFailure(stage, error, fields = {}, { logger = console } = {}) {
  const missingField = missingFieldOf(error);
  const entry = {
    stage,
    agentId: fields.agentId ?? null,
    requestId: fields.requestId ?? null,
    error: {
      name: error?.name ?? null,
      message: trimmed(error?.message ?? error),
      className: error?.constructor?.name ?? null,
      code: error?.code ?? null,
      ...(missingField ? { missingField } : {}),
      stack: stackHead(error),
    },
    fields: describeImageDeliveryFields(fields),
  };
  const line = `${IMAGE_DELIVERY_LOG_TAG} delivery failed stage=${stage}${entry.agentId ? ` agent=${entry.agentId}` : ''}` +
    `${entry.error.missingField ? ` missingField=${entry.error.missingField}` : ''} ${JSON.stringify(entry)}`;
  const write = typeof logger?.error === 'function' ? logger.error.bind(logger) : console.error.bind(console);
  write(line);
  return { line, entry };
}
