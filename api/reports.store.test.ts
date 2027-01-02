import { beforeEach, describe, expect, it, vi } from "vitest";

// Stub the @vercel/blob SDK so the production store's wiring can be asserted
// without a live Blob store (the store itself is private: a public `put` or an
// unauthenticated `fetch` of the blob URL fails in production).
const sdk = vi.hoisted(() => ({
  get: vi.fn(),
  head: vi.fn(),
  put: vi.fn(),
}));

vi.mock("@vercel/blob", () => ({
  get: sdk.get,
  head: sdk.head,
  put: sdk.put,
  BlobNotFoundError: class BlobNotFoundError extends Error {},
  BlobPreconditionFailedError: class BlobPreconditionFailedError extends Error {},
  BlobServiceRateLimited: class BlobServiceRateLimited extends Error {},
}));

const { blobStore, BLOB_ACCESS } = await import("./reports");

beforeEach(() => {
  sdk.get.mockReset();
  sdk.head.mockReset();
  sdk.put.mockReset();
});

describe("production blob store wiring", () => {
  it("is private", () => {
    expect(BLOB_ACCESS).toBe("private");
  });

  it("reads through the authenticated SDK get() with private access and no cache, and returns the stream body", async () => {
    const url = "https://store.private.blob.vercel-storage.com/rvm-reports.json";
    sdk.get.mockResolvedValueOnce({
      statusCode: 200,
      stream: new Response('[{"id":"r1"}]').body,
      headers: new Headers(),
      blob: {},
    });

    const res = await blobStore.get(url, { access: BLOB_ACCESS, useCache: false });

    expect(sdk.get).toHaveBeenCalledTimes(1);
    expect(sdk.get).toHaveBeenCalledWith(url, { access: "private", useCache: false });
    expect(res?.ok).toBe(true);
    expect(await res?.text()).toBe('[{"id":"r1"}]');
  });

  it("returns null from get() when the blob does not exist (SDK returns null on 404)", async () => {
    sdk.get.mockResolvedValueOnce(null);
    await expect(
      blobStore.get("https://store.private.blob.vercel-storage.com/rvm-reports.json", { access: BLOB_ACCESS }),
    ).resolves.toBeNull();
  });

  it("passes the private access option straight through on put()", async () => {
    sdk.put.mockResolvedValueOnce({ url: "https://store.private.blob.vercel-storage.com/rvm-reports.json", etag: "e1" });
    await blobStore.put("rvm-reports.json", "[]", {
      access: BLOB_ACCESS,
      contentType: "application/json",
      addRandomSuffix: false,
      allowOverwrite: true,
      ifMatch: "e1",
    });
    expect(sdk.put).toHaveBeenCalledWith("rvm-reports.json", "[]", {
      access: "private",
      contentType: "application/json",
      addRandomSuffix: false,
      allowOverwrite: true,
      ifMatch: "e1",
    });
  });

  it("treats a not-found head() as an empty board and rethrows other errors", async () => {
    sdk.head.mockRejectedValueOnce(new Error("Vercel Blob: not_found"));
    await expect(blobStore.head("rvm-reports.json")).resolves.toBeNull();

    sdk.head.mockRejectedValueOnce(new Error("Vercel Blob: forbidden"));
    await expect(blobStore.head("rvm-reports.json")).rejects.toThrow(/forbidden/);
  });
});
