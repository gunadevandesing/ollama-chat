# Ollama Chat — Local AI Studio

A beautiful, ChatGPT-like chat interface for your local [Ollama](https://ollama.com) models. No data leaves your machine.

![Screenshot](https://img.shields.io/badge/UI-Dark%20Mode-7c6dfa?style=for-the-badge)
![Ollama](https://img.shields.io/badge/Powered%20by-Ollama-black?style=for-the-badge)
![Static](https://img.shields.io/badge/Pure-HTML%2FCSS%2FJS-orange?style=for-the-badge)

## Features

- 🤖 **Auto-detect models** — lists all models available in your local Ollama instance
- ⚡ **Streaming responses** — tokens appear in real-time as the model generates
- 🛑 **Stop generation** — cancel mid-stream at any time
- 💬 **Conversation history** — chats are saved in `localStorage`
- 📝 **Markdown rendering** — code blocks, headings, lists, bold, italic, etc.
- 📋 **Copy code/message** — one-click copy buttons
- ⚙️ **Settings** — configure base URL, system prompt, temperature, and max tokens
- 📱 **Responsive** — works on mobile and desktop
- 🔒 **100% private** — all traffic goes directly browser → localhost

---

## Getting Started (local)

### 1. Install Ollama

```bash
curl -fsSL https://ollama.com/install.sh | sh
```

### 2. Pull a model

```bash
ollama pull qwen3.5        # ~6.6 GB
# or
ollama pull llama3.2       # ~2.0 GB (lighter)
# or
ollama pull mistral        # ~4.1 GB
```

### 3. Run the app

Simply open `index.html` in your browser, or serve locally:

```bash
# Python (built-in)
python3 -m http.server 3737

# Then open: http://localhost:3737
```

---

## GitHub Pages Hosting

This app is deployed via **GitHub Actions** to GitHub Pages. The workflow is at `.github/workflows/deploy.yml`.

### One-time setup

1. **Push this repo to GitHub:**
   ```bash
   git init
   git add .
   git commit -m "Initial commit"
   git remote add origin https://github.com/YOUR_USERNAME/ollama-chat.git
   git branch -M main
   git push -u origin main
   ```

2. **Enable GitHub Pages with GitHub Actions:**
   - Go to your repo → **Settings** → **Pages**
   - Under **Source**, select **GitHub Actions**
   - Save

3. **The workflow runs automatically** on every push to `main`.
   - Your app will be live at: `https://YOUR_USERNAME.github.io/ollama-chat/`

### How it works

```
Push to main
    └── GitHub Actions triggers deploy.yml
            └── Uploads index.html, style.css, app.js
                    └── Deploys to GitHub Pages CDN
```

> **Note:** Ollama must be running on the visitor's local machine (`http://localhost:11434`).
> Each visitor can change the Ollama URL in the **Settings** (⚙) panel to point to their own instance or a remote one.

---

## Allowing Remote Ollama Access (optional)

If you want to connect to an Ollama server running on another machine (e.g., a home server), set this environment variable on the server:

```bash
OLLAMA_ORIGINS="*" ollama serve
```

Then in the app's **Settings**, change the Base URL to `http://<server-ip>:11434`.

---

## Project Structure

```
ollama-chat/
├── index.html          # App shell & markup
├── style.css           # Design system & styles
├── app.js              # All logic (API, streaming, markdown, UI)
└── .github/
    └── workflows/
        └── deploy.yml  # GitHub Pages deployment workflow
```

---

## License

MIT — feel free to fork and customize.
