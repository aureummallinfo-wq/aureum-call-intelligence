import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, type TranscriptionLanguage, type TranscriptionSettings, type TranscriptionSettingsUpdate } from '../api';
import { displayDate, displayMinutes, TRANSCRIPTION_LANGUAGES } from './transcription-display';

type Draft = {
  language: TranscriptionLanguage;
  threshold: string;
  monthlyMinutes: string;
  consent: boolean;
  enabled: boolean;
  automatic: boolean;
};

function draftOf(settings: TranscriptionSettings): Draft {
  return {
    language: settings.language,
    threshold: String(settings.thresholdSeconds),
    monthlyMinutes: String(settings.monthlyLimitSeconds / 60),
    consent: settings.consentConfirmed,
    enabled: settings.enabled,
    automatic: settings.automaticEnabled,
  };
}

export function TranscriptionSettingsPanel() {
  const [settings, setSettings] = useState<TranscriptionSettings | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'key' | 'test' | 'disconnect' | 'save' | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pilotApproved, setPilotApproved] = useState(false);
  const [refresh, setRefresh] = useState(0);
  // The secret exists only in the password input and the single request body.
  // Never hold the key in React state or persist it in storage.
  const keyInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  function apply(next: TranscriptionSettings) {
    if (!mounted.current) return;
    setSettings(next);
    setDraft(draftOf(next));
    setPilotApproved(false);
  }

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    api.getTranscriptionSettings().then(next => {
      if (current) apply(next);
    }).catch(() => {
      if (current) setError('Unable to load speech-to-text settings. Check your permissions and try again.');
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [refresh]);

  function start(action: NonNullable<typeof busy>) {
    setBusy(action);
    setNotice('');
    setError('');
  }

  async function saveKey(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !keyInput.current) return;
    const key = keyInput.current.value.trim();
    if (!key) return;
    if (settings?.configured && !window.confirm('Replace the current key? Verification and automatic transcription will be disabled until the new key is approved.')) {
      keyInput.current.value = '';
      return;
    }
    keyInput.current.value = '';
    start('key');
    try {
      apply(await api.saveTranscriptionSettings({ apiKey: key }));
      if (mounted.current) setNotice('Key saved securely. Verify the new connection before enabling transcription.');
    } catch {
      // Do not display provider errors or echoed request data beside a credential.
      if (mounted.current) setError('Could not save the Cartesia key. No key is retained in this screen. Check permissions and configuration, then try again.');
    } finally { if (mounted.current) setBusy(null); }
  }

  async function testConnection() {
    if (busy || !settings?.configured) return;
    if (!window.confirm('Send an authorized, non-sensitive synthetic test request to Cartesia? The provider may charge for this request. No customer recording is sent.')) return;
    start('test');
    try {
      await api.testTranscriptionConnection();
      const next = await api.getTranscriptionSettings();
      apply(next);
      if (mounted.current) {
        if (next.verified) setNotice('Cartesia connection verified.');
        else setError('The connection could not be verified. Review the configuration before enabling transcription.');
      }
    } catch {
      if (mounted.current) setError('Cartesia verification failed or could not be confirmed. Review your key and provider availability.');
      try { apply(await api.getTranscriptionSettings()); } catch { /* retain only existing masked settings */ }
    } finally { if (mounted.current) setBusy(null); }
  }

  async function disconnect() {
    if (busy || !window.confirm('Disconnect Cartesia? Future requests will be disabled. Existing recordings and transcripts will remain.')) return;
    start('disconnect');
    try {
      await api.disconnectTranscriptionKey();
      apply(await api.getTranscriptionSettings());
      if (mounted.current) setNotice('Cartesia disconnected.');
    } catch {
      if (mounted.current) setError('Unable to confirm disconnection. Refresh and verify the connection state.');
    } finally { if (mounted.current) setBusy(null); }
  }

  async function saveConfiguration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !settings || busy) return;
    const thresholdSeconds = Number(draft.threshold);
    const monthlyLimitSeconds = Math.round(Number(draft.monthlyMinutes) * 60);
    if (!draft.threshold || !Number.isSafeInteger(thresholdSeconds) || thresholdSeconds < 0 || thresholdSeconds > 86399 ||
        !draft.monthlyMinutes || !Number.isSafeInteger(monthlyLimitSeconds) || monthlyLimitSeconds < 0 || monthlyLimitSeconds > 31536000) {
      setError('Enter a valid whole-second threshold and a monthly minute allowance between 0 and 525600.');
      return;
    }
    if (draft.enabled && (!settings.verified || !draft.consent || monthlyLimitSeconds <= 0 || settings.featureEnabled === false)) {
      setError('Enable manual transcription only after verification, authorization and a positive monthly limit.');
      return;
    }
    if (draft.automatic && (!draft.enabled || (!settings.automaticEnabled && !pilotApproved))) {
      setError('Automatic transcription requires manual mode and explicit approved-pilot acknowledgment.');
      return;
    }
    const update: TranscriptionSettingsUpdate = {
      language: draft.language,
      thresholdSeconds,
      monthlyLimitSeconds,
      consentConfirmed: draft.consent,
      enabled: draft.enabled,
      automaticEnabled: draft.automatic,
      ...(draft.automatic && !settings.automaticEnabled ? { acknowledgeAutomaticPilot: pilotApproved } : {}),
    };
    start('save');
    try {
      const next = await api.saveTranscriptionSettings(update);
      apply(next);
      if (mounted.current) setNotice('Transcription settings saved.');
    } catch {
      if (mounted.current) setError('Settings were not confirmed. Review verification, quota and permissions, then reload before retrying.');
    } finally { if (mounted.current) setBusy(null); }
  }

  if (loading || !settings || !draft) return (
    <section className="stt-card stt-workspace" aria-labelledby="speech-to-text-heading">
      <div className="stt-header"><h3 id="speech-to-text-heading">AI integrations — Speech-to-text</h3></div>
      {loading ? <p className="stt-muted" role="status">Loading integration…</p> : (
        <><p className="stt-alert" data-tone="danger" role="alert">{error}</p><div><button className="stt-button" onClick={() => setRefresh(v => v + 1)}>Retry</button></div></>
      )}
    </section>
  );

  const globalOff = settings.featureEnabled === false;
  const used = settings.usedSeconds + settings.reservedSeconds;
  const percentage = settings.monthlyLimitSeconds > 0 ? Math.min(100, Math.round(used * 100 / settings.monthlyLimitSeconds)) : 0;
  const canEnable = settings.verified && !globalOff && draft.consent && Number(draft.monthlyMinutes) > 0;

  return (
    <section className="stt-card stt-workspace" id="speech-to-text" aria-labelledby="speech-to-text-heading" aria-busy={!!busy}>
      <div className="stt-header">
        <div><h3 id="speech-to-text-heading">AI integrations — Speech-to-text</h3><p className="stt-muted">Cartesia · {settings.model}</p></div>
        <span className="stt-badge" data-tone={settings.verified ? 'success' : settings.configured ? 'warning' : 'muted'}>
          {settings.verified ? 'Verified connection' : settings.configured ? 'Verification required' : 'Not connected'}
        </span>
      </div>
      {globalOff && <p className="stt-alert" data-tone="warning">Transcription dispatch is disabled at deployment level. Configuration alone will not start processing.</p>}
      {error && <p className="stt-alert" data-tone="danger" role="alert">{error}</p>}
      {notice && <p className="stt-alert" data-tone="success" role="status">{notice}</p>}
      <div>
        <div className="stt-header"><div><h4>Provider connection</h4><p className="stt-muted">Key values are never displayed. Revoke and replace any previously exposed provider key.</p></div></div>
        <form autoComplete="off" onSubmit={saveKey} style={{ marginTop: 14 }}>
          <div className="stt-grid" style={{ alignItems: 'end' }}>
            <div className="stt-field">
              <label htmlFor="cartesia-key">{settings.configured ? 'Replace API key' : 'API key'}</label>
              <input ref={keyInput} id="cartesia-key" type="password" autoComplete="new-password" spellCheck={false} placeholder={settings.configured ? 'Enter a replacement key' : 'Enter your Cartesia key'} required minLength={16} maxLength={512} disabled={!!busy} />
            </div>
            <div className="stt-actions"><button type="submit" className="stt-button-primary" disabled={!!busy}>{busy === 'key' ? 'Saving…' : settings.configured ? 'Replace key' : 'Save key'}</button></div>
          </div>
        </form>
        <div className="stt-actions" style={{ marginTop: 14 }}>
          <button className="stt-button" disabled={!!busy || !settings.configured || globalOff} onClick={testConnection}>{busy === 'test' ? 'Testing…' : 'Test connection'}</button>
          <button className="stt-button-danger" disabled={!!busy || !settings.configured} onClick={disconnect}>{busy === 'disconnect' ? 'Disconnecting…' : 'Disconnect'}</button>
          <button className="stt-button" disabled={!!busy} onClick={() => { setNotice(''); setRefresh(v => v + 1); }}>Refresh</button>
        </div>
        <p className="stt-muted" style={{ marginTop: 10 }}>Last verified (PKT): {displayDate(settings.verifiedAt)} · Key configured (PKT): {displayDate(settings.configuredAt)}</p>
      </div>
      <div className="stt-divider">
        <h4>Monthly audio allowance (UTC calendar month)</h4>
        <div className="stt-metrics" style={{ marginTop: 12 }}>
          <div className="stt-metric"><span>Consumed minutes</span><strong>{displayMinutes(settings.usedSeconds)}</strong></div>
          <div className="stt-metric"><span>Reserved minutes</span><strong>{displayMinutes(settings.reservedSeconds)}</strong></div>
          <div className="stt-metric"><span>Monthly cap (minutes)</span><strong>{displayMinutes(settings.monthlyLimitSeconds)}</strong></div>
        </div>
        <div className="stt-progress" role="progressbar" aria-label="Monthly audio allowance used or reserved" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentage} style={{ marginTop: 12 }}><i style={{ width: `${percentage}%` }} /></div>
        <p className="stt-muted" style={{ marginTop: 6 }}>{settings.monthlyLimitSeconds ? `${percentage}% consumed or reserved` : 'No dispatch allowance configured.'}</p>
        {settings.monthlyLimitSeconds > 0 && percentage >= 80 && <p className="stt-alert" data-tone="warning" style={{ marginTop: 10 }}>{percentage >= 100 ? 'Monthly allowance is exhausted. New requests must wait until capacity is available.' : 'The monthly allowance is nearly exhausted.'}</p>}
      </div>
      <form onSubmit={saveConfiguration} className="stt-divider">
        <h4>Processing policy</h4>
        <div className="stt-grid" style={{ marginTop: 14 }}>
          <div className="stt-field"><label htmlFor="stt-language">Language</label><select id="stt-language" value={draft.language} onChange={e => setDraft({ ...draft, language: e.target.value as TranscriptionLanguage })} disabled={!!busy}>{Object.entries(TRANSCRIPTION_LANGUAGES).map(([value, name]) => <option key={value} value={value}>{name}</option>)}</select></div>
          <div className="stt-field"><label htmlFor="stt-threshold">Minimum duration (seconds)</label><input id="stt-threshold" type="number" min={0} max={86399} step={1} required value={draft.threshold} onChange={e => setDraft({ ...draft, threshold: e.target.value })} disabled={!!busy} /><span>Calls must be strictly longer than this value.</span></div>
          <div className="stt-field"><label htmlFor="stt-quota">Monthly limit (audio minutes)</label><input id="stt-quota" type="number" min={0} max={525600} step="any" required value={draft.monthlyMinutes} onChange={e => setDraft({ ...draft, monthlyMinutes: e.target.value, ...(Number(e.target.value) <= 0 ? { enabled: false, automatic: false } : {}) })} disabled={!!busy} /><span>Actual audio duration is counted, not call duration.</span></div>
        </div>
        <label className="stt-toggle"><input type="checkbox" checked={draft.consent} onChange={e => { setDraft({ ...draft, consent: e.target.checked, ...(!e.target.checked ? { enabled: false, automatic: false } : {}) }); setPilotApproved(false); }} disabled={!!busy} /><div><strong>Confirm recording processing authorization</strong><span>I confirm this workspace has appropriate recording disclosure, consent, and approval to send eligible audio to Cartesia.</span></div></label>
        <label className="stt-toggle"><input type="checkbox" checked={draft.enabled} onChange={e => { setDraft({ ...draft, enabled: e.target.checked, ...(!e.target.checked ? { automatic: false } : {}) }); setPilotApproved(false); }} disabled={!!busy || (!draft.enabled && !canEnable)} /><div><strong>Enable manual pilot requests</strong><span>Authorized administrators can request transcription for qualifying recordings.</span></div></label>
        <label className="stt-toggle"><input type="checkbox" checked={draft.automatic} onChange={e => { setDraft({ ...draft, automatic: e.target.checked }); setPilotApproved(false); }} disabled={!!busy || (!draft.automatic && (!draft.enabled || !canEnable))} /><div><strong>Enable automatic transcription</strong><span>New eligible calls only; no historical backfill. {settings.automaticSince ? `Last enabled ${displayDate(settings.automaticSince)} PKT.` : 'Off by default.'}</span></div></label>
        {draft.automatic && !settings.automaticEnabled && <label className="stt-toggle"><input type="checkbox" required checked={pilotApproved} onChange={e => setPilotApproved(e.target.checked)} disabled={!!busy} /><div><strong>Approve automatic processing</strong><span>I confirm an authorized pilot was completed, quality and cost were reviewed, and automatic processing is approved.</span></div></label>}
        <div className="stt-actions" style={{ marginTop: 8 }}><button className="stt-button-primary" type="submit" disabled={!!busy}>{busy === 'save' ? 'Saving…' : 'Save processing policy'}</button><button type="button" className="stt-button" disabled={!!busy} onClick={() => { setDraft(draftOf(settings)); setPilotApproved(false); setError(''); }}>Reset unsaved changes</button></div>
      </form>
    </section>
  );
}
