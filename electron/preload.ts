import { contextBridge, ipcRenderer } from 'electron';

interface SaveTextRequest {
  title: string;
  defaultPath: string;
  filters?: { name: string; extensions: string[] }[];
  content: string;
}

interface OpenTextRequest {
  title: string;
  filters?: { name: string; extensions: string[] }[];
}

const api = {
  saveTextFile: (req: SaveTextRequest) => ipcRenderer.invoke('reentry:save-text', req),
  openTextFile: (req: OpenTextRequest) => ipcRenderer.invoke('reentry:open-text', req),
  getAppInfo: () => ipcRenderer.invoke('reentry:app-info'),
};

contextBridge.exposeInMainWorld('reentry', api);
