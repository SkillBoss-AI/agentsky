/**
 * Package-boundary lint for @agent/trace-theme.
 *
 * Blocks imports that would couple this zero-dependency design layer to
 * application internals. Intentionally NOT wired into ci.yml — the package
 * boundary contract is still settling as Phase B matures.
 */

// @typescript-eslint/parser is a workspace-level devDependency available
// via npm workspaces. It must be present for `eslint src` to parse .tsx files.
import tsParser from "@typescript-eslint/parser";

export default [
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: {
      parser: tsParser,
    },
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/*"],
              message:
                "@/ is the asteroids app alias — import it from the package instead.",
            },
            {
              group: ["ast-db", "ast-db/*"],
              message:
                "ast-db is a server-only database package and must not be imported from a design primitive.",
            },
            {
              group: ["web-auth", "web-auth/*"],
              message:
                "web-auth is an application-layer auth package and must not be imported from a design primitive.",
            },
            {
              group: ["next/navigation"],
              message:
                "next/navigation ties this package to Next.js — use framework-agnostic callbacks instead.",
            },
          ],
        },
      ],
    },
  },
];
