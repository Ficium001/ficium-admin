// @vitest-environment node
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  BodyTooLargeError,
  InvalidJsonError,
  decorateRequest,
  decorateResponse,
  parseBody,
  parseQuery,
  readBody,
} from "./vercel-adapter.js";

describe("parseBody", () => {
  it("parses JSON, form and text like Vercel; leaves unknown types as a Buffer", () => {
    expect(parseBody(Buffer.from('{"a":1}'), "application/json; charset=utf-8")).toEqual({ a: 1 });
    expect(parseBody(Buffer.from("a=1&b=2"), "application/x-www-form-urlencoded")).toEqual({ a: "1", b: "2" });
    expect(parseBody(Buffer.from("hi"), "text/plain")).toBe("hi");
    const bin = parseBody(Buffer.from([1, 2]), "application/octet-stream");
    expect(Buffer.isBuffer(bin)).toBe(true);
    expect(parseBody(Buffer.alloc(0), "application/json")).toBeUndefined();
  });

  it("rejects malformed JSON with a typed error", () => {
    expect(() => parseBody(Buffer.from("{nope"), "application/json")).toThrow(InvalidJsonError);
  });
});

describe("parseQuery", () => {
  it("returns strings, and arrays for repeated keys", () => {
    expect(parseQuery("/api/kyc?action=scan&x=1&x=2")).toEqual({ action: "scan", x: ["1", "2"] });
  });
});

let server: Server | undefined;
afterEach(() => server?.close());

function serve(handler: (req: any, res: any) => Promise<void> | void, limit = 1024): Promise<string> {
  server = createServer(async (req, res) => {
    try {
      const raw = await readBody(req, limit);
      await handler(decorateRequest(req, raw), decorateResponse(res));
    } catch (err) {
      res.statusCode = err instanceof BodyTooLargeError ? 413 : 500;
      res.end();
    }
  });
  return new Promise((resolve) =>
    server!.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(server!.address() as AddressInfo).port}`)),
  );
}

function post(url: string, body: string, contentType = "application/json"): Promise<{ status: number; body: string; headers: any }> {
  return new Promise((resolve, reject) => {
    const req = request(url, { method: "POST", headers: { "content-type": contentType } }, (res) => {
      let data = "";
      res.on("data", (c) => (data += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: data, headers: res.headers }));
    });
    req.on("error", reject);
    req.end(body);
  });
}

describe("decorated request/response over real HTTP", () => {
  it("serves req.body and res.status().json() like Vercel", async () => {
    const url = await serve((req, res) => {
      res.status(201).json({ got: req.body, q: req.query });
    });
    const r = await post(`${url}/x?op=1`, '{"a":1}');
    expect(r.status).toBe(201);
    expect(r.headers["content-type"]).toContain("application/json");
    expect(JSON.parse(r.body)).toEqual({ got: { a: 1 }, q: { op: "1" } });
  });

  it("replays the exact raw bytes to handlers that read the stream (HMAC channel)", async () => {
    const payload = '{"b":2,  "a":1}'; // whitespace matters for a signature
    const url = await serve(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      res.status(200).send(Buffer.concat(chunks).toString("utf8"));
    });
    const r = await post(url, payload);
    expect(r.body).toBe(payload);
  });

  it("refuses a body over the cap", async () => {
    const url = await serve((_req, res) => res.status(200).end(), 16);
    const r = await post(url, "x".repeat(64), "text/plain");
    expect(r.status).toBe(413);
  });

  it("redirects", async () => {
    const url = await serve((_req, res) => res.redirect(302, "/elsewhere"));
    const r = await post(url, "");
    expect(r.status).toBe(302);
    expect(r.headers.location).toBe("/elsewhere");
  });
});
