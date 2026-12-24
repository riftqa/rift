import { describe, expect, it } from "vitest";
import {
  resolveSemanticScope, stripIconGlyphs,
} from "../../packages/contracts/src/semantic-scope.js";
import {
  AgentBrowserExplorationSession,
  type ExploreAction, type ExploreContext,
} from "../../packages/explorer/src/index.js";

// Real Conduit feed tree (agent-browser 0.45.1, 2026-12-21): article
// header (author + favorite button) and title link are SIBLINGS —
// there is no per-article container ancestor.
const CONDUIT_FEED = `
- generic [ref=e5] clickable [onclick]
  - main
    - generic
      - list
        - listitem [level=1]
          - button "Your Feed" [ref=e27]
        - listitem [level=1]
          - button "Global Feed" [ref=e28]
      - generic
        - link "scope-user" [ref=e13]
          - image "scope-user"
        - generic
          - link "scope-user" [ref=e29]
          - StaticText "December 21, 2026"
        - button "( 0 )" [ref=e14]
        - StaticText "( 0 )"
      - link "Beta article anchor d Read more..." [ref=e9]
        - heading "Beta article anchor" [level=1, ref=e15]
        - paragraph
          - StaticText "d"
        - StaticText "Read more..."
      - generic
        - link "scope-user" [ref=e16]
          - image "scope-user"
        - generic
          - link "scope-user" [ref=e30]
          - StaticText "December 21, 2026"
        - button "( 0 )" [ref=e17]
        - StaticText "( 0 )"
      - link "Alpha article anchor d Read more..." [ref=e10]
        - heading "Alpha article anchor" [level=1, ref=e18]
        - paragraph
          - StaticText "d"
        - StaticText "Read more..."
      - navigation "Pagination" [ref=e11]
        - button "Previous page" [disabled, ref=e19]
        - button "Next page" [disabled, ref=e21]
`;

const CARD_LIST = `
- main
  - list
    - listitem
      - heading "First card" [ref=e1]
      - button "Delete" [ref=e2]
    - listitem
      - heading "Second card" [ref=e3]
      - button "Delete" [ref=e4]
`;

describe("resolveSemanticScope", () => {
  it("resolves Conduit favorite button by article title anchor", () => {
    const alpha = resolveSemanticScope(CONDUIT_FEED, {
      strategy: "scope_semantic", role: "button",
      description: "Alpha article anchor",
    });
    expect(alpha).toMatchObject({ matches: 1, ref: "e17", via: "repeating-unit" });
    const beta = resolveSemanticScope(CONDUIT_FEED, {
      strategy: "scope_semantic", role: "button",
      description: "Beta article anchor",
    });
    expect(beta).toMatchObject({ matches: 1, ref: "e14" });
  });

  it("phase disambiguation: first of three articles picks longest run", () => {
    // header+title and title+next-header both repeat; the true phase
    // covers 3 units, the shifted phase only 2.
    const three = CONDUIT_FEED.replace(
      '- navigation "Pagination" [ref=e11]',
      `- generic
        - link "scope-user" [ref=e31]
          - image "scope-user"
        - generic
          - link "scope-user" [ref=e32]
          - StaticText "December 21, 2026"
        - button "( 0 )" [ref=e33]
        - StaticText "( 0 )"
      - link "Gamma article anchor d Read more..." [ref=e34]
        - heading "Gamma article anchor" [level=1, ref=e35]
        - paragraph
          - StaticText "d"
        - StaticText "Read more..."
      - navigation "Pagination" [ref=e11]`);
    const beta = resolveSemanticScope(three, {
      strategy: "scope_semantic", role: "button",
      description: "Beta article anchor",
    });
    expect(beta).toMatchObject({ matches: 1, ref: "e14" });
    const gamma = resolveSemanticScope(three, {
      strategy: "scope_semantic", role: "button",
      description: "Gamma article anchor",
    });
    expect(gamma).toMatchObject({ matches: 1, ref: "e33" });
  });

  it("resolves card/container layouts via ancestor subtree", () => {
    const r = resolveSemanticScope(CARD_LIST, {
      strategy: "scope_semantic", role: "button", name: "Delete",
      description: "Second card",
    });
    expect(r).toMatchObject({ matches: 1, ref: "e4", via: "container" });
  });

  it("duplicate anchor text is ambiguous, never first-match", () => {
    const dup = CONDUIT_FEED.replaceAll("Beta article anchor", "Alpha article anchor");
    const r = resolveSemanticScope(dup, {
      strategy: "scope_semantic", role: "button",
      description: "Alpha article anchor",
    });
    expect(r.matches).toBeGreaterThan(1);
    expect(r.ref).toBeUndefined();
  });

  it("missing anchor is not found", () => {
    const r = resolveSemanticScope(CONDUIT_FEED, {
      strategy: "scope_semantic", role: "button",
      description: "No such article",
    });
    expect(r).toMatchObject({ matches: 0, anchorMatches: 0 });
  });

  it("single item without repetition or container fails closed", () => {
    // One article only: header/title siblings, no repeating unit to
    // prove which header belongs to the title.
    const single = `
- main
  - generic
    - generic
      - link "scope-user" [ref=e13]
      - button "( 0 )" [ref=e14]
    - link "Only article d Read more..." [ref=e9]
      - heading "Only article" [level=1, ref=e15]
`;
    const r = resolveSemanticScope(single, {
      strategy: "scope_semantic", role: "button",
      description: "Only article",
    });
    // Container ancestor (generic) contains exactly one button and
    // one anchor, so this resolves via container.
    expect(r).toMatchObject({ matches: 1, ref: "e14", via: "container" });
  });

  it("block with two same-role targets is ambiguous", () => {
    const two = CARD_LIST.replace(
      '- button "Delete" [ref=e4]',
      '- button "Delete" [ref=e4]\n      - button "Delete" [ref=e5]');
    const r = resolveSemanticScope(two, {
      strategy: "scope_semantic", role: "button", name: "Delete",
      description: "Second card",
    });
    expect(r.matches).toBeGreaterThan(1);
  });

  it("parses snapshots with 4-space or tab indentation", () => {
    const four = CONDUIT_FEED.replace(/^( +)/gm, (s) => s + s);
    const tabs = CONDUIT_FEED.replace(/^( +)/gm, (s) => "\t".repeat(s.length / 2));
    for (const tree of [four, tabs]) {
      const alpha = resolveSemanticScope(tree, {
        strategy: "scope_semantic", role: "button",
        description: "Alpha article anchor",
      });
      expect(alpha).toMatchObject({ matches: 1, ref: "e17", via: "repeating-unit" });
      const card = resolveSemanticScope(
        CARD_LIST.replace(/^( +)/gm, (s) => "\t".repeat(s.length / 2)), {
          strategy: "scope_semantic", role: "button", name: "Delete",
          description: "Second card",
        });
      expect(card).toMatchObject({ matches: 1, ref: "e4", via: "container" });
    }
  });

  it("ignores icon-font private-use glyphs in web snapshot names", () => {
    expect(stripIconGlyphs("\uf12cNew Article")).toBe("New Article");
    expect(stripIconGlyphs("\uf141( 1 )")).toBe("( 1 )");
    const tree = CARD_LIST.replace(
      '- button "Delete" [ref=e4]',
      '- button "\uf141Delete" [ref=e4]');
    const r = resolveSemanticScope(tree, {
      strategy: "scope_semantic", role: "button", name: "Delete",
      description: "Second card",
    });
    expect(r).toMatchObject({ matches: 1, ref: "e4", via: "container" });
  });

  it("duplicate anchors fail closed even when only one resolves", () => {
    // One duplicate anchor resolves uniquely, the other is ambiguous:
    // must not silently return the first match.
    const asymmetric = `
- main
  - listitem
    - heading "Item" [ref=h1]
    - button "Delete" [ref=b1]
  - listitem
    - heading "Item" [ref=h2]
    - button "Delete" [ref=b2]
    - button "Delete" [ref=b3]
`;
    const r = resolveSemanticScope(asymmetric, {
      strategy: "scope_semantic", role: "button", name: "Delete",
      description: "Item",
    });
    expect(r.anchorMatches).toBe(2);
    expect(r.matches).toBeGreaterThan(1);
    expect(r.ref).toBeUndefined();
  });
});

describe("explorer scope_semantic with container scope", () => {
  it("resolves a scoped snapshot and clicks the resolved ref", async () => {
    const tree = `
- list
  - listitem [ref=e10]
    - heading "Alpha card" [ref=e1]
    - button "View" [ref=e2]
  - listitem [ref=e11]
    - heading "Beta card" [ref=e3]
    - button "View" [ref=e4]
`;
    const refs = {
      e1: { role: "heading", name: "Alpha card" },
      e2: { role: "button", name: "View" },
      e3: { role: "heading", name: "Beta card" },
      e4: { role: "button", name: "View" },
    };
    const commands: string[][] = [];
    const url = "http://127.0.0.1:4173/#/";
    const session = new AgentBrowserExplorationSession({
      policyRules: { readTerms: ["View"] },
      runCommand: async (args) => {
        const cmd = args.slice(2);
        commands.push(cmd);
        const json = (data: unknown) => ({
          code: 0, stdout: JSON.stringify({ success: true, data }), stderr: "",
        });
        if (cmd[0] === "open") return { code: 0, stdout: "ok", stderr: "" };
        if (cmd[0] === "get" && cmd[1] === "url") return json({ url });
        if (cmd[0] === "snapshot") return json({ refs, snapshot: tree });
        if (cmd[0] === "click") return { code: 0, stdout: "ok", stderr: "" };
        return { code: 0, stdout: "ok", stderr: "" };
      },
    });
    const context: ExploreContext = {
      explorationId: "exp-scope-container",
      scenarioId: "article.favorite_flow",
      environment: "local",
      baseUrl: "http://127.0.0.1:4173/",
      scenarioAuthorization: "L-READ",
      budget: { tokens: 1_000, steps: 10, wallClockMs: 10_000 },
    };
    await session.start(context);
    const action: ExploreAction = {
      intent: "view beta card",
      action: { kind: "click" },
      target: {
        scope: { app: "conduit", container: "card-list" },
        semantic: { role: "button", accessible_name: "View", purpose: "view" },
        locatorCandidates: [{
          strategy: "scope_semantic", role: "button", name: "View",
          description: "Beta card",
        }],
      },
      expectedSideEffect: "L-READ",
    };
    const result = await session.performAction(action);
    expect(result.status, result.reason).toBe("EXECUTED");
    expect(commands.find((c) => c[0] === "snapshot"))
      .toContain('[data-testid="card-list"]');
    expect(commands.find((c) => c[0] === "click")).toEqual(["click", "@e4"]);
    await session.close();
  });

  it("observation exposes nested item grouping without refs or testids", async () => {
    const tree = `
- main
  - heading "我的订单" [ref=e1]
  - list
    - listitem
      - StaticText "ORD-HISTORY-001 待支付"
      - button "查看订单详情" [ref=e5]
    - listitem
      - StaticText "ORD-DECOY-001 已完成"
      - button "查看订单详情" [ref=e6]
`;
    const refs = {
      e1: { role: "heading", name: "我的订单" },
      e5: { role: "button", name: "查看订单详情" },
      e6: { role: "button", name: "查看订单详情" },
    };
    const url = "http://127.0.0.1:4173/";
    const session = new AgentBrowserExplorationSession({
      resumeExistingSession: true,
      runCommand: async (args) => {
        const cmd = args.slice(2);
        const json = (data: unknown) => ({
          code: 0, stdout: JSON.stringify({ success: true, data }), stderr: "",
        });
        if (cmd[0] === "get" && cmd[1] === "url") return json({ url });
        if (cmd[0] === "snapshot") return json({ refs, snapshot: tree });
        return { code: 0, stdout: "ok", stderr: "" };
      },
    });
    await session.start({
      explorationId: "exp-scope-group",
      scenarioId: "checkout.refund", environment: "local", baseUrl: url,
      scenarioAuthorization: "L-READ",
      budget: { tokens: 1_000, steps: 10, wallClockMs: 10_000 },
    });
    const observation = await session.observe();
    const main = observation.snapshot.find((n) => n.role === "main");
    const list = main?.children?.find((n) => n.role === "list");
    const items = list?.children?.filter((n) => n.role === "listitem") ?? [];
    expect(items).toHaveLength(2);
    expect(items[0]?.children?.map((n) => `${n.role}:${n.accessibleName}`)).toEqual([
      "text:ORD-HISTORY-001 待支付", "button:查看订单详情",
    ]);
    expect(items[1]?.children?.map((n) => `${n.role}:${n.accessibleName}`)).toEqual([
      "text:ORD-DECOY-001 已完成", "button:查看订单详情",
    ]);
    const serialized = JSON.stringify(observation);
    expect(serialized).not.toContain('"ref"');
    expect(serialized).not.toContain('"testId"');
    await session.close();
  });
});
