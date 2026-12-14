export type Session = { id: string; title: string; mode: string; createdAt: string; updatedAt: string };
export type Message = { id: string; sessionId: string; role: 'user' | 'assistant'; content: string; createdAt: string };
export type CreateSessionInput = { title?: string; mode: string };
export type CreateMessageInput = { sessionId: string; content: string; role?: 'user' | 'assistant' };
export type ProviderConfig = { provider: 'ollama' | 'openai' | 'huggingface'; model: string; endpoint: string; cloudAllowed: boolean; hasApiKey: boolean };
export type ScreenSource = { id: string; name: string; thumbnail: string };
export type TranscriptSegment = { id: string; sessionId: string; text: string; createdAt: string };

export interface AuraApi {
  app: { version: string; platform: string };
  sessions: {
    list(): Promise<Session[]>;
    create(input: CreateSessionInput): Promise<Session>;
    delete(id: string): Promise<void>;
  };
  messages: {
    list(sessionId: string): Promise<Message[]>;
    create(input: CreateMessageInput): Promise<Message>;
  };
  ai: {
    config(): Promise<ProviderConfig>;
    saveConfig(config: ProviderConfig, apiKey?: string): Promise<void>;
    models(): Promise<string[]>;
    send(input: { requestId: string; sessionId: string; mode: string; content: string; image?: string }): Promise<void>;
    cancel(requestId: string): Promise<void>;
    transcribe(input: { sessionId: string; audio: number[]; mimeType: string }): Promise<string>;
    onStream(callback: (event: { requestId: string; type: 'token' | 'done' | 'error'; text?: string }) => void): () => void;
  };
  screen: { sources(): Promise<ScreenSource[]>; capture(id: string): Promise<string> };
  transcripts: { list(sessionId: string): Promise<TranscriptSegment[]> };
  assistant: { toggle(): Promise<void>; setCompact(compact: boolean): Promise<void>; onVisibility(callback: (visible: boolean) => void): () => void };
}
