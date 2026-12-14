import { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, session } from 'electron';
import path from 'node:path';
import { createMessage, createSession, deleteSession, initializeDatabase, listMessages, listSessions, closeDatabase, listTranscripts, addTranscript } from './database';
import { cancelChat, getProviderConfig, listModels, saveProviderConfig, streamChat, transcribeOpenAI } from './ai';
import type { CreateMessageInput, CreateSessionInput, ProviderConfig } from '../shared/contracts';

let mainWindow: BrowserWindow | null = null;
let assistantWindow: BrowserWindow | null = null;
const devUrl = app.isPackaged ? null : 'http://127.0.0.1:5173';

function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null; }
function validateId(value: unknown): string { if (typeof value !== 'string' || value.length > 80 || !/^[\w-]+$/.test(value)) throw new Error('Invalid identifier'); return value; }
function registerIpc(): void {
  ipcMain.handle('sessions:list', () => listSessions());
  ipcMain.handle('sessions:create', (_event, value: unknown) => {
    if (!isRecord(value) || typeof value.mode !== 'string' || value.mode.length > 60 || (value.title !== undefined && typeof value.title !== 'string')) throw new Error('Invalid session input');
    return createSession(value as CreateSessionInput);
  });
  ipcMain.handle('sessions:delete', (_event, id: unknown) => deleteSession(validateId(id)));
  ipcMain.handle('messages:list', (_event, sessionId: unknown) => listMessages(validateId(sessionId)));
  ipcMain.handle('messages:create', (_event, value: unknown) => {
    if (!isRecord(value) || typeof value.sessionId !== 'string' || typeof value.content !== 'string' || value.content.trim().length < 1 || value.content.length > 20000) throw new Error('Invalid message input');
    return createMessage(value as CreateMessageInput);
  });
  ipcMain.handle('transcripts:list', (_event, sessionId: unknown) => listTranscripts(validateId(sessionId)));
  ipcMain.handle('ai:config', () => getProviderConfig());
  ipcMain.handle('ai:config-save', (_event, value: unknown, apiKey: unknown) => {
    if (!isRecord(value) || (apiKey !== undefined && typeof apiKey !== 'string')) throw new Error('Invalid provider configuration.');
    saveProviderConfig(value as unknown as ProviderConfig, apiKey as string | undefined);
  });
  ipcMain.handle('ai:models', () => listModels());
  ipcMain.handle('ai:send', async (event, value: unknown) => {
    if (!isRecord(value) || typeof value.requestId !== 'string' || value.requestId.length > 80 || typeof value.sessionId !== 'string' || typeof value.mode !== 'string' || typeof value.content !== 'string' || value.content.trim().length < 1 || value.content.length > 20000 || (value.image !== undefined && (typeof value.image !== 'string' || value.image.length > 12000000))) throw new Error('Invalid AI request.');
    await streamChat(event.sender, value as unknown as Parameters<typeof streamChat>[1]);
  });
  ipcMain.handle('ai:cancel', (_event, id: unknown) => cancelChat(validateId(id)));
  ipcMain.handle('ai:transcribe', async (_event, value: unknown) => {
    if (!isRecord(value) || typeof value.sessionId !== 'string' || !Array.isArray(value.audio) || value.audio.length > 12_000_000 || !value.audio.every(n => Number.isInteger(n) && n >= 0 && n <= 255) || typeof value.mimeType !== 'string') throw new Error('Invalid audio data.');
    const text = await transcribeOpenAI(value.audio as number[], value.mimeType);
    if (text.trim()) addTranscript(validateId(value.sessionId), text);
    return text;
  });
  ipcMain.handle('screen:sources', async () => (await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 480, height: 300 }, fetchWindowIcons: false })).map(source => ({ id: source.id, name: source.name, thumbnail: source.thumbnail.toDataURL() })));
  ipcMain.handle('screen:capture', async (_event, id: unknown) => {
    if (typeof id !== 'string' || id.length > 160 || !/^[\w:-]+$/.test(id)) throw new Error('Invalid screen source.');
    const sourceId = id;
    const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 1600, height: 1000 }, fetchWindowIcons: false });
    const source = sources.find(item => item.id === sourceId);
    if (!source || source.thumbnail.isEmpty()) throw new Error('The selected window is no longer available.');
    return source.thumbnail.toDataURL();
  });
  ipcMain.handle('assistant:toggle', () => { if (!assistantWindow || assistantWindow.isDestroyed()) createAssistantWindow(); else assistantWindow.isVisible() ? assistantWindow.hide() : assistantWindow.show(); });
  ipcMain.handle('assistant:set-compact', (_event, compact: unknown) => {
    if (typeof compact !== 'boolean') throw new Error('Invalid compact mode.');
    if (!assistantWindow || assistantWindow.isDestroyed()) return;
    assistantWindow.setMinimumSize(compact ? 320 : 360, compact ? 80 : 420);
    assistantWindow.setSize(compact ? 360 : 430, compact ? 88 : 620);
  });
}
function load(win: BrowserWindow, assistant = false): void {
  if (devUrl) void win.loadURL(`${devUrl}${assistant ? '?assistant=1' : ''}`);
  else void win.loadFile(path.join(__dirname, '../../dist/index.html'), assistant ? { query: { assistant: '1' } } : undefined);
}
function createMainWindow(): void {
  mainWindow = new BrowserWindow({ width: 1280, height: 820, minWidth: 920, minHeight: 640, title: 'AURA AI', backgroundColor: '#090b10', show: false,
    webPreferences: { preload: path.join(__dirname, '../preload/preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  load(mainWindow);
  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => { mainWindow = null; });
}
function createAssistantWindow(): void {
  assistantWindow = new BrowserWindow({ width: 360, height: 88, minWidth: 320, minHeight: 80, title: 'AURA Assistant', backgroundColor: '#090b10', show: true, alwaysOnTop: true,
    webPreferences: { preload: path.join(__dirname, '../preload/preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  load(assistantWindow, true);
  assistantWindow.on('closed', () => { assistantWindow = null; });
}
app.whenReady().then(async () => {
  try {
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      const trusted = webContents.getURL().startsWith('file://') || webContents.getURL().startsWith('http://127.0.0.1:5173');
      const mediaTypes = (details as { mediaTypes?: string[] }).mediaTypes;
      const mic = permission === 'media' && mediaTypes?.includes('audio') === true;
      const displayAudio = permission === 'display-capture' && mediaTypes?.includes('audio') === true && mediaTypes.includes('video');
      callback(trusted && (mic || displayAudio));
    });
    session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
      const trusted = request.securityOrigin.startsWith('file://') || request.securityOrigin === 'http://127.0.0.1:5173';
      if (!trusted || !request.userGesture || !request.audioRequested) { callback({}); return; }
      void desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).then(sources => {
        if (!sources.length || !request.videoRequested) { callback({}); return; }
        callback({ video: sources[0], audio: 'loopback' });
      }).catch(() => callback({}));
    });
    await initializeDatabase(); registerIpc(); createMainWindow(); globalShortcut.register('Control+Space', () => {
    if (!assistantWindow || assistantWindow.isDestroyed()) createAssistantWindow(); else assistantWindow.isVisible() ? assistantWindow.hide() : assistantWindow.show();
  }); } catch (error) { console.error('AURA initialization failed:', error); app.quit(); }
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createMainWindow(); });
});
app.on('will-quit', () => { globalShortcut.unregisterAll(); closeDatabase(); });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
