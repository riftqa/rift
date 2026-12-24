import { describe, expect, it } from "vitest";
import {
  cssStringEscape, testIdSelector,
} from "../../packages/contracts/src/index.js";
import {
  scopedNativeSelector,
} from "../../packages/runner-web/src/index.js";
import {
  buildMobileSelector, parseNativeSelector,
} from "../../packages/runner-mobile/src/index.js";

describe("runner-web selector escaping (shared with explorer)", () => {
  it("escapes backslash, quote and control characters CSSOM-style", () => {
    expect(cssStringEscape('a"b\\c\nd[e],f')).toBe('a\\"b\\\\c\\a d[e],f');
    expect(cssStringEscape("x\r\fy\tz")).toBe("x\\d \\c y\\9 z");
    expect(cssStringEscape("a\u0000b")).toBe("a\uFFFDb");
  });

  it("malicious testId cannot terminate the attribute string", () => {
    // Selector-list injection: brackets/comma stay inside the string.
    expect(testIdSelector('a"],[data-testid="b'))
      .toBe('[data-testid="a\\"],[data-testid=\\"b"]');
    // Trailing backslash cannot escape the closing quote.
    expect(testIdSelector("evil\\")).toBe('[data-testid="evil\\\\"]');
    // Newline becomes a hex escape, never a literal line break.
    expect(testIdSelector("a\nb")).toBe('[data-testid="a\\a b"]');
    expect(testIdSelector("a\nb")).not.toContain("\n");
  });

  it("malicious container cannot break out of scope", () => {
    expect(testIdSelector("submit", 'x"] [data-testid="evil'))
      .toBe('[data-testid="x\\"] [data-testid=\\"evil"] '
        + '[data-testid="submit"]');
    expect(testIdSelector("submit", "box\\"))
      .toBe('[data-testid="box\\\\"] [data-testid="submit"]');
    expect(scopedNativeSelector("button.primary", 'x"],body'))
      .toBe('[data-testid="x\\"],body"] button.primary');
    expect(scopedNativeSelector('[data-testid="dup"]', "a\nb"))
      .toBe('[data-testid="a\\a b"] [data-testid="dup"]');
  });

  it("ordinary ids are unchanged", () => {
    expect(testIdSelector("dup-submit", "login-form"))
      .toBe('[data-testid="login-form"] [data-testid="dup-submit"]');
  });
});

describe("runner-mobile selector construction", () => {
  it("crafted role cannot inject selector terms", () => {
    const sel = buildMobileSelector({
      strategy: "role_name", role: 'button label="evil', name: "提交订单",
    });
    expect(sel).toBe('role="button label=\\"evil" label="提交订单"');
    const terms = parseNativeSelector(sel);
    expect(terms).toEqual([
      { key: "role", value: 'button label="evil' },
      { key: "label", value: "提交订单" },
    ]);
    // Safe roles keep the bare form the CLI surface was verified with.
    expect(buildMobileSelector({
      strategy: "role_name", role: "button", name: "提交订单",
    })).toBe('role=button label="提交订单"');
  });

  it("quoted values escape backslash, quote and all control characters", () => {
    const value = 'a"b\\c\nd\re\tf\u0000\u000b\u000c\u001f\u007f';
    const sel = buildMobileSelector({
      strategy: "test_id", value,
    });
    expect(sel).toBe(
      'id="a\\"b\\\\c\\nd\\re\\tf\\x00\\x0b\\x0c\\x1f\\x7f"');
    for (const ch of sel) {
      const code = ch.charCodeAt(0);
      expect(code <= 0x1f || code === 0x7f).toBe(false);
    }
    // Internal parser round-trips to the exact original value.
    expect(parseNativeSelector(sel)).toEqual([{ key: "id", value }]);
  });

  it("parser decodes \\xHH, \\uHHHH and named control escapes", () => {
    // The fixture integration path (fake-agent-device) decodes the same
    // spellings; these are the exact forms quote() emits for controls
    // without a named escape, plus \uHHHH from external selectors.
    expect(parseNativeSelector('label="a\\x0bb\\x1fc\\u000bd\\ne\\rf\\tg"'))
      .toEqual([{ key: "label", value: "a\u000bb\u001fc\u000bd\ne\rf\tg" }]);
    // A literal backslash before x/u is not an escape introducer after
    // decoding: "\\x0b" in the selector is the four characters \x0b.
    expect(parseNativeSelector('label="a\\\\x0b"'))
      .toEqual([{ key: "label", value: "a\\x0b" }]);
  });

  it("label injection stays a single term", () => {
    const sel = buildMobileSelector({
      strategy: "role_name", role: "button", name: 'x" id="evil',
    });
    expect(parseNativeSelector(sel)).toEqual([
      { key: "role", value: "button" },
      { key: "label", value: 'x" id="evil' },
    ]);
  });

  it("scope_semantic has no selector (anchor scope is snapshot-resolved)", () => {
    expect(() => buildMobileSelector({
      strategy: "scope_semantic", role: "button", description: "苹果",
    })).toThrow(/no agent-device selector/);
  });
});
