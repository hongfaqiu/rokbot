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
