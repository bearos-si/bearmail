import { useApp } from "./app-context";
import { ConnectionPage } from "./pages/ConnectionPage";
import { MailPage } from "./pages/MailPage";
import { MessagePage } from "./pages/MessagePage";
import { ComposePage } from "./pages/ComposePage";
import { CalendarPage } from "./pages/CalendarPage";
import { SettingsPage } from "./pages/SettingsPage";
import { AppShell } from "./components/AppShell";
import { useNavigate, useNavigationEntry, usePath } from "./router";
import { brandIconPath } from "./config";
import { useEffect } from "react";

export default function App() {
  const { config, client, sessionReady } = useApp();
  const path = usePath();
  const navigationEntry = useNavigationEntry();
  useEffect(() => {
    if (!client) return;
    const title = path === "/calendar" ? "Calendar" : path === "/settings" ? "Settings" : path === "/diagnostics" ? "Diagnostics" : "";
    if (title) document.title = `${title} — ${config?.appName ?? "Mail"}`;
  }, [client, config?.appName, path]);
  if (!config || !sessionReady) return <div className="boot" role="status"><img className="brand-mark" src={brandIconPath} alt="" /><span>Opening webmail…</span></div>;
  if (!client) return <ConnectionPage />;
  let page;
  if (path.startsWith("/mail/message/")) page = <MessagePage key={path} emailId={decodeURIComponent(path.slice("/mail/message/".length))} />;
  else if (path.startsWith("/mail/compose")) page = <ComposePage key={navigationEntry} draftId={decodeURIComponent(path.split("/")[3] ?? "")} />;
  else if (path === "/calendar") page = <CalendarPage />;
  else if (path === "/search") page = <MailPage autoFocusSearch />;
  else if (path === "/settings") page = <SettingsPage />;
  else if (path === "/diagnostics") page = <SettingsPage diagnostics />;
  else if (path === "/mail/starred") page = <MailPage starred />;
  else if (path === "/" || path === "/connect" || path.startsWith("/mail")) page = <MailPage mailboxId={path.split("/")[2] ? decodeURIComponent(path.split("/")[2]) : undefined} />;
  else page = <Redirect to="/mail" />;
  return (
    <AppShell>{page}</AppShell>
  );
}

function Redirect({ to }: { to: string }) {
  const navigate = useNavigate();
  useEffect(() => navigate(to, { replace: true }), [navigate, to]);
  return null;
}
