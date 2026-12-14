import { safeStorage, type WebContents } from 'electron';
import { deleteSecret, loadSecret, loadSetting, listMessages, listTranscripts, saveMessage, saveSecret, saveSetting } from './database';
import type { ProviderConfig } from '../shared/contracts';

const defaults: ProviderConfig = { provider: 'ollama', model: 'qwen3.5:0.8b', endpoint: 'http://127.0.0.1:11434', cloudAllowed: false, hasApiKey: false };
type ChatInput = { requestId: string; sessionId: string; mode: string; content: string; image?: string };
const running = new Map<string, AbortController>();
const instructions: Record<string, string> = {
  General: 'You are AURA, a helpful desktop assistant. Be clear, useful, and concise.',
  Coding: 'You are AURA, a careful software engineering assistant. Explain tradeoffs and give runnable code when useful.',
  Learning: 'You are AURA, a patient tutor. Explain ideas in steps and check for understanding.',
  Meeting: 'You are AURA, a meeting assistant. Focus on decisions, owners, risks, and follow-up actions.',
  Research: 'You are AURA, a research assistant. Separate established facts from uncertainty and cite supplied context.',
  Documents: 'You are AURA, a document assistant. Ground answers in supplied content and say when context is missing.'
};
function secretName(provider: ProviderConfig['provider']): string { return provider === 'huggingface' ? 'huggingface-token' : 'openai-api-key'; }
function config(): ProviderConfig { const stored = loadSetting<ProviderConfig>('provider', defaults); return { ...defaults, ...stored, hasApiKey: Boolean(loadSecret(secretName(stored.provider ?? defaults.provider))) }; }
function key(provider: ProviderConfig['provider']): string { const encrypted = loadSecret(secretName(provider)); if (!encrypted) throw new Error(`Add a ${provider === 'huggingface' ? 'Hugging Face token' : 'OpenAI API key'} in Settings.`); if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows secure credential storage is unavailable.'); return safeStorage.decryptString(encrypted); }
function base64Data(image?: string): string | undefined { if (!image) return undefined; return image.replace(/^data:image\/(png|jpeg|webp);base64,/, ''); }
export function getProviderConfig(): ProviderConfig { return config(); }
export function saveProviderConfig(value: ProviderConfig, apiKey?: string): void {
  const provider = value.provider;
  if (provider !== 'ollama' && provider !== 'openai' && provider !== 'huggingface') throw new Error('Unsupported AI provider.');
  if (!/^https?:\/\//.test(value.endpoint) || value.endpoint.length > 500) throw new Error('Enter a valid provider endpoint.');
  if (!value.model.trim() || value.model.length > 120) throw new Error('Enter a valid model name.');
  if (provider !== 'ollama' && !value.cloudAllowed) throw new Error('Enable cloud data sharing before configuring this hosted provider.');
  if (apiKey !== undefined) {
    if (apiKey.length > 500 || (apiKey && !safeStorage.isEncryptionAvailable())) throw new Error('Secure credential storage is unavailable.');
    if (apiKey) saveSecret(secretName(provider), safeStorage.encryptString(apiKey));
    else deleteSecret(secretName(provider));
  }
  // Credentials are encrypted by Electron safeStorage (Windows DPAPI), separately from provider settings.
  saveSetting('provider', { provider, model: value.model.trim(), endpoint: provider === 'huggingface' ? 'https://router.huggingface.co' : value.endpoint.replace(/\/$/, ''), cloudAllowed: value.cloudAllowed, hasApiKey: Boolean(loadSecret(secretName(provider))) });
}
async function jsonRequest(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`Provider returned HTTP ${response.status}. Check the provider, model, and connection.`);
  return await response.json() as Record<string, unknown>;
}
export async function listModels(): Promise<string[]> {
  const c = config();
  if (c.provider === 'ollama') {
    const result = await jsonRequest(`${c.endpoint}/api/tags`);
    return Array.isArray(result.models) ? result.models.map((m: { name?: string }) => m.name).filter((n): n is string => Boolean(n)) : [];
  }
  if (c.provider === 'huggingface') return [];
  const result = await jsonRequest(`${c.endpoint}/v1/models`, { headers: { Authorization: `Bearer ${key(c.provider)}` } });
  return Array.isArray(result.data) ? result.data.map((m: { id?: string }) => m.id).filter((n): n is string => Boolean(n)).sort() : [];
}
export async function streamChat(sender: WebContents, input: ChatInput): Promise<void> {
  if (running.has(input.requestId)) throw new Error('Request ID is already active.');
  const c = config();
  if (c.provider !== 'ollama' && !c.cloudAllowed) throw new Error('Enable cloud data sharing in Settings before sending content to a hosted provider.');
  const controller = new AbortController(); running.set(input.requestId, controller);
  const emit = (type: 'token' | 'done' | 'error', text?: string) => { if (!sender.isDestroyed()) sender.send('ai:stream', { requestId: input.requestId, type, text }); };
  try {
    const history = listMessages(input.sessionId).slice(-16).map(m => ({ role: m.role, content: m.content }));
    const transcript = listTranscripts(input.sessionId).slice(-40).map(segment => segment.text).join('\n');
    const system = `${instructions[input.mode] ?? instructions.General}${transcript ? `\n\nLive session transcript (user-authorized):\n${transcript.slice(-18000)}` : ''}`;
    await saveMessage({ sessionId: input.sessionId, role: 'user', content: input.content });
    if (c.provider === 'ollama') {
      const messages = [...history, { role: 'user', content: input.content }];
      if (input.image) messages[messages.length - 1] = { role: 'user', content: input.content, images: [base64Data(input.image)] } as typeof messages[number];
      const response = await fetch(`${c.endpoint}/api/chat`, { method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: c.model, stream: true, messages: [{ role: 'system', content: system }, ...messages], options: { num_ctx: 8192 } }) });
      if (!response.ok || !response.body) throw new Error(`Ollama returned HTTP ${response.status}. Start Ollama and confirm the selected model is installed.`);
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let pending = ''; let answer = '';
      while (true) { const { value, done } = await reader.read(); if (done) break; pending += decoder.decode(value, { stream: true }); const lines = pending.split('\n'); pending = lines.pop() ?? ''; for (const line of lines) { if (!line.trim()) continue; const part = JSON.parse(line) as { message?: { content?: string }; error?: string }; if (part.error) throw new Error(part.error); const token = part.message?.content ?? ''; if (token) { answer += token; emit('token', token); } } }
      if (pending.trim()) { const part = JSON.parse(pending) as { message?: { content?: string } }; const token = part.message?.content ?? ''; answer += token; if (token) emit('token', token); }
      if (answer) await saveMessage({ sessionId: input.sessionId, role: 'assistant', content: answer });
    } else {
      const keyValue = key(c.provider);
      const msgs: Array<Record<string, unknown>> = history.map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
      const userContent: unknown = input.image ? [{ type: 'text', text: input.content }, { type: 'image_url', image_url: { url: input.image } }] : input.content;
      msgs.push({ role: 'user', content: userContent });
      const hostedEndpoint = c.provider === 'huggingface' ? 'https://router.huggingface.co/v1/chat/completions' : `${c.endpoint}/v1/chat/completions`;
      const response = await fetch(hostedEndpoint, { method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${keyValue}` }, body: JSON.stringify({ model: c.model, stream: true, messages: [{ role: 'system', content: system }, ...msgs] }) });
      if (!response.ok || !response.body) {
        let detail = '';
        try { const body = await response.json() as { error?: { message?: string } | string }; detail = typeof body.error === 'string' ? body.error : body.error?.message ?? ''; } catch { /* response may not be JSON */ }
        if (c.provider === 'huggingface' && response.status === 401) throw new Error('Hugging Face rejected the token (401). Check that it is a valid, non-expired user token with permission to make Inference Provider calls, then save it again in Settings.');
        if (c.provider === 'huggingface' && response.status === 402) throw new Error('Hugging Face requires available inference credits (402). Check your Hugging Face billing and credits, or choose a free local Ollama model. Hosted inference is not guaranteed to be free.');
        throw new Error(`${c.provider === 'huggingface' ? 'Hugging Face' : 'OpenAI'} returned HTTP ${response.status}. ${detail || 'Check the model route, access, and billing.'}`);
      }
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let pending = ''; let answer = '';
      while (true) { const { value, done } = await reader.read(); if (done) break; pending += decoder.decode(value, { stream: true }); const lines = pending.split('\n'); pending = lines.pop() ?? ''; for (const line of lines) if (line.startsWith('data: ') && line !== 'data: [DONE]') { const data = JSON.parse(line.slice(6)) as { choices?: Array<{ delta?: { content?: string } }> }; const token = data.choices?.[0]?.delta?.content ?? ''; if (token) { answer += token; emit('token', token); } } }
      if (answer) await saveMessage({ sessionId: input.sessionId, role: 'assistant', content: answer });
    }
    emit('done');
  } catch (error) { if (!(error instanceof Error && error.name === 'AbortError')) emit('error', error instanceof Error ? error.message : 'AI request failed.'); }
  finally { running.delete(input.requestId); }
}
export function cancelChat(requestId: string): void { running.get(requestId)?.abort(); }
export async function transcribeOpenAI(audio: number[], mimeType: string): Promise<string> {
  const c = config(); if (c.provider !== 'openai' || !c.cloudAllowed) throw new Error('Live transcription currently requires OpenAI with cloud sharing enabled in Settings.');
  const form = new FormData(); form.append('model', 'whisper-1'); form.append('file', new Blob([new Uint8Array(audio)], { type: mimeType }), 'audio.webm');
  const result = await jsonRequest(`${c.endpoint}/v1/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${key('openai')}` }, body: form });
  return typeof result.text === 'string' ? result.text : '';
}
