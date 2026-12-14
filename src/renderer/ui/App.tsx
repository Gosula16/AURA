import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Message, ProviderConfig, ScreenSource, Session, TranscriptSegment } from '../../shared/contracts';

const modes = ['General', 'Coding', 'Learning', 'Meeting', 'Research', 'Documents'];
const initialConfig: ProviderConfig = { provider: 'ollama', model: 'qwen3.5:0.8b', endpoint: 'http://127.0.0.1:11434', cloudAllowed: false, hasApiKey: false };
export function App() {
  const assistant = new URLSearchParams(location.search).has('assistant');
  const [sessions, setSessions] = useState<Session[]>([]); const [active, setActive] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]); const [transcripts, setTranscripts] = useState<TranscriptSegment[]>([]);
  const [mode, setMode] = useState('General'); const [prompt, setPrompt] = useState(''); const [error, setError] = useState('');
  const [busy, setBusy] = useState(false); const [streamText, setStreamText] = useState('');
  const [config, setConfig] = useState<ProviderConfig>(initialConfig); const [settingsOpen, setSettingsOpen] = useState(false);
  const [modelList, setModelList] = useState<string[]>([]); const [apiKey, setApiKey] = useState(''); const [checkState, setCheckState] = useState('');
  const [sources, setSources] = useState<ScreenSource[]>([]); const [screenOpen, setScreenOpen] = useState(false); const [image, setImage] = useState('');
  const [recording, setRecording] = useState(false); const [captureType, setCaptureType] = useState('microphone'); const [transcribing, setTranscribing] = useState(false);
  const [compact, setCompact] = useState(assistant);
  const recorderRef = useRef<MediaRecorder | null>(null); const streamRef = useRef<MediaStream | null>(null); const timerRef = useRef<number | null>(null); const recordingRef = useRef(false);
  const requestIdRef = useRef(''); const activeSessionRef = useRef<string | null>(null);
  useEffect(() => { document.body.classList.toggle('assistant-body', assistant); return () => document.body.classList.remove('assistant-body'); }, [assistant]);
  async function setCompactMode(value: boolean) { setCompact(value); await window.aura.assistant.setCompact(value); }
  async function refreshSessions() { setSessions(await window.aura.sessions.list()); }
  async function refreshMessages(id: string) { const [m, t] = await Promise.all([window.aura.messages.list(id), window.aura.transcripts.list(id)]); setMessages(m); setTranscripts(t); }
  useEffect(() => { void Promise.all([refreshSessions(), window.aura.ai.config().then(setConfig)]).catch(() => setError('Could not initialize AURA.')); }, []);
  useEffect(() => { activeSessionRef.current = active; if (active) void refreshMessages(active).catch(() => setError('Could not load this session.')); else { setMessages([]); setTranscripts([]); } }, [active]);
  useEffect(() => window.aura.ai.onStream(event => {
    if (event.requestId !== requestIdRef.current) return;
    if (event.type === 'token') setStreamText(s => s + (event.text ?? ''));
    if (event.type === 'error') { setError(event.text ?? 'AI request failed.'); setBusy(false); requestIdRef.current = ''; const id = activeSessionRef.current; if (id) void refreshMessages(id); }
    if (event.type === 'done') { setBusy(false); requestIdRef.current = ''; const id = activeSessionRef.current; if (id) void refreshMessages(id).then(refreshSessions); }
  }), []);
  useEffect(() => () => stopMic(), []);
  async function createSession(title?: string) { const session = await window.aura.sessions.create({ mode, title }); setActive(session.id); await refreshSessions(); return session.id; }
  async function submit(event: FormEvent) {
    event.preventDefault(); const content = prompt.trim(); if (!content || busy) return;
    setError(''); setStreamText(''); setBusy(true);
    try {
      let id = active; if (!id) id = await createSession(content.slice(0, 48));
      const rid = crypto.randomUUID(); requestIdRef.current = rid; activeSessionRef.current = id; setPrompt('');
      const capturedImage = image; setImage('');
      await window.aura.ai.send({ requestId: rid, sessionId: id, mode, content, image: capturedImage || undefined });
    } catch (e) { setBusy(false); requestIdRef.current = ''; setError(errorText(e)); }
  }
  async function removeSession(id: string) { await window.aura.sessions.delete(id); if (active === id) setActive(null); await refreshSessions(); }
  async function saveConfig(event: FormEvent) {
    event.preventDefault(); setCheckState('Saving securely…');
    try { await window.aura.ai.saveConfig(config, apiKey || undefined); const next = await window.aura.ai.config(); setConfig(next); setApiKey(''); setCheckState('Settings saved.'); }
    catch (e) { setCheckState(errorText(e)); }
  }
  async function checkProvider() { if (config.provider === 'huggingface') { setModelList([]); setCheckState('Enter a model:provider route from the Hugging Face Inference Providers catalog; availability is checked when you send a prompt.'); return; } setCheckState('Checking provider…'); try { const found = await window.aura.ai.models(); setModelList(found); setCheckState(found.length ? `Connected · ${found.length} model(s) found.` : 'Connected, but no models are available. Pull a model first.'); } catch (e) { setCheckState(errorText(e)); } }
  async function pickScreen() { setError(''); try { setSources(await window.aura.screen.sources()); setScreenOpen(true); } catch (e) { setError(errorText(e)); } }
  async function captureScreen(id: string) { try { setImage(await window.aura.screen.capture(id)); setScreenOpen(false); } catch (e) { setError(errorText(e)); } }
  async function startMic() {
    if (config.provider !== 'openai' || !config.cloudAllowed || !config.hasApiKey) { setError('To transcribe microphone audio, select OpenAI, add an API key, and enable cloud data sharing in Settings. Audio is sent to OpenAI only while recording.'); return; }
    try {
      setError(''); let id = active; if (!id) id = await createSession('Live session');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      streamRef.current = stream; recordingRef.current = true; setCaptureType('Microphone'); setRecording(true); recordChunk(stream, id);
    } catch (e) { setError(errorText(e)); stopMic(); }
  }
  async function startSystemAudio() {
    if (config.provider !== 'openai' || !config.cloudAllowed || !config.hasApiKey) { setError('To transcribe system audio, select OpenAI, add an API key, and enable cloud data sharing in Settings. Audio is sent to OpenAI only while recording.'); return; }
    try {
      setError('');
      // Start getDisplayMedia synchronously in the click handler so Chromium accepts the user gesture.
      const displayPromise = navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5, width: 320, height: 180 }, audio: true });
      let id = active; if (!id) id = await createSession('Live session');
      const display = await displayPromise; const tracks = display.getAudioTracks(); display.getVideoTracks().forEach(track => track.stop());
      if (!tracks.length) { display.getTracks().forEach(track => track.stop()); throw new Error('System audio capture was unavailable. Try the microphone source instead.'); }
      const stream = new MediaStream(tracks); streamRef.current = stream; recordingRef.current = true; setCaptureType('System audio'); setRecording(true); recordChunk(stream, id);
    } catch (e) { setError(errorText(e)); stopMic(); }
  }
  function recordChunk(stream: MediaStream, sessionId: string) {
    if (!recordingRef.current) return;
    const recorder = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' }); recorderRef.current = recorder; const parts: BlobPart[] = [];
    recorder.ondataavailable = e => { if (e.data.size) parts.push(e.data); };
    recorder.onstop = () => {
      if (recordingRef.current && stream.active) recordChunk(stream, sessionId);
      if (parts.length) { setTranscribing(true); void (async () => { try { const blob = new Blob(parts, { type: recorder.mimeType || 'audio/webm' }); const bytes = Array.from(new Uint8Array(await blob.arrayBuffer())); await window.aura.ai.transcribe({ sessionId, audio: bytes, mimeType: blob.type }); await refreshMessages(sessionId); } catch (e) { setError(errorText(e)); stopMic(); } finally { setTranscribing(false); } })(); }
    };
    recorder.start(); timerRef.current = window.setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, 10000);
  }
  function stopMic() { recordingRef.current = false; setRecording(false); if (timerRef.current) window.clearTimeout(timerRef.current); timerRef.current = null; const recorder = recorderRef.current; if (recorder?.state === 'recording') recorder.stop(); streamRef.current?.getTracks().forEach(track => track.stop()); streamRef.current = null; }
  async function cancel() { const id = requestIdRef.current; if (id) await window.aura.ai.cancel(id); requestIdRef.current = ''; setBusy(false); const sessionId = activeSessionRef.current; if (sessionId) await refreshMessages(sessionId); }
  if (assistant && compact) return <div className="compact-float">
    <span className={`compact-dot ${recording || transcribing ? 'active' : ''}`}/><b>AURA</b>
    <span className="compact-state">{recording ? `${captureType} recording` : transcribing ? 'Transcribing…' : 'Ready · capture off'}</span>
    <button onClick={() => void setCompactMode(false)}>Expand</button>
  </div>;
  return <div className={`shell ${assistant ? 'assistant' : ''}`}>
    <aside className="rail"><div className="brand"><span className="mark">A</span><span>AURA</span><small>AI</small></div><button className="new" onClick={() => void createSession()}>＋ &nbsp;New session</button><div className="label">WORKSPACE</div><button className="rail-link active" onClick={() => setSettingsOpen(false)}>⌂ &nbsp;Assistant</button><button className={`rail-link ${settingsOpen ? 'active' : ''}`} onClick={() => setSettingsOpen(true)}>⚙ &nbsp;Settings</button><div className="label recent">RECENT SESSIONS</div><div className="history">{sessions.slice(0, 12).map(s => <button key={s.id} className={`history-item ${active === s.id ? 'selected' : ''}`} onClick={() => { setActive(s.id); setSettingsOpen(false); }}><span>◦</span>{s.title}<i onClick={e => { e.stopPropagation(); void removeSession(s.id); }}>×</i></button>)}</div><div className="rail-foot"><b>● &nbsp;{config.provider === 'ollama' ? 'Local AI' : 'Hosted AI'}</b><small>{config.provider === 'ollama' ? 'Ollama · on this device' : config.provider === 'huggingface' ? 'Hugging Face · cloud' : 'OpenAI · cloud'}</small></div></aside>
    <main><header><div>Workspace <span>/</span> <b>{settingsOpen ? 'Settings' : assistant ? 'Floating assistant' : 'Assistant'}</b></div><div className="private">● &nbsp;Capture only when you start it</div><button className="header-action" onClick={() => void createSession()}>＋ New chat</button>{assistant && <button className="compact-toggle" onClick={() => void setCompactMode(true)}>Minimize</button>}</header><section className="page">
      {settingsOpen ? <Settings config={config} setConfig={setConfig} apiKey={apiKey} setApiKey={setApiKey} saveConfig={saveConfig} checkProvider={checkProvider} checkState={checkState} modelList={modelList} /> : <>
        <div className="hero"><div className="eyebrow">AURA WORKSPACE</div><h1>{assistant ? 'What can I help with?' : 'A clearer way to think.'}</h1><p className="subtitle">Ask a question, capture context when you need it, and keep your work in one place.</p></div>
        <div className="columns"><section className="panel ask"><div className="panel-head"><b><span className="spark">✦</span> &nbsp;New conversation</b><button className="provider-pill" onClick={() => setSettingsOpen(true)}>{config.provider === 'ollama' ? `Local · ${config.model}` : `${config.provider === 'huggingface' ? 'Hugging Face' : 'OpenAI'} · ${config.model}`}⌄</button></div>
          <div className="session-tools"><label>Mode <select value={mode} onChange={e => setMode(e.target.value)} aria-label="Assistant mode">{modes.map(m => <option key={m}>{m}</option>)}</select></label><button className={`capture-btn ${recording && captureType === 'Microphone' ? 'recording' : ''}`} onClick={() => recording ? stopMic() : void startMic()}>{recording && captureType === 'Microphone' ? '■ Stop mic' : '● Mic'}</button><button className={`capture-btn ${recording && captureType === 'System audio' ? 'recording' : ''}`} onClick={() => recording ? stopMic() : void startSystemAudio()}>{recording && captureType === 'System audio' ? '■ Stop system audio' : '◖ Start system audio'}</button><button className="capture-btn" onClick={() => void pickScreen()}>▣ Capture screen</button></div>
          <div className="conversation">{messages.map(m => <div className="message" key={m.id}><span className={m.role === 'user' ? 'user-icon' : 'aura-icon'}>{m.role === 'user' ? 'You' : '✦'}</span><div><small>{m.role === 'user' ? 'YOU' : 'AURA'} · {new Date(m.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</small><p>{m.content}</p></div></div>)}{streamText && <div className="message"><span className="aura-icon">✦</span><div><small>AURA · GENERATING</small><p>{streamText}<span className="cursor">▍</span></p></div></div>}{!messages.length && !streamText && <div className="empty">Ask a question and AURA will answer using your selected model.<br/><small>For screen questions, use Capture screen first. For meeting transcription, start the mic.</small></div>}</div>
          {(recording || transcribing) && <div className="recording-banner"><i/> {recording ? `${captureType} recording · ${transcribing ? 'transcribing recent audio…' : '10-second chunks'}` : 'Transcribing audio…'} &nbsp; · &nbsp; Visible and user-controlled</div>}
          {transcripts.length > 0 && <details className="transcript"><summary>Live transcript · {transcripts.length} segment(s)</summary><button className="capture-btn" onClick={() => setPrompt('Create meeting notes from the transcript above. Include a concise summary, decisions, unresolved questions, and action items with owners only where stated.')}>✧ Draft meeting notes</button>{transcripts.map(t => <p key={t.id}>{t.text}</p>)}</details>}
          {image && <div className="image-attachment"><img src={image} alt="Captured screen preview"/><span>Screen capture attached for your next question.</span><button onClick={() => setImage('')}>Remove</button></div>}
          <form className="composer" onSubmit={submit}><textarea value={prompt} onChange={e => setPrompt(e.target.value)} placeholder={image ? 'Ask about the selected screen…' : 'Ask anything…'} rows={2} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} /><div className="composer-bottom"><span>{config.provider === 'ollama' ? 'Sent to Ollama on this device' : config.provider === 'huggingface' ? 'Sent to Hugging Face hosted inference' : 'Sent to OpenAI · cloud sharing enabled'}</span><button disabled={!busy && !prompt.trim()} onClick={busy ? e => { e.preventDefault(); void cancel(); } : undefined}>{busy ? 'Stop' : 'Send ↗'}</button></div></form>
          {error && <div className="error">{error}</div>}
        </section><section className="panel status"><h3>Session intelligence</h3><p>Audio and screen context you explicitly start</p><div className="status-row"><span>AI provider</span><b>{config.provider === 'ollama' ? 'Ollama · local' : config.provider === 'huggingface' ? 'Hugging Face · hosted' : 'OpenAI · cloud'}</b></div><div className="status-row"><span>Selected model</span><b>{config.model}</b></div><div className="status-row"><span>Audio capture</span><b className={recording ? 'live' : 'not-ready'}>{recording ? `● ${captureType}` : 'Off'}</b></div><div className="status-row"><span>Screen context</span><b>{image ? 'Attached' : 'Off'}</b></div><div className="notice">AURA only captures after you press a capture button. Microphone and system-audio transcription use OpenAI and require cloud sharing to be enabled.</div><button className="outline" onClick={() => setSettingsOpen(true)}>⚙ &nbsp;Provider & privacy settings</button></section></div>
        <div className="footnote">AURA AI <span>·</span> Responses streamed from your selected provider <span>·</span> Session data stored locally</div>
      </>}
    </section></main>
    {screenOpen && <div className="modal-backdrop" onClick={() => setScreenOpen(false)}><div className="screen-modal" onClick={e => e.stopPropagation()}><h2>Choose what to share</h2><p>Select a screen or window to capture. Only the selected image is attached to your next question.</p><div className="source-grid">{sources.map(source => <button key={source.id} onClick={() => void captureScreen(source.id)}><img src={source.thumbnail} alt=""/><span>{source.name}</span></button>)}</div><button className="modal-close" onClick={() => setScreenOpen(false)}>Cancel</button></div></div>}
  </div>;
}

function Settings({ config, setConfig, apiKey, setApiKey, saveConfig, checkProvider, checkState, modelList }: { config: ProviderConfig; setConfig: (c: ProviderConfig) => void; apiKey: string; setApiKey: (v: string) => void; saveConfig: (e: FormEvent) => void; checkProvider: () => void; checkState: string; modelList: string[] }) {
  const chooseProvider = (provider: ProviderConfig['provider']) => setConfig({ ...config, provider, endpoint: provider === 'ollama' ? 'http://127.0.0.1:11434' : provider === 'huggingface' ? 'https://router.huggingface.co' : 'https://api.openai.com', cloudAllowed: provider === 'ollama' ? false : config.cloudAllowed });
  return <><div className="eyebrow">SETTINGS</div><h1>Choose your AI</h1><p className="subtitle">Pick where AURA runs. You can change this any time.</p><form className="settings-card" onSubmit={saveConfig}>
    <div className="provider-choices" role="radiogroup" aria-label="AI provider">{([{ id: 'ollama', title: 'On this device', detail: 'Private · uses your computer', badge: 'LOCAL' }, { id: 'huggingface', title: 'Hugging Face', detail: 'Hosted models · account credits may be required', badge: 'CLOUD' }, { id: 'openai', title: 'OpenAI', detail: 'Hosted models · API key required', badge: 'CLOUD' }] as const).map(item => <label className={`provider-choice ${config.provider === item.id ? 'selected' : ''}`} key={item.id}><input type="radio" name="provider" value={item.id} checked={config.provider === item.id} onChange={() => chooseProvider(item.id)}/><span className="radio-mark"/><span className="provider-copy"><b>{item.title}</b><small>{item.detail}</small></span><em>{item.badge}</em></label>)}</div>
    <label className="setting-field"><span><b>Model</b><small>{config.provider === 'ollama' ? 'Installed Ollama model, e.g. qwen3.5:0.8b.' : config.provider === 'huggingface' ? 'Model and provider route, e.g. organization/model:provider.' : 'Model enabled for your OpenAI API key.'}</small></span><input value={config.model} onChange={e => setConfig({ ...config, model: e.target.value })} placeholder={config.provider === 'huggingface' ? 'org/model:provider' : config.provider === 'ollama' ? 'qwen3.5:0.8b' : 'gpt-4o-mini'} required/></label>
    {config.provider !== 'huggingface' && <label className="setting-field"><span><b>{config.provider === 'ollama' ? 'Ollama address' : 'OpenAI API endpoint'}</b><small>{config.provider === 'ollama' ? 'Default local endpoint.' : 'Default OpenAI endpoint.'}</small></span><input value={config.endpoint} onChange={e => setConfig({ ...config, endpoint: e.target.value })} required/></label>}
    {config.provider !== 'ollama' && <><label className="setting-field"><span><b>{config.provider === 'huggingface' ? 'Hugging Face user token' : 'OpenAI API key'}</b><small>{config.hasApiKey ? 'Credential saved using Windows secure storage. Enter a new one to replace it.' : 'Credential is encrypted with Windows secure storage.'}</small></span><input type="password" value={apiKey} onChange={e => setApiKey(e.target.value)} placeholder={config.hasApiKey ? 'Saved securely' : config.provider === 'huggingface' ? 'hf_…' : 'sk-…'} autoComplete="new-password"/></label><label className="cloud-consent"><input type="checkbox" checked={config.cloudAllowed} onChange={e => setConfig({ ...config, cloudAllowed: e.target.checked })}/><span><b>Allow cloud processing</b><small>Send prompts and selected screen captures to {config.provider === 'huggingface' ? 'Hugging Face and its selected inference provider' : 'OpenAI'}. Audio transcription currently uses OpenAI separately.</small></span></label></>}
    <div className="settings-actions"><button className="outline" type="button" onClick={checkProvider}>Check connection / list models</button><button className="save-settings">Save provider settings</button></div><div className="provider-feedback">{checkState}{modelList.length > 0 && <div className="model-pills">{modelList.map(m => <button type="button" key={m} onClick={() => setConfig({ ...config, model: m })}>{m}</button>)}</div>}</div>
  </form><div className="notice settings-notice">Hugging Face models may have open weights, but hosted inference can still cost credits. Free cloud GPU availability isn’t guaranteed. Ollama runs models locally. Credentials are stored using Windows secure storage.</div></>;
}
function errorText(error: unknown) { return error instanceof Error ? error.message : 'The operation failed. Please check your settings and try again.'; }
