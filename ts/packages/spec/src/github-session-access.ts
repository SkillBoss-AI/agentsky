/** Host-only GitHub authentication for a conversation vault; the sandbox receives an inert placeholder. */
export function githubSessionSecret(token: string) {
  return {
    display_name: "GitHub repository access",
    auth: {
      type: "environment_variable" as const,
      secret_name: "AGENT_GIT_PLACEHOLDER",
      value: Buffer.from(`x-access-token:${token}`, "utf8").toString("base64"),
      allowed_hosts: ["github.com"],
      injection_location: { header: true, body: false, header_name: "Authorization", value_template: "Basic {secret}" },
    },
  };
}
