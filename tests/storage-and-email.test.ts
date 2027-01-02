import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { parseRuntimeConfig } from "../src/config/runtime";
import type { AppDatabase } from "../src/db";
import {
  DemoOutboxEmailProvider,
  ResendEmailProvider,
  SmtpEmailProvider,
  redactSensitiveTokenUrls,
} from "../src/lib/email";
import {
  LocalFsStorageProvider,
  StorageSecurityError,
  UploadValidationError,
  VercelBlobStorageProvider,
  assertStorageKeyOwnedByTenant,
  validateUploadBytes,
} from "../src/lib/storage";

const TENANT_A = "11111111-1111-4111-8111-111111111101";
const TENANT_B = "22222222-2222-4222-8222-222222222202";
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const PDF_BYTES = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);

describe("Private storage and email provider abstractions", () => {
  test("validates magic bytes and rejects SVG/HTML spoofing and customer PDFs", () => {
    const okPng = validateUploadBytes({
      bytes: PNG_BYTES,
      declaredMimeType: "image/png",
      uploaderRole: "customer",
    });
    assert.equal(okPng.mimeType, "image/png");
    assert.equal(okPng.extension, "png");

    // SVG spoofed as PNG
    assert.throws(
      () =>
        validateUploadBytes({
          bytes: new TextEncoder().encode("<svg onload=alert(1)>"),
          declaredMimeType: "image/png",
          uploaderRole: "customer",
        }),
      UploadValidationError,
    );

    // PDF denied for customer role, allowed for mechanic receipts
    assert.throws(
      () =>
        validateUploadBytes({
          bytes: PDF_BYTES,
          declaredMimeType: "application/pdf",
          uploaderRole: "customer",
        }),
      UploadValidationError,
    );
    assert.equal(
      validateUploadBytes({
        bytes: PDF_BYTES,
        declaredMimeType: "application/pdf",
        uploaderRole: "mechanic",
      }).mimeType,
      "application/pdf",
    );
  });

  test("LocalFsStorageProvider enforces tenant isolation, traversal blocks, and symlink escape blocks", async () => {
    const rootDir = await mkdtemp(path.join(os.tmpdir(), "mm-storage-test-"));
    const outsideDir = await mkdtemp(path.join(os.tmpdir(), "mm-outside-test-"));
    try {
      const storage = new LocalFsStorageProvider(rootDir);
      const ref = await storage.put({
        tenantId: TENANT_A,
        objectId: "photo-0001-abcd",
        bytes: PNG_BYTES,
        declaredMimeType: "image/png",
        uploaderRole: "mechanic",
      });

      assert.equal("url" in ref, false);
      assert.ok(ref.storageKey.startsWith(`tenants/${TENANT_A}/`));

      // Cross-tenant read/delete blocked
      await assert.rejects(
        () => storage.getStream(TENANT_B, ref.storageKey),
        StorageSecurityError,
      );
      await assert.rejects(
        () => storage.delete(TENANT_B, ref.storageKey),
        StorageSecurityError,
      );

      // Traversal blocked
      assert.throws(
        () => assertStorageKeyOwnedByTenant(TENANT_A, `tenants/${TENANT_A}/../${TENANT_B}/x.png`),
        StorageSecurityError,
      );

      // Symlink escape blocked
      const outsideFile = path.join(outsideDir, "secret.png");
      await writeFile(outsideFile, PNG_BYTES);
      const escapeLink = path.join(rootDir, `tenants/${TENANT_A}/escape.png`);
      await symlink(outsideFile, escapeLink);
      await assert.rejects(
        () => storage.getStream(TENANT_A, `tenants/${TENANT_A}/escape.png`),
        StorageSecurityError,
      );

      // Authorized stream & delete succeed
      const fetched = await storage.getStream(TENANT_A, ref.storageKey);
      assert.ok(fetched !== null);
      const reader = fetched!.stream.getReader();
      await reader.cancel();
      await storage.delete(TENANT_A, ref.storageKey);
      assert.equal(await storage.getStream(TENANT_A, ref.storageKey), null);
    } finally {
      await rm(rootDir, { recursive: true, force: true });
      await rm(outsideDir, { recursive: true, force: true });
    }
  });

  test("VercelBlobStorageProvider enforces access:private, tenant scoping, and emits zero public URLs", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const provider = new VercelBlobStorageProvider({
      token: "test-token",
      ops: {
        put: (async (pathname: string, _body: unknown, opts: Record<string, unknown>) => {
          calls.push({ op: "put", pathname, access: opts.access });
          return {
            url: "https://private.blob.internal/ignored",
            pathname,
            contentType: "image/png",
            contentDisposition: "inline",
            downloadUrl: "https://private.blob.internal/ignored",
          };
        }) as unknown as typeof import("@vercel/blob").put,
        get: (async (pathname: string, opts: Record<string, unknown>) => {
          calls.push({ op: "get", pathname, access: opts.access });
          return {
            statusCode: 200,
            stream: new ReadableStream<Uint8Array>(),
            headers: new Headers(),
            blob: { contentType: "image/png", size: PNG_BYTES.byteLength },
          };
        }) as unknown as typeof import("@vercel/blob").get,
        del: (async (pathname: string) => {
          calls.push({ op: "del", pathname });
        }) as unknown as typeof import("@vercel/blob").del,
      },
    });

    const ref = await provider.put({
      tenantId: TENANT_A,
      objectId: "blob-0001-abcd",
      bytes: PNG_BYTES,
      declaredMimeType: "image/png",
      uploaderRole: "customer",
    });
    assert.equal("url" in ref, false);
    assert.equal(calls[0].access, "private");

    await assert.rejects(
      () => provider.getStream(TENANT_B, ref.storageKey),
      StorageSecurityError,
    );
    const streamRes = await provider.getStream(TENANT_A, ref.storageKey);
    assert.ok(streamRes !== null);
    assert.equal(calls[1].access, "private");
  });

  test("Email providers isolate demo outbox, redact token URLs, and stay idempotent with zero real sends", async () => {
    const rawToken = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdef";
    const redacted = redactSensitiveTokenUrls(
      `Review here: https://example.com/c/${rawToken}`,
    );
    assert.equal(redacted, "Review here: https://example.com/c/[REDACTED]");
    assert.ok(!redacted.includes(rawToken));

    const outboxRows: Array<Record<string, unknown>> = [];
    const fakeDb = {
      insert: () => ({
        values: (row: Record<string, unknown>) => ({
          onConflictDoNothing: () => ({
            returning: async () => {
              const dup = outboxRows.find(
                (r) =>
                  r.tenantId === row.tenantId &&
                  r.idempotencyKey === row.idempotencyKey,
              );
              if (dup) return [];
              const saved = { ...row, id: `out-${outboxRows.length + 1}` };
              outboxRows.push(saved);
              return [{ id: saved.id }];
            },
          }),
        }),
      }),
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [outboxRows[0]],
          }),
        }),
      }),
      update: () => ({
        set: (patch: Record<string, unknown>) => ({
          where: async () => {
            Object.assign(outboxRows[outboxRows.length - 1], patch);
          },
        }),
      }),
    } as unknown as AppDatabase;

    const demoCfg = parseRuntimeConfig({ APP_MODE: "public-demo" });
    const prodCfg = parseRuntimeConfig({
      APP_MODE: "production",
      EMAIL_FROM: "noreply@example.com",
    });

    // Live providers strictly forbidden in demo modes
    assert.throws(
      () => new ResendEmailProvider({ db: fakeDb, runtimeConfig: demoCfg }),
    );
    assert.throws(
      () => new SmtpEmailProvider({ db: fakeDb, runtimeConfig: demoCfg }),
    );

    // Demo outbox captures idempotently with zero network calls
    const demoProvider = new DemoOutboxEmailProvider(fakeDb);
    const first = await demoProvider.send({
      tenantId: TENANT_A,
      templateKey: "test_notice",
      to: "customer@example.com",
      subject: "Demo Notice",
      text: `Link https://demo.example/c/${rawToken}`,
      idempotencyKey: "demo-key-1",
    });
    const second = await demoProvider.send({
      tenantId: TENANT_A,
      templateKey: "test_notice",
      to: "customer@example.com",
      subject: "Demo Notice",
      text: `Link https://demo.example/c/${rawToken}`,
      idempotencyKey: "demo-key-1",
    });
    assert.equal(first.status, "captured_demo");
    assert.equal(first.duplicate, false);
    assert.equal(second.duplicate, true);
    const savedDemoRow = outboxRows.find((r) => r.idempotencyKey === "demo-key-1");
    assert.ok(!String(savedDemoRow?.bodyPreviewText).includes(rawToken));
    assert.ok(String(savedDemoRow?.bodyPreviewText).includes("/c/[REDACTED]"));

    // Resend provider stores redacted preview and calls mocked client once
    let sentCount = 0;
    const resend = new ResendEmailProvider({
      db: fakeDb,
      runtimeConfig: prodCfg,
      client: {
        emails: {
          send: async () => {
            sentCount += 1;
            return { data: { id: "msg_mock_1" }, error: null };
          },
        },
      },
    });
    const sent = await resend.send({
      tenantId: TENANT_A,
      templateKey: "prod_notice",
      to: "customer@example.com",
      subject: "Notice",
      text: `Link https://prod.example/c/${rawToken}`,
      idempotencyKey: "prod-key-1",
    });
    assert.equal(sent.status, "sent");
    assert.equal(sent.providerMessageId, "msg_mock_1");
    assert.equal(sentCount, 1);
    const savedProdRow = outboxRows.find((r) => r.idempotencyKey === "prod-key-1");
    assert.ok(!String(savedProdRow?.bodyPreviewText).includes(rawToken));
  });
});
