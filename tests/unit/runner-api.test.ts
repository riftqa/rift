import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkEndpointAgainstSpec, checkMockStore, createFixtureData,
  cleanupFixtureData, executeHttpStep, filterHeaders, jsonPathGet,
  loadMockStore, mockRequestHash, redactSensitiveValue, resolveTemplate, startMockServer,
  validateResponseAgainstSpec, type OpenApiSpec,
} from "../../packages/runner-api/src/index.js";
import type { DataFixture } from "../../packages/contracts/src/index.js";

const spec: OpenApiSpec = {
  openapi: "3.0.3",
  paths: {
    "/api/orders": {
      post: {
        parameters: [{ name: "authorization", in: "header", required: true }],
        requestBody: { required: true },
        responses: {
          "201": {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Order" },
              },
            },
          },
        },
      },
    },
    "/api/orders/{id}": {
      get: {
        parameters: [
          { name: "id", in: "path", required: true },
          { name: "authorization", in: "header", required: true },
        ],
        responses: {
          "200": {
            content: {
              "application/json": {
                schema: { $ref: "#/components/schemas/Order" },
              },
            },
          },
        },
      },
    },
  },
  components: {
    schemas: {
      Order: {
        type: "object", required: ["order_id", "order_status"],
        properties: {
          order_id: { type: "string" }, order_status: { type: "string" },
        },
      },
    },
  },
};

describe("runner-api templates + json path", () => {
  it("resolves fields/inputs/secret templates, secrets never stored", () => {
    expect(resolveTemplate("/api/orders/{{fields.order_id}}", {
      fields: { order_id: "ORD-1" },
    })).toBe("/api/orders/ORD-1");
  });

  it("redacts secret values from nested evidence data", () => {
    const redacted = redactSensitiveValue({
      body: { token: "runner-secret-value" },
      nested: ["Bearer runner-secret-value"],
    }, { "runner-token": "RIFT_TEST_RUNNER_TOKEN" }, {
      RIFT_TEST_RUNNER_TOKEN: "runner-secret-value",
    });
    expect(JSON.stringify(redacted)).not.toContain("runner-secret-value");
    expect(JSON.stringify(redacted)).toContain("[redacted]");
    expect(resolveTemplate("{{secret:demo-password}}", {
      env: { RIFT_SECRET_DEMO_PASSWORD: "s3cret" },
    })).toBe("s3cret");
    expect(() => resolveTemplate("{{fields.missing}}", { fields: {} }))
      .toThrow(/no value/);
    expect(() => resolveTemplate("{{secret:nope}}", { env: {} }))
      .toThrow(/not set/);
  });
  it("jsonPathGet reads nested and indexed values", () => {
    const body = { order: { id: "ORD-1" }, items: [{ sku: "apple" }] };
    expect(jsonPathGet(body, "$.order.id")).toBe("ORD-1");
    expect(jsonPathGet(body, "$.items[0].sku")).toBe("apple");
    expect(jsonPathGet(body, "$.missing.deep")).toBeUndefined();
  });
  it("filterHeaders drops sensitive headers", () => {
    expect(filterHeaders({
      authorization: "Bearer x", "content-type": "application/json",
      "set-cookie": "a=b",
    })).toEqual({ "content-type": "application/json" });
  });
});

describe("runner-api HTTP execution", () => {
  it("builds request, extracts fields, asserts body, hides secret in errors", async () => {
    let seenAuth = "";
    const fetchFn = (async (_url: string, init: RequestInit) => {
      seenAuth = (init.headers as Record<string, string>).authorization ?? "";
      return new Response(JSON.stringify({
        order_id: "ORD-9", order_status: "待支付",
      }), { status: 201, headers: { "set-cookie": "x=y" } });
    }) as typeof fetch;
    const exec = await executeHttpStep({
      method: "POST", path: "/api/orders",
      headers: { authorization: "Bearer {{fields.auth_token}}" },
      body: { items: ["apple"] }, expect_status: 201,
      extract_json: { order_id: "$.order_id" },
      assert_json: { "$.order_status": "待支付" },
    }, { baseUrl: "http://127.0.0.1:9", fields: { auth_token: "tok" }, fetchFn });
    expect(seenAuth).toBe("Bearer tok");
    expect(exec.fields.order_id).toBe("ORD-9");
    expect(exec.responseHeaders["set-cookie"]).toBeUndefined();

    const failing = (async () => new Response("{}", { status: 500 })) as typeof fetch;
    await expect(executeHttpStep({
      method: "GET", path: "/api/orders",
      headers: { authorization: "Bearer {{secret:demo-password}}" },
    }, { baseUrl: "http://127.0.0.1:9", env: { RIFT_SECRET_DEMO_PASSWORD: "s3cret" }, fetchFn: failing }))
      .rejects.toThrow(/expected status 2xx, got 500/);
    await expect(executeHttpStep({
      method: "GET", path: "/api/orders",
      headers: { authorization: "Bearer {{secret:demo-password}}" },
    }, { baseUrl: "http://127.0.0.1:9", env: { RIFT_SECRET_DEMO_PASSWORD: "s3cret" }, fetchFn: failing }))
      .rejects.not.toThrow(/s3cret/);
  });
  it("missing extraction is an error, not empty evidence", async () => {
    const fetchFn = (async () => new Response("{}", { status: 200 })) as typeof fetch;
    await expect(executeHttpStep({
      method: "GET", path: "/api/orders/1",
      extract_json: { order_id: "$.order_id" },
    }, { baseUrl: "http://127.0.0.1:9", fetchFn })).rejects.toThrow(/found no value/);
  });

  it("rejects secrets embedded in URLs and disables redirects", async () => {
    await expect(executeHttpStep({
      method: "GET",
      path: "/api/{{ secret:demo-token }}",
    }, { baseUrl: "http://127.0.0.1:9", env: { RIFT_SECRET_DEMO_TOKEN: "t0k" } }))
      .rejects.toThrow(/secret references are forbidden in HTTP URLs/);

    let initSeen: RequestInit | undefined;
    const fetchFn = (async (_url: string, init: RequestInit) => {
      initSeen = init;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    await executeHttpStep({ method: "GET", path: "/api/orders" }, {
      baseUrl: "http://127.0.0.1:9", fetchFn,
    });
    expect(initSeen?.redirect).toBe("manual");
  });
});

describe("OpenAPI validation", () => {
  it("accepts declared endpoints, rejects unknown ones", () => {
    expect(checkEndpointAgainstSpec(spec, {
      method: "POST", path: "/api/orders",
      headers: { authorization: "Bearer {{fields.auth_token}}" }, body: {},
    }, "recipe").ok).toBe(true);
    const bad = checkEndpointAgainstSpec(spec, {
      method: "DELETE", path: "/api/unknown",
    }, "recipe");
    expect(bad.ok).toBe(false);
    expect(bad.problems[0]).toContain("not declared in OpenAPI spec");
  });
  it("flags missing required header and body", () => {
    const result = checkEndpointAgainstSpec(spec, {
      method: "POST", path: "/api/orders",
    }, "recipe");
    expect(result.ok).toBe(false);
    expect(result.problems.join(" ")).toContain("authorization");
    expect(result.problems.join(" ")).toContain("request body is required");
  });
  it("validates response required fields and types", () => {
    expect(validateResponseAgainstSpec(spec, "GET", "/api/orders/ORD-1", 200, {
      order_id: "ORD-1", order_status: "待支付",
    }).ok).toBe(true);
    const bad = validateResponseAgainstSpec(spec, "GET", "/api/orders/ORD-1", 200, {
      order_id: 42,
    });
    expect(bad.ok).toBe(false);
    expect(bad.problems.join(" ")).toContain("order_status");
    expect(bad.problems.join(" ")).toContain("expected type string");
  });
});

describe("data factory lifecycle", () => {
  const fixture: DataFixture = {
    id: "test.user", version: "1.0.0", kind: "data_factory",
    create: {
      method: "POST", path: "/api/test/users", body: { username: "f" },
      expect_status: 201, extract_json: { factory_user_id: "$.user_id" },
    },
    cleanup: {
      method: "DELETE", path: "/api/test/users/{{fields.factory_user_id}}",
      expect_status: 200,
    },
    required_fields: ["factory_user_id"],
  };
  it("create requires a real returned ID; cleanup deletes it", async () => {
    const calls: string[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${new URL(url).pathname}`);
      return init.method === "POST"
        ? new Response(JSON.stringify({ user_id: "USR-0001" }), { status: 201 })
        : new Response(JSON.stringify({ deleted: "USR-0001" }), { status: 200 });
    }) as typeof fetch;
    const created = await createFixtureData(fixture, {
      baseUrl: "http://127.0.0.1:9", fetchFn,
    });
    expect(created.fields.factory_user_id).toBe("USR-0001");
    const status = await cleanupFixtureData(fixture, {
      baseUrl: "http://127.0.0.1:9", fields: created.fields, fetchFn,
    });
    expect(status).toBe(200);
    expect(calls).toEqual(["POST /api/test/users", "DELETE /api/test/users/USR-0001"]);
  });
  it("multi-step cleanup chains extracted fields (lookup slug, then delete)", async () => {
    const calls: string[] = [];
    const chain: DataFixture = {
      ...fixture,
      cleanup: [
        { method: "GET", path: "/api/articles?author=f",
          extract_json: { slug: "$.articles[?title=My Article].slug" } },
        { method: "DELETE", path: "/api/articles/{{fields.slug}}",
          headers: { authorization: "Token {{fields.token}}" }, expect_status: 200 },
      ],
    };
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${new URL(url).pathname}`);
      return init.method === "GET"
        ? new Response(JSON.stringify({ articles: [
          { title: "Other", slug: "other-1" },
          { title: "My Article", slug: "my-article-1" }] }), { status: 200 })
        : new Response("{}", { status: 200 });
    }) as typeof fetch;
    const status = await cleanupFixtureData(chain, {
      baseUrl: "http://127.0.0.1:9", fields: { token: "jwt" }, fetchFn,
    });
    expect(status).toBe(200);
    expect(calls).toEqual(["GET /api/articles", "DELETE /api/articles/my-article-1"]);
  });
  it("cleanup chain failure stops the chain and names the step", async () => {
    const chain: DataFixture = {
      ...fixture,
      cleanup: [
        { method: "GET", path: "/api/articles",
          extract_json: { slug: "$.articles[?title=Missing].slug" } },
        { method: "DELETE", path: "/api/articles/{{fields.slug}}" },
      ],
    };
    const fetchFn = (async () => new Response(
      JSON.stringify({ articles: [] }), { status: 200 })) as typeof fetch;
    await expect(cleanupFixtureData(chain, {
      baseUrl: "http://127.0.0.1:9", fetchFn,
    })).rejects.toThrow(/cleanup step 1\/2.*found no value/);
  });
  it("create without an ID in the response fails", async () => {
    const fetchFn = (async () => new Response("{}", { status: 201 })) as typeof fetch;
    await expect(createFixtureData(fixture, {
      baseUrl: "http://127.0.0.1:9", fetchFn,
    })).rejects.toThrow(/found no value|no real/);
  });
});

describe("mock record/replay/stale", () => {
  it("records, replays deterministically, stale contract fails explicitly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "rift-mock-"));
    const storePath = join(dir, "mock.json");
    const upstream = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ provider: "demo-pay", status: "available" }));
    });
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
    const addr = upstream.address();
    const target = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
    try {
      const recorder = await startMockServer({
        mode: "record", storePath, targetBaseUrl: target,
      });
      const recorded = await fetch(`${recorder.url}/api/payment/status`);
      expect(recorded.status).toBe(200);
      expect(await recorded.json()).toEqual({ provider: "demo-pay", status: "available" });
      await recorder.close();
      expect(loadMockStore(storePath).entries).toHaveLength(1);
      expect(checkMockStore(loadMockStore(storePath)).ok).toBe(true);

      const replay = await startMockServer({ mode: "replay", storePath });
      const first = await (await fetch(`${replay.url}/api/payment/status`)).json();
      const second = await (await fetch(`${replay.url}/api/payment/status`)).json();
      expect(first).toEqual(second);
      const stale = await fetch(`${replay.url}/api/payment/status?changed=1`);
      expect(stale.status).toBe(502);
      expect((await stale.json() as { error: string }).error).toBe("MOCK_STALE");
      await replay.close();
    } finally {
      upstream.close();
    }
    // Hand-editing the recorded contract makes the store stale.
    const store = loadMockStore(storePath);
    const entry = store.entries[0] as NonNullable<typeof store.entries[0]>;
    entry.request.path = "/api/payment/changed";
    writeFileSync(storePath, JSON.stringify(store));
    expect(checkMockStore(loadMockStore(storePath)).ok).toBe(false);
    expect(checkMockStore(loadMockStore(storePath)).problems[0]).toContain("STALE");
    await expect(startMockServer({ mode: "replay", storePath }))
      .rejects.toThrow(/STALE/);
    expect(mockRequestHash("GET", "/a", "", null))
      .toBe(mockRequestHash("get", "/a", "", null));
    expect(readFileSync(storePath, "utf8")).toContain("changed");
  });
});
