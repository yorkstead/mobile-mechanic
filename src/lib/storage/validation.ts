import { parseTenantId } from "@/db/tenant";

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const ALLOWED_UPLOAD_MIME_TYPES = [
  ...ALLOWED_IMAGE_MIME_TYPES,
  "application/pdf",
] as const;

export type AllowedMimeType = (typeof ALLOWED_UPLOAD_MIME_TYPES)[number];

const MIME_EXTENSIONS: Record<AllowedMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

const SAFE_OBJECT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{7,63}$/i;
const SAFE_EXTENSION_PATTERN = /^(jpg|jpeg|png|webp|pdf)$/;

export class StorageSecurityError extends Error {
  readonly statusCode = 403;

  constructor(message: string) {
    super(message);
    this.name = "StorageSecurityError";
  }
}

export class UploadValidationError extends Error {
  readonly statusCode = 400;

  constructor(message: string) {
    super(message);
    this.name = "UploadValidationError";
  }
}

export function detectMimeTypeFromMagicBytes(
  bytes: Uint8Array,
): AllowedMimeType | null {
  if (bytes.length < 4) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }

  // WebP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }

  // PDF: %PDF-
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return "application/pdf";
  }

  return null;
}

export function validateUploadBytes(params: {
  bytes: Uint8Array;
  declaredMimeType?: string;
  uploaderRole: "mechanic" | "customer";
}): { mimeType: AllowedMimeType; extension: string } {
  if (params.bytes.byteLength === 0) {
    throw new UploadValidationError("Uploaded file is empty.");
  }
  if (params.bytes.byteLength > MAX_UPLOAD_BYTES) {
    throw new UploadValidationError("Uploaded file exceeds the 10 MB limit.");
  }

  const detected = detectMimeTypeFromMagicBytes(params.bytes);
  if (!detected) {
    throw new UploadValidationError(
      "Unsupported file content. Allowed types: JPEG, PNG, WebP, or mechanic receipt PDF.",
    );
  }

  if (detected === "application/pdf" && params.uploaderRole !== "mechanic") {
    throw new UploadValidationError(
      "PDF uploads are restricted to authenticated mechanic receipts.",
    );
  }

  if (params.declaredMimeType) {
    const normalizedDeclared = params.declaredMimeType.trim().toLowerCase();
    const matchesDeclared =
      normalizedDeclared === detected ||
      (detected === "image/jpeg" && normalizedDeclared === "image/jpg");
    if (!matchesDeclared) {
      throw new UploadValidationError(
        "Declared content type does not match detected file signature.",
      );
    }
  }

  return {
    mimeType: detected,
    extension: MIME_EXTENSIONS[detected],
  };
}

export function buildTenantStorageKey(
  tenantId: string,
  objectId: string,
  extension: string,
): string {
  const verifiedTenantId = parseTenantId(tenantId);
  const normalizedExt = extension.trim().toLowerCase().replace(/^\./, "");
  if (!SAFE_OBJECT_ID_PATTERN.test(objectId)) {
    throw new StorageSecurityError("Invalid storage object identifier.");
  }
  if (!SAFE_EXTENSION_PATTERN.test(normalizedExt)) {
    throw new StorageSecurityError("Invalid storage file extension.");
  }
  return `tenants/${verifiedTenantId}/${objectId}.${normalizedExt}`;
}

export function assertStorageKeyOwnedByTenant(
  tenantId: string,
  storageKey: string,
): string {
  const verifiedTenantId = parseTenantId(tenantId);
  if (
    typeof storageKey !== "string" ||
    storageKey.length === 0 ||
    storageKey.includes("\0") ||
    storageKey.includes("\\") ||
    storageKey.startsWith("/") ||
    storageKey.includes("..")
  ) {
    throw new StorageSecurityError("Invalid storage key.");
  }

  const expectedPrefix = `tenants/${verifiedTenantId}/`;
  if (!storageKey.startsWith(expectedPrefix)) {
    throw new StorageSecurityError("Cross-tenant storage access denied.");
  }

  const remainder = storageKey.slice(expectedPrefix.length);
  if (remainder.length === 0 || remainder.includes("/")) {
    throw new StorageSecurityError("Nested or empty storage key rejected.");
  }

  return storageKey;
}
