import type { LocatorCandidate } from "./index.js";

/**
 * List-item semantic scope (design evaluation 2026-12-21).
 *
 * Real apps often have no per-item data-testid, and a global
 * role+name locator is ambiguous across list items (Conduit favorite:
 * two `( 0 )` buttons). The frozen locator whitelist already contains
 * `scope_semantic`, but its web semantics were never defined
 * (runner-web probe returned 0 matches). This module defines them
 * without new candidate fields:
 *
 *   { strategy: "scope_semantic", role: "button",
 *     description: "Alpha article anchor" }
 *
 * `description` is the exact accessible name of a stable anchor node
 * (typically the item title heading); `role` (+ optional exact
 * `name`) identifies the target inside the anchor's item block.
 *
 * Item block resolution over the agent-browser snapshot tree,
 * fail-closed at every step:
 *  1. Semantic container: smallest ancestor subtree of the anchor
 *     containing exactly one target and no other anchor match
 *     (card / listitem / table-row layouts).
 *  2. Repeating sibling unit: when the item is split across sibling
 *     subtrees (Conduit: header generic + title link are siblings,
 *     no article container exists), the anchor's ancestor child must
 *     belong to a run of >=2 structurally identical sibling units;
 *     the unit containing the anchor is the block. Repetition is
 *     what distinguishes the item's own header from the next item's.
 *  3. Anything else (no anchor, duplicate anchors resolving to
 *     different targets, block with 0 or >1 targets, conflicting
 *     strategies) is ambiguous / not found — never first-match.
 *
 * The same definition applies on mobile: runner-mobile converts its
 * accessibility snapshot (nested tree when present, otherwise the flat
 * node sequence / container groups) to this tree shape and resolves
 * with this function, acting only on the resolved runtime ref. See
 * docs/design/locator-semantic-scope.md.
 */
export interface SnapshotTreeNode {
  role: string;
  name: string;
  ref?: string;
  depth: number;
  children: SnapshotTreeNode[];
  parent?: SnapshotTreeNode;
}

function decodeQuoted(raw: string): string {
  try { return JSON.parse(`"${raw}"`) as string; } catch { return raw; }
}

const ICON_GLYPHS = /[\uE000-\uF8FF\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]/gu;
/** Strip Unicode private-use glyphs (icon fonts such as Ionicons/Font
 *  Awesome) from an accessible name before name matching. These glyphs
 *  are visual icons, not semantic text; keeping them makes the same
 *  element match or fail depending on whether an icon-font CDN loaded. */
export function stripIconGlyphs(name: string): string {
  return name.replace(ICON_GLYPHS, "").trim();
}

/** Parse agent-browser snapshot text (indented accessibility tree). */
export function parseSnapshotTree(text: string): SnapshotTreeNode[] {
  const roots: SnapshotTreeNode[] = [];
  // Track indentation width per open node instead of assuming a fixed
  // 2-space unit: depth is relative to the previous open ancestor, so
  // any consistent indentation (2/4 spaces, tabs) parses identically.
  const stack: Array<{ indent: number; node: SnapshotTreeNode }> = [];
  for (const line of text.split("\n")) {
    const m = /^(\s*)- ([A-Za-z][\w-]*)(?: "((?:\\.|[^"\\])*)")?(.*)$/.exec(line);
    if (!m) continue;
    const indent = (m[1] ?? "").length;
    while (stack.length > 0
      && (stack[stack.length - 1]?.indent ?? -1) >= indent) {
      stack.pop();
    }
    const ref = /ref=([A-Za-z0-9_-]+)/.exec(m[4] ?? "")?.[1];
    const node: SnapshotTreeNode = {
      role: (m[2] ?? "").toLowerCase(),
      name: stripIconGlyphs(m[3] !== undefined ? decodeQuoted(m[3]) : ""),
      ...(ref ? { ref } : {}),
      depth: stack.length,
      children: [],
    };
    const parent = stack[stack.length - 1]?.node;
    if (parent) {
      node.parent = parent;
      parent.children.push(node);
    } else {
      roots.push(node);
    }
    stack.push({ indent, node });
  }
  return roots;
}

function* walk(node: SnapshotTreeNode): Generator<SnapshotTreeNode> {
  yield node;
  for (const child of node.children) yield* walk(child);
}

function subtree(node: SnapshotTreeNode): SnapshotTreeNode[] {
  return [...walk(node)];
}

function isTarget(
  node: SnapshotTreeNode, candidate: LocatorCandidate,
): boolean {
  if (candidate.role
    && node.role !== candidate.role.toLowerCase()) return false;
  if (candidate.name !== undefined) {
    return candidate.exact === false
      ? node.name.toLowerCase().includes(candidate.name.toLowerCase())
      : node.name === candidate.name;
  }
  return true;
}

/** Shallow structural signature: role + descendant roles to depth 2. */
function signature(node: SnapshotTreeNode): string {
  const parts = [node.role];
  const visit = (n: SnapshotTreeNode, d: number): void => {
    if (d > 2) return;
    for (const c of n.children) {
      parts.push(`${d}:${c.role}`);
      visit(c, d + 1);
    }
  };
  visit(node, 1);
  return parts.join("|");
}

export interface SemanticScopeResult {
  /** 1 = unique (ref set), 0 = not found, >1 = ambiguous. */
  matches: number;
  ref?: string;
  anchorMatches: number;
  /** How the block was found, for evidence/diagnosis. */
  via?: "container" | "repeating-unit";
}

export function resolveSemanticScope(
  snapshotText: string, candidate: LocatorCandidate,
): SemanticScopeResult {
  return resolveSemanticScopeTree(parseSnapshotTree(snapshotText), candidate);
}

/** Resolve over an already-parsed snapshot tree (web text snapshots and
 *  mobile accessibility trees share this exact algorithm). Node names
 *  and candidate description/name must use the same case convention;
 *  callers with case-insensitive name matching lower-case both. */
export function resolveSemanticScopeTree(
  roots: SnapshotTreeNode[], candidate: LocatorCandidate,
  options: { excludeRootContainer?: boolean } = {},
): SemanticScopeResult {
  const anchorText = candidate.description;
  if (!anchorText || !candidate.role) {
    return { matches: 0, anchorMatches: 0 };
  }
  const all = roots.flatMap((r) => subtree(r));
  const anchors = all.filter((n) => n.name === anchorText);
  if (anchors.length === 0) return { matches: 0, anchorMatches: 0 };

  const resolved = new Map<string, "container" | "repeating-unit">();
  let ambiguous = 0;

  for (const anchor of anchors) {
    // 1. Semantic container: smallest ancestor subtree with exactly
    //    one target and no other anchor. Several targets in that
    //    ancestor are ambiguous unless the repeating-unit pass narrows
    //    them to one.
    let containerHit: SnapshotTreeNode | undefined;
    let containerAmbiguous = 0;
    for (let p = anchor.parent; p; p = p.parent) {
      // A whole-screen/synthetic root containing exactly one target is
      // not evidence the target belongs to the anchor's item.
      if (options.excludeRootContainer && roots.includes(p)) break;
      const nodes = subtree(p);
      if (nodes.filter((n) => n.name === anchorText).length > 1) break;
      const targets = nodes.filter((n) => n !== anchor && isTarget(n, candidate));
      if (targets.length === 1) { containerHit = targets[0]; break; }
      if (targets.length > 1) {
        containerAmbiguous = targets.length;
        break;
      }
    }
    if (containerHit?.ref) {
      resolved.set(containerHit.ref, "container");
      continue;
    }
    // 2. Repeating sibling unit at each ancestor level. Alignment
    //    phase can be ambiguous (header+title vs title+next-header
    //    both repeat); the phase whose identical-unit run is longest
    //    wins, a tie between different targets fails closed.
    const unitCandidates: Array<{ ref: string; units: number; period: number }> = [];
    let unitAmbiguous = 0;
    for (let child: SnapshotTreeNode = anchor; child.parent; child = child.parent) {
      const siblings = child.parent.children;
      const idx = siblings.indexOf(child);
      for (let period = 1; period <= 4; period++) {
        // Unit boundaries are aligned so the anchor child is inside
        // one unit; try every alignment offset for this period.
        for (let offset = 0; offset < period; offset++) {
          const start = idx - ((idx - offset) % period + period) % period;
          if (start < 0 || start + period > siblings.length) continue;
          const unitSig = siblings.slice(start, start + period)
            .map(signature).join("||");
          // Count consecutive identical units around this one.
          let units = 1;
          for (let s = start - period; s >= 0; s -= period) {
            if (siblings.slice(s, s + period).map(signature).join("||") !== unitSig) break;
            units++;
          }
          for (let s = start + period; s + period <= siblings.length; s += period) {
            if (siblings.slice(s, s + period).map(signature).join("||") !== unitSig) break;
            units++;
          }
          if (units < 2) continue;
          const block = siblings.slice(start, start + period)
            .flatMap((n) => subtree(n));
          if (block.filter((n) => n.name === anchorText).length !== 1) continue;
          const targets = block.filter(
            (n) => n !== anchor && isTarget(n, candidate));
          if (targets.length === 1 && targets[0]?.ref) {
            unitCandidates.push({ ref: targets[0].ref, units, period });
          } else if (targets.length > 1) {
            unitAmbiguous = Math.max(unitAmbiguous, targets.length);
          }
        }
      }
    }
    if (unitCandidates.length > 0) {
      // Longest identical-unit run wins; equal run length prefers the
      // shorter period. A tie at the same run length and period between
      // different targets fails closed.
      unitCandidates.sort((a, b) => b.units - a.units || a.period - b.period);
      const best = unitCandidates[0] as { ref: string; units: number; period: number };
      const tied = unitCandidates.filter(
        (c) => c.units === best.units && c.period === best.period
          && c.ref !== best.ref);
      if (tied.length > 0) ambiguous = Math.max(ambiguous, 2);
      else resolved.set(best.ref, "repeating-unit");
    } else if (unitAmbiguous > 1) {
      ambiguous = Math.max(ambiguous, unitAmbiguous);
    } else if (containerAmbiguous > 1) {
      ambiguous = Math.max(ambiguous, containerAmbiguous);
    }
  }

  // Duplicate anchors always fail closed: even if one anchor resolves
  // cleanly and another is ambiguous/unresolved, resolving the first
  // would silently pick the first match.
  if (ambiguous > 1 || anchors.length > 1) {
    return {
      matches: Math.max(ambiguous, resolved.size, anchors.length),
      anchorMatches: anchors.length,
    };
  }
  if (resolved.size === 1) {
    const [ref, via] = [...resolved.entries()][0] as [string, "container" | "repeating-unit"];
    return { matches: 1, ref, anchorMatches: anchors.length, via };
  }
  if (resolved.size > 1) {
    return { matches: resolved.size, anchorMatches: anchors.length };
  }
  return { matches: 0, anchorMatches: anchors.length };
}
