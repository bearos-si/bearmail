import { useEffect, useState, type FormEvent } from "react";
import { ArrowRight, CalendarCheck2, Check, Eye, EyeOff, KeyRound, LockKeyhole, Mail, Server, ShieldCheck } from "lucide-react";
import { useApp } from "../app-context";
import { useNavigate } from "../router";
import { brandIconPath, hostedWebmail } from "../config";
import { JmapError } from "../jmap/client";

export function ConnectionPage() {
  const { config, serverOrigin, username: rememberedUsername, connect, connectOAuth, oauthError } = useApp();
  const [server, setServer] = useState(serverOrigin || config?.defaultServerUrl || "");
  const [username, setUsername] = useState(() => {
    const address = hostedWebmail && new URLSearchParams(location.search).get("address");
    return address && address.length <= 254 ? address : rememberedUsername;
  });
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(oauthError);
  const navigate = useNavigate();
  useEffect(() => { document.title = `${config?.appName ?? "Mail"} — Sign in`; }, [config]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError("");
    try {
      await connect(config?.allowCustomServers ? server : config?.defaultServerUrl || server, username, password);
      navigate("/mail");
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Could not open the mailbox. Try again.";
      setError(hostedWebmail && reason instanceof JmapError && reason.type === "authenticationFailed"
        ? "That address and password didn’t match. Check both and try again." : message);
    } finally { setBusy(false); }
  };

  const oauth = async () => {
    setBusy(true); setError("");
    try { await connectOAuth(server); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "OAuth sign-in failed."); setBusy(false); }
  };

  return (
    <div className="connect-page">
      {hostedWebmail ? <header className="hosted-webmail-header"><a className="brand" href="/"><img className="brand-mark" src={brandIconPath} alt="" />MTNMail</a><a href="/users">Manage domains</a></header> : <section className="connect-story">
        <div className="brand brand-light"><img className="brand-mark" src={brandIconPath} alt="" /><span>{config?.appName}</span></div>
        <div className="story-copy">
          <p className="eyebrow">MAIL AND CALENDAR</p>
          <h1>Open your mailbox.</h1>
          <p>Read what arrived, keep the week in view, and answer an invitation without leaving this address.</p>
          <div className="story-points">
            <span><Mail size={19} /><b>Mail</b><small>Search, reply, and keep the thread together</small></span>
            <span><CalendarCheck2 size={19} /><b>Calendar</b><small>Invitations land on the same account</small></span>
            <span><ShieldCheck size={19} /><b>This address only</b><small>The sign-in does not open any other mailbox</small></span>
          </div>
        </div>
        <p className="connect-footnote">The address was created by the person who manages the domain.</p>
      </section>}
      <main className="connect-form-wrap">
        <form className="connect-form" onSubmit={submit} aria-busy={busy}>
          {hostedWebmail ? <><h1>Sign in to webmail</h1><p className="form-intro">Use your full mailbox address and its password.</p></> : <>
            <p className="eyebrow coral">MAILBOX SIGN IN</p><h2>Your address</h2>
            <p className="form-intro">Use the full address and the password set for it. This is not the account that manages the domain.</p>
          </>}
          {config?.allowCustomServers && <label>Mail server <span className="input-shell"><Server size={18} /><input required inputMode="url" placeholder="https://mail.example.com" value={server} onChange={(event) => setServer(event.target.value)} /></span></label>}
          {config?.allowOAuth && <button type="button" className="oauth-button" disabled={busy || !server.trim()} onClick={() => void oauth()}><KeyRound size={18} /> Continue with {config?.appName ?? "Mail"} <ArrowRight size={17} /></button>}
          {config?.allowOAuth && config.allowBasicAuth && <div className="form-separator"><span>or use a password</span></div>}
          {config?.allowBasicAuth && <>
          <label>{hostedWebmail ? "Mailbox address" : "Address"} <span className="input-shell"><Mail size={18} /><input required autoComplete="username" inputMode={hostedWebmail ? "email" : undefined} autoCapitalize="none" spellCheck={false} placeholder="you@yourdomain.com" value={username} onChange={(event) => setUsername(event.target.value)} /></span></label>
          <div className="connect-password"><label htmlFor="webmail-password">Password</label><span className="input-shell"><LockKeyhole size={18} /><input id="webmail-password" required type={passwordVisible ? "text" : "password"} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
            {hostedWebmail && <button className="icon-button" type="button" aria-label="Show password" aria-pressed={passwordVisible} onClick={() => setPasswordVisible(!passwordVisible)}>{passwordVisible ? <EyeOff size={17} /> : <Eye size={17} />}</button>}
          </span></div>
          </>}
          {error && <div className="form-error" role="alert">{error}</div>}
          {config?.allowBasicAuth && <button className="primary-button connect-submit" disabled={busy}>{busy ? "Signing in…" : hostedWebmail ? "Sign in" : "Open mailbox"}<ArrowRight size={18} /></button>}
          {hostedWebmail ? <p className="webmail-help">Need a password? Ask the person who manages your domain.</p> : <p className="privacy-note"><Check size={15} /> This browser keeps the mailbox open until you sign out.</p>}
        </form>
      </main>
    </div>
  );
}
