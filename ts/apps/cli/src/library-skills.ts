import type { Command } from "commander";
import {
  addPlugin, deprecatedCommand, listPluginResources, removePlugin, saveSkillPluginRevision, uploadSkillPlugin,
} from "./plugins.js";

/** The workspace's skills, as `skill:<id>` plugins. */
export function listLibrarySkills(): Promise<unknown> {
  return listPluginResources({ view: "yours", source: "skill" });
}

/**
 * Upload a skill folder as a new `skill:<id>` plugin and make it available to new conversations, or with `id` save it
 * as a new revision of that skill.
 */
export async function writeLibrarySkill(directory: string, options: { id?: string; name?: string; expectedLatestRevision?: string } = {}): Promise<unknown> {
  if (options.id) return saveSkillPluginRevision(`skill:${options.id}`, directory, options.expectedLatestRevision);
  const uploaded = await uploadSkillPlugin(directory, options.name);
  return { ...uploaded, added: await addPlugin(`skill:${uploaded.skill.id}`, {}) };
}

/** Delete a `skill:<id>` plugin. */
export function deleteLibrarySkill(id: string): Promise<unknown> {
  return removePlugin(`skill:${id}`);
}

/** Registers `sky library skills`, whose commands now run their `sky plugins` replacements. */
export function registerLibrarySkillCommands(library: Command): void {
  const librarySkills = library.command("skills").description("deprecated: the workspace's skills are `sky plugins` (skill:<id>)");
  const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
  librarySkills.command("list").description("deprecated: sky plugins list --view yours --source skill")
    .action(async () => {
      deprecatedCommand("library skills list", "list --view yours --source skill");
      print(await listLibrarySkills());
    });
  librarySkills.command("upload <directory>").description("deprecated: sky plugins upload <directory>, then sky plugins add skill:<id>")
    .option("--name <name>", "display name")
    .action(async (directory: string, options: { name?: string }) => {
      deprecatedCommand("library skills upload", `upload ${directory}`);
      print(await writeLibrarySkill(directory, options));
    });
  librarySkills.command("save <id> <directory>").description("deprecated: sky plugins revisions skill:<id> --save <directory>")
    .option("--expected-latest-revision <id>", "refuse if the current revision has changed")
    .action(async (id: string, directory: string, options: { expectedLatestRevision?: string }) => {
      deprecatedCommand("library skills save", `revisions skill:${id} --save ${directory}`);
      print(await writeLibrarySkill(directory, { ...options, id }));
    });
  librarySkills.command("rm <id>").description("deprecated: sky plugins rm skill:<id>")
    .action(async (id: string) => {
      deprecatedCommand("library skills rm", `rm skill:${id}`);
      print(await deleteLibrarySkill(id));
    });
}
