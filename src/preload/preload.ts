import { contextBridge, ipcRenderer } from 'electron';
import type { AuraApi, CreateMessageInput, CreateSessionInput, ProviderConfig } from '../shared/contracts';

const api: AuraApi = {
  app: { version: process.env.npm_package_version ?? '0.1.0', platform: process.platform },
  sessions: {
    list: () => ipcRenderer.invoke('sessions:list'),
    create: (input: CreateSessionInput) => ipcRenderer.invoke('sessions:create', input),
    delete: (id: string) => ipcRenderer.invoke('sessions:delete', id)
  },
  messages: {
    list: (sessionId: string) => ipcRenderer.invoke('messages:list', sessionId),
    create: (input: CreateMessageInput) => ipcRenderer.invoke('messages:create', input)
  },
  ai: {
    config: () => ipcRenderer.invoke('ai:config'),
    saveConfig: (config: ProviderConfig, apiKey?: string) => ipcRenderer.invoke('ai:config-save', config, apiKey),
    models: () => ipcRenderer.invoke('ai:models'),
    send: input => ipcRenderer.invoke('ai:send', input),
    cancel: requestId => ipcRenderer.invoke('ai:cancel', requestId),
    transcribe: input => ipcRenderer.invoke('ai:transcribe', input),
    onStream: callback => { const listener = (_event: Electron.IpcRendererEvent, data: Parameters<typeof callback>[0]) => callback(data); ipcRenderer.on('ai:stream', listener); return () => ipcRenderer.removeListener('ai:stream', listener); }
  },
  screen: { sources: () => ipcRenderer.invoke('screen:sources'), capture: id => ipcRenderer.invoke('screen:capture', id) },
  transcripts: { list: sessionId => ipcRenderer.invoke('transcripts:list', sessionId) },
  assistant: {
    toggle: () => ipcRenderer.invoke('assistant:toggle'),
    setCompact: (compact: boolean) => ipcRenderer.invoke('assistant:set-compact', compact),
    onVisibility: (callback) => { const listener = (_event: Electron.IpcRendererEvent, visible: boolean) => callback(visible); ipcRenderer.on('assistant:visibility', listener); return () => ipcRenderer.removeListener('assistant:visibility', listener); }
  }
};
contextBridge.exposeInMainWorld('aura', api);
