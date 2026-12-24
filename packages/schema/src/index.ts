import { Ajv2020 } from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import projectSchema from "../schemas/project.schema.json" with { type: "json" };
import scenarioSchema from "../schemas/scenario.schema.json" with { type: "json" };
import capabilitySchema from "../schemas/capability.schema.json" with { type: "json" };
import recipeSchema from "../schemas/recipe.schema.json" with { type: "json" };
import assertionSchema from "../schemas/assertion.schema.json" with { type: "json" };
import evidenceSchema from "../schemas/evidence.schema.json" with { type: "json" };
import candidateSchema from "../schemas/candidate.schema.json" with { type: "json" };
import fixtureSchema from "../schemas/fixture.schema.json" with { type: "json" };
import negativeKnowledgeSchema from "../schemas/negative-knowledge.schema.json" with { type: "json" };

export const schemas = {
  project: projectSchema, scenario: scenarioSchema, capability: capabilitySchema,
  recipe: recipeSchema, assertion: assertionSchema, evidence: evidenceSchema, candidate: candidateSchema, fixture: fixtureSchema, "negative-knowledge": negativeKnowledgeSchema,
} as const;
export type SchemaName = keyof typeof schemas;
export interface ValidationResult { valid: boolean; errors: string[]; }

const ajv = new Ajv2020({ allErrors: true, strict: false });
const addFormats = (
  addFormatsModule as unknown as { default?: typeof addFormatsModule }
).default ?? addFormatsModule;
(addFormats as unknown as (instance: Ajv2020) => void)(ajv);
const validators = Object.fromEntries(
  Object.entries(schemas).map(([name, schema]) => [name, ajv.compile(schema)]),
) as Record<SchemaName, ReturnType<typeof ajv.compile>>;

export function validate(name: SchemaName, data: unknown): ValidationResult {
  const fn = validators[name];
  const valid = fn(data) as boolean;
  const errors = (fn.errors ?? []).map(
    (e) => `${e.instancePath || "/"} ${e.message ?? "invalid"}`.trim(),
  );
  return { valid, errors };
}
export const validateProject = (d: unknown) => validate("project", d);
export const validateScenario = (d: unknown) => validate("scenario", d);
export const validateCapability = (d: unknown) => validate("capability", d);
export const validateRecipe = (d: unknown) => validate("recipe", d);
export const validateAssertion = (d: unknown) => validate("assertion", d);
export const validateEvidence = (d: unknown) => validate("evidence", d);
export const validateCandidate = (d: unknown) => validate("candidate", d);
export const validateFixture = (d: unknown) => validate("fixture", d);
export const validateNegativeKnowledge = (d: unknown) => validate("negative-knowledge", d);
