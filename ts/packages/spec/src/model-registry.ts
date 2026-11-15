import { z } from "zod";

/**
 * The shape of a model registry: which models exist, what they are called and which provider families serve them,
 * in preference order. The schema is code; the data is meant to be supplied at runtime (money charter I5), so a new
 * model or route does not need a release. Prices are not here: the price book already supplies them at runtime.
 */
export const modelRegistryRouteSchema = z.object({
  family: z.string().min(1),
  /** The id this family knows the model by. */
  model: z.string().min(1),
  /** Served only when an operator selects this family as the primary supplier. */
  requiresPrimarySelection: z.boolean().optional(),
});

export const modelRegistryEntrySchema = z.object({
  /** The id callers use. */
  id: z.string().min(1),
  /** The price-book SKU. */
  sku: z.string().min(1),
  aliases: z.array(z.string().min(1)),
  routes: z.array(modelRegistryRouteSchema),
});

export const modelRegistrySchema = z.object({ models: z.array(modelRegistryEntrySchema) }).superRefine(({ models }, context) => {
  const seen = new Set<string>();
  for (const [index, { id }] of models.entries()) {
    if (seen.has(id)) context.addIssue({ code: "custom", path: ["models", index, "id"], message: `model ${id} is listed twice` });
    seen.add(id);
  }
});

export type ModelRegistryRoute = z.infer<typeof modelRegistryRouteSchema>;
export type ModelRegistryEntry = z.infer<typeof modelRegistryEntrySchema>;
export type ModelRegistry = z.infer<typeof modelRegistrySchema>;
