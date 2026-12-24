import { describe, expect, it, vi } from "vitest";

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number }) =>
      new Response(JSON.stringify(body), {
        status: init?.status ?? 200,
        headers: { "content-type": "application/json" },
      }),
  },
}));

import {
  MAX_JSON_BODY_BYTES,
  parseJsonObjectBody,
} from "@/lib/utils/api-error";

describe("parseJsonObjectBody", () => {
  it("parses a valid JSON object", async () => {
    const req = new Request("http://localhost/api/tasks", {
      method: "POST",
      body: JSON.stringify({ title: "ok" }),
    });
    await expect(parseJsonObjectBody(req)).resolves.toEqual({ title: "ok" });
  });

  it("rejects malformed JSON and non-object payloads with 400", async () => {
    const malformed = new Request("http://localhost/api/tasks", {
      method: "POST",
      body: "{not-json",
    });
    await expect(parseJsonObjectBody(malformed)).rejects.toMatchObject({
      status: 400,
      code: "invalid_body",
    });

    const array = new Request("http://localhost/api/tasks", {
      method: "POST",
      body: JSON.stringify([{ title: "x" }]),
    });
    await expect(parseJsonObjectBody(array)).rejects.toMatchObject({
      status: 400,
      code: "invalid_body",
    });
  });

  it("rejects bodies over the size limit with 413", async () => {
    const big = new Request("http://localhost/api/tasks", {
      method: "POST",
      body: JSON.stringify({ title: "x".repeat(MAX_JSON_BODY_BYTES) }),
    });
    await expect(parseJsonObjectBody(big)).rejects.toMatchObject({
      status: 413,
      code: "payload_too_large",
    });
  });

  it("accepts a body exactly at the limit", async () => {
    const overhead = JSON.stringify({ title: "" }).length;
    const body = JSON.stringify({
      title: "x".repeat(MAX_JSON_BODY_BYTES - overhead),
    });
    expect(new TextEncoder().encode(body).byteLength).toBe(
      MAX_JSON_BODY_BYTES,
    );
    const req = new Request("http://localhost/api/tasks", {
      method: "POST",
      body,
    });
    await expect(parseJsonObjectBody(req)).resolves.toMatchObject({
      title: expect.stringMatching(/^x+$/),
    });
  });

  it("rejects empty bodies and primitive JSON values with 400", async () => {
    const empty = new Request("http://localhost/api/tasks", { method: "POST" });
    await expect(parseJsonObjectBody(empty)).rejects.toMatchObject({
      status: 400,
      code: "invalid_body",
    });

    for (const primitive of ['"hello"', "42", "true", "null"]) {
      const req = new Request("http://localhost/api/tasks", {
        method: "POST",
        body: primitive,
      });
      await expect(parseJsonObjectBody(req)).rejects.toMatchObject({
        status: 400,
        code: "invalid_body",
      });
    }
  });
});

/** Builds a Request whose body is a chunked stream (no trusted length). */
function streamRequest(
  chunks: string[],
  headers?: Record<string, string>,
): { request: Request; state: { cancelled: boolean } } {
  const state = { cancelled: false };
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
    cancel() {
      state.cancelled = true;
    },
  });
  const init = {
    method: "POST",
    headers,
    body: stream,
    // Required by undici (Node fetch) for streaming request bodies.
    duplex: "half",
  } as unknown as RequestInit;
  return { request: new Request("http://localhost/api/tasks", init), state };
}

describe("parseJsonObjectBody (streamed)", () => {
  it("parses valid streamed JSON under the limit across chunks", async () => {
    const { request } = streamRequest(['{"title":', '"streamed"}']);
    await expect(parseJsonObjectBody(request)).resolves.toEqual({
      title: "streamed",
    });
  });

  it("rejects malformed streamed JSON with 400", async () => {
    const { request } = streamRequest(["{oops"]);
    await expect(parseJsonObjectBody(request)).rejects.toMatchObject({
      status: 400,
      code: "invalid_body",
    });
  });

  it("rejects an oversized stream and cancels the reader mid-stream", async () => {
    const chunk = "x".repeat(16 * 1024);
    const { request, state } = streamRequest([
      `{"title":"${chunk}`,
      chunk,
      chunk,
      `"} `,
    ]);
    await expect(parseJsonObjectBody(request)).rejects.toMatchObject({
      status: 413,
      code: "payload_too_large",
    });
    expect(state.cancelled).toBe(true);
  });

  it("enforces the limit even when Content-Length lies small", async () => {
    const chunk = "x".repeat(16 * 1024);
    const { request } = streamRequest(
      [`{"title":"${chunk}`, chunk, chunk, `"}`],
      { "content-length": "10" },
    );
    await expect(parseJsonObjectBody(request)).rejects.toMatchObject({
      status: 413,
      code: "payload_too_large",
    });
  });

  it("rejects up front when Content-Length exceeds the limit", async () => {
    const { request, state } = streamRequest(['{"title":"small"}'], {
      "content-length": String(MAX_JSON_BODY_BYTES + 1),
    });
    await expect(parseJsonObjectBody(request)).rejects.toMatchObject({
      status: 413,
      code: "payload_too_large",
    });
    expect(state.cancelled).toBe(false);
  });
});
