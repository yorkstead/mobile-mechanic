import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, realpath, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import type {
  StorageGetResult,
  StorageProvider,
  StoragePutInput,
  StoredObjectRef,
} from "./types";
import {
  StorageSecurityError,
  assertStorageKeyOwnedByTenant,
  buildTenantStorageKey,
  validateUploadBytes,
} from "./validation";

export class LocalFsStorageProvider implements StorageProvider {
  readonly id = "local_fs" as const;
  private readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
  }

  private async resolveSafePath(
    tenantId: string,
    storageKey: string,
    options: { mustExist?: boolean } = {},
  ): Promise<string> {
    const safeKey = assertStorageKeyOwnedByTenant(tenantId, storageKey);
    const resolved = path.resolve(this.rootDir, safeKey);
    const rootWithSep = this.rootDir.endsWith(path.sep)
      ? this.rootDir
      : `${this.rootDir}${path.sep}`;

    if (!resolved.startsWith(rootWithSep)) {
      throw new StorageSecurityError("Storage path escapes configured root.");
    }

    if (options.mustExist) {
      if (!existsSync(resolved)) {
        return resolved;
      }
      const canonicalRoot = await realpath(this.rootDir);
      const canonicalTarget = await realpath(resolved);
      const canonicalRootWithSep = canonicalRoot.endsWith(path.sep)
        ? canonicalRoot
        : `${canonicalRoot}${path.sep}`;
      if (!canonicalTarget.startsWith(canonicalRootWithSep)) {
        throw new StorageSecurityError("Symlink escape rejected.");
      }
      return canonicalTarget;
    }

    // Ensure parent directory cannot traverse outside canonical root if it exists
    const parentDir = path.dirname(resolved);
    if (existsSync(parentDir) && existsSync(this.rootDir)) {
      const canonicalRoot = await realpath(this.rootDir);
      const canonicalParent = await realpath(parentDir);
      const canonicalRootWithSep = canonicalRoot.endsWith(path.sep)
        ? canonicalRoot
        : `${canonicalRoot}${path.sep}`;
      if (
        canonicalParent !== canonicalRoot &&
        !canonicalParent.startsWith(canonicalRootWithSep)
      ) {
        throw new StorageSecurityError("Storage directory escapes configured root.");
      }
    }

    return resolved;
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
    const targetPath = await this.resolveSafePath(input.tenantId, storageKey);
    await mkdir(path.dirname(targetPath), { recursive: true });
    await writeFile(targetPath, input.bytes, { mode: 0o600 });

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
    const targetPath = await this.resolveSafePath(tenantId, storageKey, {
      mustExist: true,
    });
    if (!existsSync(targetPath)) {
      return null;
    }
    const info = await stat(targetPath);
    if (!info.isFile()) {
      return null;
    }
    const nodeStream = createReadStream(targetPath);
    return {
      stream: Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>,
      contentType: null,
      sizeBytes: info.size,
    };
  }

  async delete(tenantId: string, storageKey: string): Promise<void> {
    const targetPath = await this.resolveSafePath(tenantId, storageKey, {
      mustExist: true,
    });
    if (!existsSync(targetPath)) {
      return;
    }
    await unlink(targetPath);
  }
}
