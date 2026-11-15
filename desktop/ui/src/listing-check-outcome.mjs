const OUTCOMES = { pass: "Passed", fail: "Failed", passed: "Passed", failed: "Did not pass", skipped: "Not run", error: "Could not run" };

/** A check outcome in the native listing's words, using the API's pass/fail statuses. */
export function listingCheckOutcome(status) {
  return OUTCOMES[status] ?? status;
}
