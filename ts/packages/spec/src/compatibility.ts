import { capabilitiesSchema, capabilityGrantsFrom } from "./index";

export { canonicalCapabilityId, capabilityIdInputSchema } from "./index";
export const capabilityInputsSchema = capabilitiesSchema;
export const compatibleCapabilityGrants = capabilityGrantsFrom;
