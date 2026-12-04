import { test, mock } from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import WebSocket from "ws";
import type { AddressInfo } from "node:net";
import { fetchPublic, isPrivateAddress } from "../src/security";
import { targetSheet } from "../src/targets";
import { startServer } from "../src/server";

test("mapped IPv6 and transition addresses cannot bypass private-network checks", async () => {
  for (const ip of ["::ffff:7f00:1", "::ffff:a00:1", "::ffff:c0a8:101", "::ffff:a9fe:a9fe", "2002:7f00:1::", "64:ff9b::7f00:1"]) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  await assert.rejects(fetchPublic("https://[::ffff:127.0.0.1]/"), /private or local/);
});

test("programme sockets use only the checked DNS address, with normal TLS hostname validation", async () => {
  let checked = 0;
  const stub = mock.method(https, "request", (...args: any[]) => {
    const [url, options, respond] = args;
    assert.equal(url.hostname, "feed.example");
    assert.equal(options.agent, false);
    assert.equal(options.rejectUnauthorized, undefined); // Node's secure default
    options.lookup("feed.example", {}, (error: unknown, address: string, family: number) => {
      assert.equal(error, null);
      assert.equal(address, "93.184.216.34");
      assert.equal(family, 4);
    });
    const req = new EventEmitter() as EventEmitter & { end(): void };
    req.end = () => {
      const res = Object.assign(new PassThrough(), { statusCode: 200, headers: { "content-type": "application/json" } });
      respond(res);
      res.end('{"ok":true}');
    };
    return req;
  });
  try {
    const response = await fetchPublic("https://feed.example/data", { lookup: async () => { checked++; return ["93.184.216.34"]; } });
    assert.deepEqual(await response.json(), { ok: true });
    assert.equal(checked, 1);
  } finally { stub.mock.restore(); }
});

test("programme downloads reject private redirects and oversized chunked bodies", async () => {
  let mode = "redirect";
  const stub = mock.method(https, "request", (...args: any[]) => {
    const respond = args[2];
    const req = new EventEmitter() as EventEmitter & { end(): void };
    req.end = () => {
      const res = Object.assign(new PassThrough(), {
        statusCode: mode === "redirect" ? 302 : 200,
        headers: mode === "redirect" ? { location: "https://127.0.0.1/private" } : {},
      });
      respond(res);
      if (mode !== "redirect") res.end("too much data");
    };
    return req;
  });
  try {
    const options = { lookup: async () => ["93.184.216.34"], maxBytes: 4 };
    await assert.rejects(fetchPublic("https://feed.example/", options), /private or local/);
    mode = "large";
    await assert.rejects(fetchPublic("https://feed.example/", options), /too large/);
  } finally { stub.mock.restore(); }
});

test("target sheet rejects numbers that would create unbounded loops", async () => {
  for (const n of [Infinity, NaN, 1e20, -1, 1.5]) {
    await assert.rejects(targetSheet({ from: n, to: n, arena: [], sizeCm: 18 }), /Invalid/);
  }
});

test("malformed target requests and oversized WebSocket frames leave the server healthy", async () => {
  const srv = startServer({ port: 0, adminToken: "public-release-test", tryDemo: false });
  await new Promise((resolve) => srv.http.once("listening", resolve));
  const port = (srv.http.address() as AddressInfo).port;
  try {
    for (const vests of ["Infinity-Infinity", "1e20-1e20", "1.5-2", "-1-8"]) {
      assert.equal((await fetch(`http://localhost:${port}/targets?vests=${vests}`)).status, 400);
    }
    for (const path of ["ws", "queue"]) {
      const ws = new WebSocket(`ws://localhost:${port}/${path}`);
      await new Promise((resolve) => ws.once("open", resolve));
      const closed = new Promise((resolve) => ws.once("close", resolve));
      ws.send("x".repeat(8192));
      await closed;
    }
    assert.equal((await fetch(`http://localhost:${port}/health`)).status, 200);
  } finally { srv.close(); }
});
