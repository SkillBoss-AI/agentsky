// What the agent-use routes accept. Those routes have no zod of their own: each reads its body by hand and refuses in its
// own words. So an input schema here states exactly what the handler reads, and never less: it is checked against every
// pinned call the route accepts, and the route, not the schema, keeps answering. Tighten a schema only together with the
// route that enforces it.
import { z } from "zod";

/**
 * The body of a route that reads it with `jsonObject`: a JSON value that is not an object, or no readable JSON at all,
 * reads as no fields rather than an error, and fields the route does not name are ignored.
 */
export const jsonObjectBody = <S extends z.ZodRawShape>(shape: S) =>
  z.preprocess((value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {}), z.looseObject(shape));

/** A field the route reads only when it has this type; any other value reads as absent, which the route accepts. */
export const lenient = <T extends z.ZodType>(type: T) => type.optional().catch(undefined);

/** A body read with an empty-means-`{}` reader: no body reads as an empty object, which the inner schema then judges. */
export const emptyBodyAsObject = <T extends z.ZodType>(schema: T) => z.preprocess((value) => (value === null || value === undefined ? {} : value), schema);
