// Loaded by the desktop preload (macOS, Windows, Linux). Installs the shared conversation
// deletion helper (conversation-delete.cjs) on the official renderer, talking to the Host
// through the main process (rokbot-local:delete-agents IPC).
(() => {
  if (typeof document === 'undefined' || typeof window === 'undefined' || window !== window.top) return;
  let ipcRenderer;
  try { ({ ipcRenderer } = require('electron')); } catch { return; }
  if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function') return;
  const conversationDelete = require('./conversation-delete.cjs');

  let locale = '';
  try { locale = ipcRenderer.sendSync('rokbot-local:locale') || ''; } catch {}

  const start = () => conversationDelete.installConversationDelete({
    document,
    window,
    locale,
    deleteAgents: ids => ipcRenderer.invoke('rokbot-local:delete-agents', { ids }),
  });

  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
