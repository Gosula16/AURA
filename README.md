# AURA AI

A Windows desktop assistant with streamed AI chat, meeting audio transcription, and user-triggered screen understanding. AURA is an independent product; it does not use Cluely's code or claim to reproduce its private implementation.

## Run in development

Requirements: Windows 10/11 x64, Node.js 22+, npm, and [Ollama for Windows](https://ollama.com/download/windows).

```powershell
npm install
ollama pull qwen3.5:0.8b
npm run dev
```

Ollama should be running at `http://127.0.0.1:11434`. The default is a compact multimodal model for CPU-only setups. Larger Ollama models can be installed and selected in Settings for better response quality; speed depends on the computer.

To create a Windows setup file, run `npm run dist`. It writes `release/AURA-AI-Setup-0.1.0.exe`. To launch the built app without the installer, run `npm run build` then `npm start`.

## Features

- Streamed multi-turn AI chat through Ollama (local), OpenAI, or Hugging Face Inference Providers (hosted)
- Assistant modes: General, Coding, Learning, Meeting, Research, and Documents
- Local SQLite sessions, messages, and transcripts
- User-selected screen/window capture attached to the next question; Ollama vision works with multimodal models such as `qwen3.5:0.8b`
- Microphone and Windows system-audio recording in visible 10-second chunks, transcribed with OpenAI Whisper
- Floating always-on-top assistant window with compact status bar and `Ctrl+Space` toggle
- API keys encrypted using Electron `safeStorage` on Windows
- Separate cloud sharing consent before sending prompts, images, or captured audio to OpenAI

## How AURA works

1. Choose a provider and model in Settings. Ollama sends requests to the local Ollama service. OpenAI and Hugging Face send requests over the internet; hosted requests require cloud sharing and a saved provider token/key.
2. Type a question and AURA sends it with recent session messages to the selected model. Replies stream into the conversation and are saved with the session in a local SQLite database.
3. For visual context, press **Capture screen**, choose a window or display, then ask a question. Only that selected screenshot is attached to the next prompt.
4. For live notes, explicitly start microphone or system audio. AURA records visible short chunks and sends them to OpenAI transcription; stop capture to end it. Transcript segments stay in the local session and can be used to draft notes.
5. Use the floating window or `Ctrl+Space` to open it. Minimized mode shows whether capture is off or active.

Hugging Face open-weight models may be free to download, but running them through hosted Inference Providers can cost money. Free-tier hosted GPU use is not guaranteed; check the model/provider route and your Hugging Face billing before sending prompts.

Audio capture is off until explicitly started. System-audio capture is Windows-only and selects the primary display for its loopback source. AURA does not hide capture indicators or capture in the background.

## Configure OpenAI

Open **Settings**, select **OpenAI**, enter an API key and supported model, then check the explicit cloud-processing consent box. The key is held by the main process and encrypted with Windows credential protection; it is not written to renderer local storage. Chat prompts and selected images go to the configured endpoint. Microphone/system audio is uploaded only while recording and is processed through the transcription endpoint.

## Architecture

- `src/main`: Electron runtime, window management, SQLite, AI providers, audio transcription, screen capture
- `src/preload`: narrow typed `window.aura` bridge
- `src/renderer`: React + TypeScript interface
- `src/shared`: IPC contracts
- `index.html`: earlier standalone browser prototype

Renderer windows use context isolation, sandboxing, and disabled Node integration. Local database files are stored in Electron's per-user application data directory. Session deletion cascades to saved messages and transcript segments.

## Configure Hugging Face hosted inference

Open **Settings**, select **Hugging Face**, enter a model route supported by Hugging Face Inference Providers (for example `organization/model:provider`), add a Hugging Face token with inference access, and enable cloud processing. Prompts and selected screen images are sent to the hosted inference provider; account billing and provider availability apply. This integrates the Inference Providers router, not arbitrary Gradio Spaces, which each expose their own API contract.
