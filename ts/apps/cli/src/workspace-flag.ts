// `--workspace` is both the global "act in this workspace" option and, on a few
// commands, an option of their own (`sky keys create --workspace <slug>` fixes
// the new key to a workspace). Commander hands a flag the program also defines
// to the program wherever it appears, so the command's own option never saw it.

/** Whether `--workspace` was written after the command's own name — the
 *  command's option — rather than before it, where it is the global one. */
export function workspaceFlagIsCommands(argv: string[], commandPath: string[]): boolean {
  let at = 0;
  let matched = 0;
  for (; at < argv.length && matched < commandPath.length; at += 1) {
    if (argv[at] === commandPath[matched]) matched += 1;
  }
  if (matched < commandPath.length) return false;
  return argv.slice(at).some((arg) => arg === "--workspace" || arg.startsWith("--workspace="));
}

/** Routes a command's boolean workspace flag without letting the global selector consume its next option. */
export function commandWorkspaceArguments(root: import("commander").Command, argv: string[]): string[] {
  let command = root;
  let at = 0;
  const globals: string[] = [];
  const path: string[] = [];
  while (command.commands.length > 0 && at < argv.length) {
    const argument = argv[at];
    const name = argument.split("=", 1)[0];
    const option = root.options.find(candidate => candidate.long === name || candidate.short === name);
    if (option) {
      globals.push(argument); at++;
      if (option.required && !argument.includes("=")) {
        if (at >= argv.length) return argv;
        globals.push(argv[at++]);
      }
      continue;
    }
    const child = command.commands.find(candidate => candidate.name() === argument || candidate.aliases().includes(argument));
    if (!child) return argv;
    path.push(argument); command = child; at++;
  }
  const workspace = command.options.find(option => option.long === "--workspace");
  if (!workspace || workspace.required || workspace.optional) return argv;
  for (let index = at; index < argv.length; index++) {
    const argument = argv[index];
    if (argument === "--") break;
    const name = argument.split("=", 1)[0];
    const option = command.options.find(candidate => candidate.long === name || candidate.short === name);
    if (!option) continue;
    if (option === workspace) {
      root.enablePositionalOptions();
      return [...globals, ...path, ...argv.slice(at)];
    }
    if (option.required && !argument.includes("=")) index++;
    else if (option.optional && !argument.includes("=") && argv[index + 1] && !argv[index + 1].startsWith("-")) index++;
  }
  return argv;
}
