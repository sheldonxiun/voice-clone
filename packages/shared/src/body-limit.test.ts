import { AppError } from "@voice-clone/shared/errors";
import { readLimitedBody } from "@voice-clone/shared/body-limit";

const url = "http://127.0.0.1:3000/api/voices";

describe("readLimitedBody", () => {
  it("returns the bytes when the body is within the limit", async () => {
    const request = new Request(url, { method: "POST", body: new Uint8Array([1, 2, 3]) });
    const body = await readLimitedBody(request, 3);
    expect([...body]).toEqual([1, 2, 3]);
    expect(request.body?.locked).toBe(false);
  });

  it("rejects an actual body larger than the limit even without Content-Length", async () => {
    const request = new Request(url, {
      method: "POST",
      body: new Uint8Array([1, 2, 3, 4]),
    });
    await expect(readLimitedBody(request, 3)).rejects.toMatchObject({
      status: 413,
    });
  });

  it("returns an empty array for a request without a body", async () => {
    const request = new Request(url, { method: "POST" });
    const body = await readLimitedBody(request, 3);
    expect(body.byteLength).toBe(0);
  });

  it("wraps an unreadable body in a 422 AppError", async () => {
    const request = new Request(url, {
      method: "POST",
      body: new ReadableStream({
        start(controller) {
          controller.error(new Error("stream failed"));
        },
      }),
      // Node's Request requires duplex for a streaming body.
      duplex: "half",
    } as RequestInit);
    await expect(readLimitedBody(request, 10)).rejects.toBeInstanceOf(AppError);
    expect(request.body?.locked).toBe(false);
  });
});
