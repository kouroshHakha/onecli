import { generateKeyPairSync } from "crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveConnectCredentials } from "./connect-credentials";
import { githubApp } from "./github-app";

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs1", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

const stubGitHub = (overrides: Record<string, unknown> = {}) => {
  const replies: Record<string, unknown> = {
    "/app": { slug: "my-agent" },
    "/app/installations": [{ id: 42 }],
    "/app/installations/42/access_tokens": {
      token: "ghs_x",
      expires_at: "2030-01-01T00:00:00Z",
      permissions: { contents: "write" },
    },
    "/app/installations/42": {
      account: { login: "me", type: "User" },
      repository_selection: "selected",
    },
    "/installation/repositories": {
      total_count: 1,
      repositories: [{ full_name: "me/memory" }],
    },
    "/users/my-agent%5Bbot%5D": { id: 7 },
    ...overrides,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      const reply = replies[new URL(url).pathname];
      return reply === undefined
        ? new Response(JSON.stringify({ message: "Not Found" }), {
            status: 404,
          })
        : new Response(JSON.stringify(reply));
    }),
  );
};

const connect = (key = privateKey) =>
  resolveConnectCredentials("github-app", githubApp, {
    method: "credentials_import",
    label: "agent-one",
    fields: { appId: "123", privateKey: key },
  });

describe("connecting an installed GitHub App directly", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("stores what the gateway needs to renew tokens", async () => {
    stubGitHub();
    const result = await connect();
    expect(result).toMatchObject({
      ok: true,
      credentials: {
        type: "github_app",
        app_id: "123",
        installation_id: "42",
        private_key: privateKey.trim(),
        access_token: "ghs_x",
      },
      metadata: { appSlug: "my-agent", botUserId: 7, repos: ["me/memory"] },
    });
  });

  it("restores a key that was pasted onto one line", async () => {
    stubGitHub();
    const result = await connect(privateKey.trim().replace(/\n/g, " "));
    expect(result).toMatchObject({
      credentials: { private_key: privateKey.trim() },
    });
  });

  it("still connects when the bot user can't be looked up", async () => {
    stubGitHub({ "/users/my-agent%5Bbot%5D": undefined });
    expect(await connect()).toMatchObject({ ok: true });
  });

  it("refuses an app that isn't installed, or a bad key", async () => {
    stubGitHub({ "/app/installations": [] });
    await expect(connect()).rejects.toThrow("not installed anywhere yet");
    await expect(connect("nonsense")).rejects.toThrow(
      "not a valid private key",
    );
  });
});
