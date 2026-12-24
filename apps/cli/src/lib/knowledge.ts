import { KnowledgeRegistry } from "@rift/knowledge";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Project, loadProject } from "../project.js";

export function registryFromProject(project: Project): KnowledgeRegistry {
  return new KnowledgeRegistry({
    capabilities: project.capabilities, scenarios: project.scenarios,
    recipes: project.recipes, assertions: project.assertions,
    candidates: project.candidates, domain: project.domain,
    evidence: project.evidence,
    negativeKnowledge: project.negativeKnowledge,
  });
}

export function writeKnowledgeIndex(project: Project): string {
  const dir = join(project.root, "knowledge");
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "index.json");
  const index = registryFromProject(project).toIndex();
  writeFileSync(path, `${JSON.stringify(index, null, 2)}\n`);
  return path;
}

/** Keep a persisted index honest after promote/retire, without creating one
 *  the operator never asked for. */
export function refreshKnowledgeIndexIfPresent(project: Project): void {
  if (existsSync(join(project.root, "knowledge", "index.json"))) {
    writeKnowledgeIndex(loadProject(project.root));
    console.log("  knowledge/index.json refreshed");
  }
}
