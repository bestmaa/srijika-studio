import { useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { invoke } from '@tauri-apps/api/core';

interface Plan {
  planId: string;
  file: string;
  line: number;
  before: string;
  after: string;
  affectedTests: string[];
}
export function BackendOperations() {
  const [root, setRoot] = useState(''),
    [resource, setResource] = useState('orders'),
    [op, setOp] = useState('list');
  const [enabled, setEnabled] = useState(true),
    [policy, setPolicy] = useState('reader');
  const [plan, setPlan] = useState<Plan | null>(null),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  async function choose() {
    const path = await open({ directory: true, multiple: false });
    if (typeof path === 'string') {
      setRoot(path);
      setPlan(null);
      setMessage('');
    }
  }
  async function run(apply: boolean) {
    setBusy(true);
    setMessage('');
    try {
      const request = {
        projectPath: root,
        resource,
        operation: op,
        enabled,
        ...(enabled && { policy }),
        ...(apply && plan && { planId: plan.planId }),
      };
      if (apply) {
        await invoke('edit_backend_operation', { request });
        setPlan(null);
        setMessage('Operation saved.');
      } else setPlan(await invoke<Plan>('edit_backend_operation', { request }));
    } catch (e) {
      setPlan(null);
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <details>
      <summary>Backend operations</summary>
      <fieldset
        disabled={busy}
        onChange={() => {
          setPlan(null);
          setMessage('');
        }}
      >
        <button type="button" onClick={() => void choose()}>
          Choose backend workspace
        </button>
        <span>{root}</span>
        <label>
          Resource
          <input value={resource} onChange={(e) => setResource(e.target.value)} />
        </label>
        <label>
          Operation
          <input list="backend-operations" value={op} onChange={(e) => setOp(e.target.value)} />
        </label>
        <datalist id="backend-operations">
          {['list', 'read', 'create', 'update', 'delete'].map((o) => (
            <option key={o}>{o}</option>
          ))}
        </datalist>
        <label>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          Enable operation
        </label>
        {enabled && (
          <label>
            Named policy
            <input value={policy} onChange={(e) => setPolicy(e.target.value)} />
          </label>
        )}
        <button disabled={!root} type="button" onClick={() => void run(false)}>
          Preview change
        </button>
        {plan && (
          <section>
            <p>
              {plan.file}:{plan.line}
            </p>
            <pre>{'- ' + plan.before + '\n+ ' + plan.after}</pre>
            {plan.affectedTests.map((t) => (
              <div key={t}>{t}</div>
            ))}
            <button type="button" onClick={() => void run(true)}>
              Apply reviewed change
            </button>
          </section>
        )}
      </fieldset>
      <p role="status">{message}</p>
    </details>
  );
}
