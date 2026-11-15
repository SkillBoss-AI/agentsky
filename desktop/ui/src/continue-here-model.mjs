import { failureCopy } from "./web-failure-copy.mjs";

/**
 * What the alert says when a cloud chat could not continue on this Mac: the sentence the platform or the shell wrote
 * for a person (the agent is still working, the agent is not installed here), or else what to do next.
 */
export function continueHereFailure(cause) {
  return failureCopy(cause, "Try again, or keep it in the cloud.");
}
