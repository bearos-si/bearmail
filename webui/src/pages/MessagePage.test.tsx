import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useApp } from "../app-context";
import type { JmapClient } from "../jmap/client";
import { Router } from "../router";
import { MessagePage } from "./MessagePage";

vi.mock("../app-context", () => ({ useApp: vi.fn() }));

const mockedUseApp = vi.mocked(useApp);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("marking a message read", () => {
  const unread = {
    id: "unread-1",
    mailboxIds: { inbox: true },
    keywords: {},
    receivedAt: "2026-08-20T12:00:00Z",
    subject: "Unread note",
  };

  function mockReader(call: ReturnType<typeof vi.fn>) {
    const refreshMailboxes = vi.fn().mockResolvedValue(undefined);
    const notify = vi.fn();
    mockedUseApp.mockReturnValue({
      client: { mailAccountId: "account", call },
      mailboxes: [{ id: "inbox", name: "Inbox", role: "inbox" }],
      notify,
      refreshMailboxes,
    } as unknown as ReturnType<typeof useApp>);
    return { refreshMailboxes, notify };
  }

  it("refreshes mailbox counts after the update succeeds even if the reader has closed", async () => {
    let completeUpdate!: (response: unknown) => void;
    const pendingUpdate = new Promise((resolve) => { completeUpdate = resolve; });
    const call = vi.fn().mockResolvedValueOnce({ list: [unread] }).mockReturnValueOnce(pendingUpdate);
    const { refreshMailboxes } = mockReader(call);
    const reader = render(<Router><MessagePage emailId={unread.id} /></Router>);

    expect(await screen.findByRole("heading", { name: "Unread note" })).toBeInTheDocument();
    expect(call).toHaveBeenLastCalledWith("urn:ietf:params:jmap:mail", "Email/set", {
      accountId: "account", update: { [unread.id]: { "keywords/$seen": true } },
    });
    expect(refreshMailboxes).not.toHaveBeenCalled();
    reader.unmount();
    completeUpdate({ updated: { [unread.id]: null } });
    await waitFor(() => expect(refreshMailboxes).toHaveBeenCalledOnce());
  });

  it("reports a rejected read update and leaves the mailbox counts alone", async () => {
    const call = vi.fn().mockResolvedValueOnce({ list: [unread] }).mockResolvedValueOnce({
      notUpdated: { [unread.id]: { type: "forbidden", description: "Cannot mark as read." } },
    });
    const { refreshMailboxes, notify } = mockReader(call);
    render(<Router><MessagePage emailId={unread.id} /></Router>);

    await waitFor(() => expect(notify).toHaveBeenCalledWith("Cannot mark as read.", "error"));
    expect(screen.getByRole("heading", { name: "Unread note" })).toBeInTheDocument();
    expect(refreshMailboxes).not.toHaveBeenCalled();
  });

  it("shows related messages without marking them read and hides the image banner for nonvisible images", async () => {
    const current = { ...unread, threadId: "thread-a", keywords: { $seen: true }, htmlBody: [{ partId: "html" }],
      bodyValues: { html: { value: '<p>Message</p><!-- <img src="https://example.test/x"> --><img data-src="https://example.test/lazy"><img src="https://example.test/pixel" width="1" height="1">' } } };
    const older = { ...unread, id: "older-1", subject: "Earlier email", from: [{ name: "Sender" }] };
    const call = vi.fn()
      .mockResolvedValueOnce({ list: [current] })
      .mockResolvedValueOnce({ list: [{ emailIds: [older.id, current.id] }] })
      .mockResolvedValueOnce({ list: [current, older] });
    mockReader(call);
    render(<Router><MessagePage emailId={current.id} /></Router>);
    expect(await screen.findByRole("button", { name: /Earlier email/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Remote images are blocked/ })).not.toBeInTheDocument();
    expect(call.mock.calls.map((args) => args[1])).toEqual(["Email/get", "Thread/get", "Email/get"]);
  });
});

describe("message attachments", () => {
  it("offers a zip download when a message has more than two attachments", async () => {
    const call = vi.fn().mockResolvedValue({
      list: [{
        id: "mail-pack",
        mailboxIds: { inbox: true },
        keywords: { $seen: true },
        receivedAt: "2026-08-20T12:00:00Z",
        from: [{ name: "Theo" }],
        subject: "Packet",
        preview: "Three files",
        attachments: [
          { blobId: "a", name: "one.txt", size: 12, type: "text/plain" },
          { blobId: "b", name: "two.txt", size: 12, type: "text/plain" },
          { blobId: "c", name: "three.txt", size: 12, type: "text/plain" },
        ],
        textBody: [{ partId: "text" }],
        bodyValues: { text: { value: "Three files" } },
      }],
    });
    mockedUseApp.mockReturnValue({
      client: {
        mailAccountId: "account",
        call,
        downloadUrl: (_account: string, blobId: string) => `http://127.0.0.1:4181/download/${blobId}`,
        authorizationHeader: () => "Bearer demo",
      } as unknown as JmapClient,
      mailboxes: [
        { id: "inbox", name: "Inbox", role: "inbox" },
        { id: "trash", name: "Trash", role: "trash" },
        { id: "projects", name: "Projects" },
      ],
      notify: vi.fn(),
    } as unknown as ReturnType<typeof useApp>);

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      blob: async () => ({ arrayBuffer: async () => new TextEncoder().encode("file").buffer }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const createObjectURL = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:zip");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);

    render(<Router><MessagePage emailId="mail-pack" /></Router>);
    expect(await screen.findByRole("button", { name: "Download all as ZIP" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Download all as ZIP" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
    expect(click).toHaveBeenCalled();
  });

  it("sends a draft to the composer instead of the read-only message view", async () => {
    const call = vi.fn().mockResolvedValue({
      list: [{
        id: "draft-1",
        mailboxIds: { drafts: true },
        keywords: { $draft: true },
        receivedAt: "2026-08-20T12:00:00Z",
        from: [{ name: "Ada", email: "ada@example.test" }],
        to: [{ email: "bob@example.test" }],
        subject: "Draft note",
        preview: "Unsent",
        textBody: [{ partId: "text" }],
        bodyValues: { text: { value: "Unsent" } },
      }],
    });
    mockedUseApp.mockReturnValue({
      client: { mailAccountId: "account", call } as unknown as JmapClient,
      mailboxes: [
        { id: "drafts", name: "Drafts", role: "drafts" },
        { id: "inbox", name: "Inbox", role: "inbox" },
      ],
      notify: vi.fn(),
    } as unknown as ReturnType<typeof useApp>);

    render(<Router><MessagePage emailId="draft-1" /></Router>);
    await waitFor(() => expect(window.location.pathname).toBe("/mail/compose/draft-1"));
    expect(screen.queryByRole("button", { name: "Reply" })).not.toBeInTheDocument();
    expect(call).not.toHaveBeenCalledWith(expect.anything(), "Email/set", expect.anything());
    window.history.replaceState(null, "", "/");
  });
});
