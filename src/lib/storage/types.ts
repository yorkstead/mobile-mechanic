import type { AllowedMimeType } from "./validation";

export type StorageBackendId = "vercel_blob" | "local_fs";

/**
 * Intentionally omits any direct public CDN URL so private customer photos
 * and receipts can ONLY be served through authorized application routes.
 */
export interface StoredObjectRef {
  provider: StorageBackendId;
  storageKey: string;
  sizeBytes: number;
  contentType: AllowedMimeType;
  sha256: string;
}

export interface StoragePutInput {
  tenantId: string;
  objectId: string;
  bytes: Uint8Array;
  declaredMimeType?: string;
  uploaderRole: "mechanic" | "customer";
}

export interface StorageGetResult {
  stream: ReadableStream<Uint8Array>;
  contentType: string | null;
  sizeBytes: number | null;
}

export interface StorageProvider {
  readonly id: StorageBackendId;
  put(input: StoragePutInput): Promise<StoredObjectRef>;
  getStream(tenantId: string, storageKey: string): Promise<StorageGetResult | null>;
  delete(tenantId: string, storageKey: string): Promise<void>;
}
