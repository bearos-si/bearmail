import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useApp } from "../app-context";
import { CAPABILITIES } from "../types";
import { Router } from "../router";
import { SettingsPage } from "./SettingsPage";

vi.mock("../config", async (original) => ({ ...await original<typeof import("../config")>(), hostedWebmail: true }));
vi.mock("../app-context", () => ({ useApp: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function settings(fetch: ReturnType<typeof vi.fn>, call?: ReturnType<typeof vi.fn>) {
  vi.stubGlobal("fetch", fetch);
  vi.mocked(useApp).mockReturnValue({
    client: {
      has: (id: string) => !!call && id === CAPABILITIES.stalwart, call,
      mailAccountId: "account", authorizationHeader: () => "Basic fixture",
    },
    config: { appName: "MTNMail" }, username: "alex@example.test", identities: [], notify: vi.fn(),
  } as unknown as ReturnType<typeof useApp>);
  render(<Router><SettingsPage /></Router>);
}

it("uses the signed-in mailbox to create, reveal once, and revoke an MCP key without a second login", async () => {
  const empty = { keys: [], locked: false };
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json(empty))
    .mockResolvedValueOnce(Response.json({ id: "key-1", secret: "mtn_fixture" }))
    .mockResolvedValueOnce(Response.json({ keys: [{ id: "key-1", description: "Planner", creator: "mailbox" }], locked: false }))
    .mockResolvedValueOnce(Response.json({ ok: true }))
    .mockResolvedValueOnce(Response.json(empty));
  settings(fetch);
  expect(await screen.findByRole("link", { name: "AI agent setup guide" })).toHaveAttribute("href", "/agents");
  const name = await screen.findByLabelText("API key name");
  fireEvent.change(name, { target: { value: "  Planner " } });
  fireEvent.click(screen.getByRole("button", { name: "Generate API key" }));
  expect(await screen.findByLabelText("New API key")).toHaveValue("mtn_fixture");
  expect(fetch).toHaveBeenCalledWith("/v1/me/api-keys", expect.objectContaining({
    method: "POST", credentials: "omit", redirect: "error", mode: "same-origin", cache: "no-store",
    headers: expect.objectContaining({ Authorization: "Basic fixture", "X-MTNMail-Webmail": "1" }),
    body: JSON.stringify({ description: "Planner" }),
  }));
  fireEvent.click(screen.getByRole("button", { name: "I have saved this key" }));
  expect(screen.queryByLabelText("New API key")).toBeNull();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  fireEvent.click(await screen.findByRole("button", { name: "Revoke Planner" }));
  expect(await screen.findByText("No API keys yet.")).toBeInTheDocument();
  expect(fetch).toHaveBeenCalledWith("/v1/me/api-keys/key-1", expect.objectContaining({ method: "DELETE" }));
});

it("keeps admin keys read-only and allows revoking older native keys separately", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ keys: [{ id: "admin", creator: "admin", description: "Team" }], locked: false }));
  const call = vi.fn().mockResolvedValueOnce({ ids: ["old"] })
    .mockResolvedValueOnce({ list: [{ id: "old", description: "Laptop" }] })
    .mockResolvedValueOnce({ destroyed: ["old"] }).mockResolvedValueOnce({ ids: [] });
  settings(fetch, call);
  expect(await screen.findByText("Managed by your domain administrator")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Revoke Team" })).toBeNull();
  expect(screen.getAllByRole("button", { name: "Generate API key" })).toHaveLength(1);
  vi.spyOn(window, "confirm").mockReturnValue(true);
  fireEvent.click(await screen.findByRole("button", { name: "Revoke Laptop" }));
  await waitFor(() => expect(screen.queryByText("Older mail keys")).toBeNull());
  expect(call).toHaveBeenCalledWith(CAPABILITIES.stalwart, "x:ApiKey/set", { accountId: "account", destroy: ["old"] });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("offers a retry on failure and hides generation when the domain admin locks API access", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ error: "Please retry." }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ keys: [], locked: true }));
  settings(fetch);
  expect(await screen.findByRole("alert")).toHaveTextContent("Please retry.");
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText(/administrator has locked API access/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Generate API key" })).toBeNull();
  expect(screen.queryByText("No API keys yet.")).toBeNull();
});
