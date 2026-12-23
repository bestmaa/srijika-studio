export const adminLogin = {
  'components/Account.tsx': String.raw`'use client';
import type { AccountMode } from '../lib/team';
import { useActionState, useState } from 'react';
import { account } from '../lib/actions';
import { Mark } from './Symbol';

export default function Account({ setup }: { setup: boolean }) {
  const [forgot, setForgot] = useState(false);
  const mode = setup ? 'bootstrap' : forgot ? 'recover' : 'sign-in';
  return (
    <main className="auth account">
      <div className="identity"><Mark />Srijika Studio</div>
      <Credentials key={mode} mode={mode} toggle={() => setForgot(!forgot)} />
    </main>
  );
}
function Credentials({mode,toggle}: { mode: AccountMode; toggle: () => void }) {
  const [result, submit, busy] = useActionState(account.bind(null,mode), {});
  const first = mode === 'bootstrap', login = mode === 'sign-in';
  if (result.recovery) return <>
    <h1>Save your recovery code</h1>
    <p>Store this code in a password manager. It is shown once and replaces any previous code.</p>
    <code className="backup">{result.recovery}</code>
    <a className="primary" href={process.env.NEXT_PUBLIC_ADMIN_BASE || '/'}>Continue to sign in</a>
  </>;
  return <>
    <h1>{first ? 'Create your first owner' : login ? 'Sign in to your workspace' : 'Reset your password'}</h1>
    <p>{first ? 'Use the one-time code on your API server to claim this installation.' : login ? 'Use the account assigned to you by your workspace owner.' : 'Owners can use a saved recovery code. Team members can ask an owner to reset their password.'}</p>
    <form action={submit}>
      {first && <label>Installation code
        <input aria-label="Installation code" name="setup" autoComplete="off" required type="password" />
        <small>Find it in <code>apps/api/.srijika/owner-setup.txt</code></small>
      </label>}
      {!first && !login && <label>Recovery code<input name="recovery" type="password" autoComplete="off" required /></label>}
      <label>Username<input name="username" maxLength={64} autoComplete="username" autoCapitalize="none" required pattern="[a-zA-Z][a-zA-Z0-9._\-]*" title="Start with a letter, then use letters, numbers, dots, underscores or hyphens." /></label>
      <label>{login?'Password':'New password'}
        <input aria-label={login?"Password":"New password"} name="password" type="password" minLength={12} maxLength={256} autoComplete={login?'current-password':'new-password'} required />
        {!login && <small>Use at least 12 characters.</small>}
      </label>
      {!login && <label>Confirm password<input type="password" autoComplete="new-password" name="confirm" required /></label>}
      <p role="alert">{result.message}</p>
      <button className="primary" disabled={busy}>{busy?'Please wait…':first?'Create owner':login?'Sign in':'Reset password'}</button>
    </form>
    {!first && <button type="button" className="switch" onClick={toggle}>{login?'Forgot password?':'Back to sign in'}</button>}
    {mode==='recover' && <small>Lost the code? A server operator can run <code>srijika backend owner recover</code> from the API directory.</small>}
  </>;
}
`,
  'app/account.css': String.raw`.account {
  margin: clamp(24px, 7vh, 112px) auto;
  width: min(calc(100% - 32px), 444px);
  padding: clamp(20px,5vw,36px);
  border-radius: 18px;
  box-shadow: 0 12px 40px #1128380d;
}
.identity { display:flex; align-items:center; font-size:16px; font-weight:700 }
.account h1 { letter-spacing:-.75px; margin-bottom:6px; line-height:1.25 }
.account p, .account small { color:var(--soft); font-weight:400; margin:0 }
.account form { margin-top:22px; display:grid; gap:15px }
.account label { display:grid; gap:6px }
.account input, .account .primary { width:100%; min-height:44px }
.account .primary { display:flex; justify-content:center; align-items:center }
.account .switch { border:none; margin-top:10px; color:var(--mint); background:transparent }
.account [role=alert] {color:var(--red)}
.account [role=alert]:empty {display:none}
.account code { overflow-wrap:anywhere }
.account .backup { display:block; border-radius:8px; padding:16px; background:var(--pale); margin:20px 0; user-select:all }
`,
};
