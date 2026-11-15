/** What a chat says while its cloud computer boots: the part of the boot the platform reported (`provisioningStage`), in the web's words, never a guess from elapsed time. */
export function bootLabel(stage) {
  if (stage === "starting_agent") return "Starting the agent";
  if (stage === "creating_computer") return "Creating the computer";
  return "Starting up";
}
