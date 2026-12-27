import { describe, expect, it } from "vitest";
import { isExternalRsvpHref, sanitizeEmailHtml } from "./emailHtml";

describe("email HTML sanitizer", () => {
  it("identifies Google and Outlook RSVP links without treating Meet joins as RSVP", () => {
    expect(isExternalRsvpHref("https://calendar.google.com/calendar/event?action=RESPOND&eid=abc&rst=1")).toBe(true);
    expect(isExternalRsvpHref("https://www.google.com/calendar/event?action=RESPOND&eid=abc")).toBe(true);
    expect(isExternalRsvpHref("https://outlook.office.com/calendar/0/deeplink/respond?itemid=1")).toBe(true);
    expect(isExternalRsvpHref("https://calendar.google.com/calendar/event?eid=abc")).toBe(false);
    expect(isExternalRsvpHref("https://meet.google.com/abc-defg-hij")).toBe(false);
  });

  it("removes Google RSVP buttons from invitation HTML and keeps conferencing links", () => {
    const { html } = sanitizeEmailHtml(
      `<table><tr>
        <td><a href="https://calendar.google.com/calendar/event?action=RESPOND&amp;eid=abc&amp;rst=1">Yes</a></td>
        <td><a href="https://calendar.google.com/calendar/event?action=RESPOND&amp;eid=abc&amp;rst=3">Maybe</a></td>
        <td><a href="https://calendar.google.com/calendar/event?action=RESPOND&amp;eid=abc&amp;rst=2">No</a></td>
      </tr></table>
      <p>Join <a href="https://meet.google.com/abc-defg-hij">Google Meet</a></p>`,
      { allowImages: false, stripExternalRsvp: true },
    );
    expect(html).not.toContain("action=RESPOND");
    expect(html).not.toContain(">Yes<");
    expect(html).toContain("https://meet.google.com/abc-defg-hij");
  });

  it.each([
    '<p>A plain note.</p>',
    '<p><a href="https://example.test">An ordinary link</a></p>',
    '<img src="https://example.test/pixel" width="1" height="1">',
    '<img src="https://example.test/pixel" style="width: 1px; height: 1px">',
    '<img src="https://example.test/hidden" style="width: 0%; height: 22px">',
    '<img src="https://example.test/hidden" style="visibility: hidden">',
    '<div hidden><img src="https://example.test/hidden"></div>',
    '<div style="display: none"><img src="https://example.test/hidden"></div>',
    '<img src="https://">',
    '<img src="data:image/png;base64,QQ==">',
  ])("reports no loadable remote images for %s", (message) => {
    expect(sanitizeEmailHtml(message, { allowImages: false }).hasRemoteImages).toBe(false);
  });

  it("loads visible remote images on request while keeping tracking pixels out of the message", () => {
    const message = '<img src="//example.test/photo" width="320" height="200"><img src="https://example.test/pixel" width="1" height="1">';
    const blocked = sanitizeEmailHtml(message, { allowImages: false });
    const allowed = sanitizeEmailHtml(message, { allowImages: true });
    expect(blocked.hasRemoteImages).toBe(true);
    expect(blocked.html).not.toContain("//example.test/photo");
    expect(allowed.html).toContain("//example.test/photo");
    expect(allowed.html).not.toContain("https://example.test/pixel");
  });
});
