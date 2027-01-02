import { createHash } from "node:crypto";
import { del, get, put } from "@vercel/blob";
import type {
  StorageGetResult,
  StorageProvider,
  StoragePutInput,
  StoredObjectRef,
} from "./types";
import {
  assertStorageKeyOwnedByTenant,
  buildTenantStorageKey,
  validateUploadBytes,
} from "./validation";

export interface VercelBlobSdkOps {
  put: typeof put;
  get: typeof get;
  del: typeof del;
}

export class VercelBlobStorageProvider implements StorageProvider {
  readonly id = "vercel_blob" as const;
  private readonly ops: VercelBlobSdkOps;
  private readonly token?: string;

  constructor(options: { token?: string; ops?: VercelBlobSdkOps } = {}) {
    this.token = options.token;
    this.ops = options.ops ?? { put, get, del };
  }

  async put(input: StoragePutInput): Promise<StoredObjectRef> {
    const { mimeType, extension } = validateUploadBytes({
      bytes: input.bytes,
      declaredMimeType: input.declaredMimeType,
      uploaderRole: input.uploaderRole,
    });
    const storageKey = buildTenantStorageKey(
      input.tenantId,
      input.objectId,
      extension,
    );

    await this.ops.put(storageKey, Buffer.from(input.bytes), {
      access: "private",
      contentType: mimeType,
      addRandomSuffix: false,
      allowOverwrite: false,
      token: this.token,
    });

    const sha256 = createHash("sha256").update(input.bytes).digest("hex");
    return {
      provider: this.id,
      storageKey,
      sizeBytes: input.bytes.byteLength,
      contentType: mimeType,
      sha256,
    };
  }

  async getStream(
    tenantId: string,
    storageKey: string,
  ): Promise<StorageGetResult | null> {
    const safeKey = assertStorageKeyOwnedByTenant(tenantId, storageKey);
    const result = await this.ops.get(safeKey, {
      access: "private",
      token: this.token,
    });

    if (!result || result.statusCode !== 200 || !result.stream) {
      return null;
    }

    return {
      stream: result.stream,
      contentType: result.blob.contentType ?? null,
      sizeBytes: result.blob.size ?? null,
    };
  }

  async delete(tenantId: string, storageKey: string): Promise<void> {
    const safeKey = assertStorageKeyOwnedByTenant(tenantId, storageKey);
    await this.ops.del(safeKey, { token: this.token });
  }
}
