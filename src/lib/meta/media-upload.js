/**
 * Skilizee — Public Media Hosting
 *
 * Instagram publishing is pull-based: `POST /{ig-id}/media` takes an
 * `image_url` and Meta's own servers download it. A file picked in the browser
 * has no public address, so it has to be hosted before it can be published.
 *
 * Uploads land in Firebase Storage (the project already carries firebase-admin
 * credentials) and are made publicly readable so the Graph API can fetch them.
 */

import { assertAccountId } from "../accounts";

// Instagram rejects images above 8 MB on the container endpoint.
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

// Instagram's Content Publishing API accepts JPEG images only — a PNG or WebP
// passed as `image_url` is rejected at container creation. Anything that is not
// already JPEG is converted on upload rather than failing later against Meta.
export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
export const ALLOWED_VIDEO_TYPES = ["video/mp4", "video/quicktime"];

// Instagram scales anything wider than this down anyway.
const MAX_IMAGE_WIDTH = 1440;

let bucketRef = null;

/**
 * Resolve the Firebase Storage bucket, or null when Storage is unavailable.
 */
async function getBucket() {
  if (bucketRef) return bucketRef;

  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY;
  if (!projectId || !clientEmail || !privateKey) return null;

  const bucketName =
    process.env.FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app`;

  try {
    const { getApps, getApp, initializeApp, cert } = await import("firebase-admin/app");
    const { getStorage } = await import("firebase-admin/storage");

    const apps = getApps();
    const app = apps.length > 0 ? getApp() : initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey: privateKey.replace(/\\n/g, "\n"),
      }),
    });

    bucketRef = getStorage(app).bucket(bucketName);
    return bucketRef;
  } catch (err) {
    console.error("[Media Upload] Storage init failed:", err.message);
    return null;
  }
}

/**
 * Validate a file against what Instagram will accept.
 * @param {{ type: string, size: number }} file
 * @returns {string|null} — error message, or null when acceptable
 */
export function validateMediaFile(file) {
  if (!file) return "No file provided";

  const type = (file.type || "").toLowerCase();
  const isImage = ALLOWED_IMAGE_TYPES.includes(type);
  const isVideo = ALLOWED_VIDEO_TYPES.includes(type);

  if (!isImage && !isVideo) {
    return `Unsupported file type "${file.type || "unknown"}". Instagram accepts ${[...ALLOWED_IMAGE_TYPES, ...ALLOWED_VIDEO_TYPES].join(", ")}.`;
  }

  const limit = isImage ? MAX_IMAGE_BYTES : MAX_VIDEO_BYTES;
  if (file.size > limit) {
    return `File is ${(file.size / 1024 / 1024).toFixed(1)} MB — the limit is ${limit / 1024 / 1024} MB.`;
  }

  return null;
}

function storageNotConfigured() {
  return new Error(
    "Media hosting is not configured. Enable Firebase Storage on this project and set FIREBASE_STORAGE_BUCKET, " +
    "or paste a public https:// image URL instead of uploading a file."
  );
}

function safeBaseName(name) {
  return (name || "upload")
    .replace(/\.[^.]*$/, "")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(-60) || "upload";
}

function extensionFor(type, name) {
  const t = (type || "").toLowerCase();
  if (t === "video/mp4") return "mp4";
  if (t === "video/quicktime") return "mov";
  return (name || "").split(".").pop()?.toLowerCase() || "bin";
}

/**
 * Make an image Instagram-acceptable: JPEG, at most MAX_IMAGE_WIDTH wide.
 * @returns {Promise<{ buffer: Buffer, contentType: string, extension: string, converted: boolean, dimensions: object|null }>}
 */
async function prepareImage(buffer, type) {
  const sharp = await loadSharp();
  let converted = false;
  let dimensions = null;

  if (sharp) {
    const image = sharp(buffer);
    const meta = await image.metadata();
    dimensions = { width: meta.width || 0, height: meta.height || 0 };

    const needsConvert = meta.format !== "jpeg";
    const needsResize = (meta.width || 0) > MAX_IMAGE_WIDTH;

    if (needsConvert || needsResize) {
      let pipeline = image;
      if (needsResize) {
        pipeline = pipeline.resize({ width: MAX_IMAGE_WIDTH, withoutEnlargement: true });
      }
      buffer = await pipeline.jpeg({ quality: 90 }).toBuffer();
      converted = true;

      const after = await sharp(buffer).metadata();
      dimensions = { width: after.width || 0, height: after.height || 0 };
    }
  } else if (!["image/jpeg", "image/jpg"].includes((type || "").toLowerCase())) {
    // No converter available, and Meta will not take this format as-is.
    throw new Error(
      `Instagram only accepts JPEG images, and this file is ${type}. ` +
      "Convert it to JPEG and upload again."
    );
  }

  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new Error(
      `Image is ${(buffer.length / 1024 / 1024).toFixed(1)} MB after processing — Instagram's limit is ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`
    );
  }

  return { buffer, contentType: "image/jpeg", extension: "jpg", converted, dimensions };
}

function aspectWarningFor(dimensions) {
  // Instagram feed accepts 4:5 (0.8) through 1.91:1. Reported, not enforced,
  // so a Facebook-only post is never blocked by an Instagram rule.
  if (!dimensions || !(dimensions.height > 0)) return null;
  const ratio = dimensions.width / dimensions.height;
  return ratio < 0.8 || ratio > 1.91
    ? `Aspect ratio ${ratio.toFixed(2)}:1 is outside Instagram's 0.8-1.91 range and may be cropped or rejected.`
    : null;
}

function publicUrl(bucket, path) {
  return `https://storage.googleapis.com/${bucket.name}/${encodeURI(path)}`;
}

/** Save a buffer at a final path and make it world-readable for Meta. */
async function hostBuffer(bucket, path, buffer, contentType) {
  const blob = bucket.file(path);
  await blob.save(buffer, {
    contentType,
    resumable: false,
    metadata: { cacheControl: "public, max-age=31536000" },
  });
  // Meta fetches this anonymously, so it has to be world-readable.
  await blob.makePublic();
}

/**
 * Upload a file sent through the API route and return a public, Meta-fetchable URL.
 * Only for files under the hosting platform's request-body limit (Vercel: 4.5 MB);
 * larger files use createDirectUpload + finalizeDirectUpload.
 *
 * @param {File} file — from request.formData()
 * @param {string} accountId
 */
export async function uploadPublicMedia(file, accountId) {
  assertAccountId(accountId, "uploadPublicMedia");
  const invalid = validateMediaFile(file);
  if (invalid) throw new Error(invalid);

  const bucket = await getBucket();
  if (!bucket) throw storageNotConfigured();

  let buffer = Buffer.from(await file.arrayBuffer());
  let contentType = file.type;
  let extension = extensionFor(file.type, file.name);
  let converted = false;
  let dimensions = null;

  if (ALLOWED_IMAGE_TYPES.includes((file.type || "").toLowerCase())) {
    ({ buffer, contentType, extension, converted, dimensions } = await prepareImage(buffer, file.type));
  }

  const path = `social-media/${accountId}/${Date.now()}-${safeBaseName(file.name)}.${extension}`;
  await hostBuffer(bucket, path, buffer, contentType);

  return {
    url: publicUrl(bucket, path),
    path,
    contentType,
    size: buffer.length,
    converted,
    dimensions,
    isVideo: ALLOWED_VIDEO_TYPES.includes((contentType || "").toLowerCase()),
    aspectWarning: aspectWarningFor(dimensions),
  };
}

// ─── Direct (browser → Storage) uploads for large files ────────

const DIRECT_UPLOAD_TTL_MS = 15 * 60 * 1000;
const directPrefix = (accountId) => `social-media/${accountId}/incoming/`;

/**
 * Issue a short-lived signed URL the browser can PUT one file to.
 * The file lands under an `incoming/` prefix and is not public until
 * finalizeDirectUpload has checked it.
 *
 * The bucket must allow PUT from the app's origin (CORS) — see docs/storage-cors.md.
 *
 * @param {{ name: string, type: string, size: number }} file — metadata only
 */
export async function createDirectUpload(file, accountId) {
  assertAccountId(accountId, "createDirectUpload");
  const invalid = validateMediaFile(file);
  if (invalid) throw new Error(invalid);

  const bucket = await getBucket();
  if (!bucket) throw storageNotConfigured();

  const random = Math.random().toString(36).slice(2, 10);
  const path = `${directPrefix(accountId)}${Date.now()}-${random}-${safeBaseName(file.name)}.${extensionFor(file.type, file.name)}`;

  const [uploadUrl] = await bucket.file(path).getSignedUrl({
    version: "v4",
    action: "write",
    expires: Date.now() + DIRECT_UPLOAD_TTL_MS,
    contentType: file.type,
  });

  return { uploadUrl, path, contentType: file.type, expiresInSeconds: DIRECT_UPLOAD_TTL_MS / 1000 };
}

/**
 * Check a directly-uploaded file and publish it.
 * Videos are made public in place; images are converted to JPEG and re-hosted
 * at a final path (the original is deleted).
 *
 * @param {string} path — as returned by createDirectUpload
 */
export async function finalizeDirectUpload(path, accountId) {
  assertAccountId(accountId, "finalizeDirectUpload");
  // Only this account's incoming files — never an arbitrary object in the bucket.
  if (typeof path !== "string" || !path.startsWith(directPrefix(accountId)) || path.includes("..")) {
    throw new Error("Unknown upload path.");
  }

  const bucket = await getBucket();
  if (!bucket) throw storageNotConfigured();

  const blob = bucket.file(path);
  const [exists] = await blob.exists();
  if (!exists) throw new Error("Upload not found — it may have failed or expired. Try uploading again.");

  const [meta] = await blob.getMetadata();
  const type = (meta.contentType || "").toLowerCase();
  const size = Number(meta.size) || 0;
  const invalid = validateMediaFile({ type, size });
  if (invalid) {
    await blob.delete().catch(() => {});
    throw new Error(invalid);
  }

  if (ALLOWED_VIDEO_TYPES.includes(type)) {
    await blob.setMetadata({ cacheControl: "public, max-age=31536000" });
    await blob.makePublic();
    return { url: publicUrl(bucket, path), path, contentType: type, size, converted: false, dimensions: null, isVideo: true, aspectWarning: null };
  }

  const [original] = await blob.download();
  const prepared = await prepareImage(original, type);
  const finalPath = path.replace("/incoming/", "/").replace(/\.[^.]*$/, `.${prepared.extension}`);
  await hostBuffer(bucket, finalPath, prepared.buffer, prepared.contentType);
  await blob.delete().catch((err) => console.warn(`[Media Upload] Could not delete ${path}: ${err.message}`));

  return {
    url: publicUrl(bucket, finalPath),
    path: finalPath,
    contentType: prepared.contentType,
    size: prepared.buffer.length,
    converted: prepared.converted,
    dimensions: prepared.dimensions,
    isVideo: false,
    aspectWarning: aspectWarningFor(prepared.dimensions),
  };
}

/** sharp ships with Next for image optimization; treat it as optional. */
async function loadSharp() {
  try {
    const mod = await import("sharp");
    return mod.default || mod;
  } catch {
    return null;
  }
}
