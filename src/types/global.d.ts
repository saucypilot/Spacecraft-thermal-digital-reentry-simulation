export {};

export interface SaveTextRequest {
  title: string;
  defaultPath: string;
  filters?: { name: string; extensions: string[] }[];
  content: string;
}

export interface SaveTextResult {
  saved: boolean;
  path?: string;
  error?: string;
}

export interface OpenTextRequest {
  title: string;
  filters?: { name: string; extensions: string[] }[];
}

export interface OpenTextResult {
  opened: boolean;
  path?: string;
  content?: string;
  error?: string;
}

export interface AppInfo {
  name: string;
  version: string;
  electron: string;
  chrome: string;
  node: string;
  platform: string;
}

export interface ReentryBridge {
  saveTextFile: (req: SaveTextRequest) => Promise<SaveTextResult>;
  openTextFile: (req: OpenTextRequest) => Promise<OpenTextResult>;
  getAppInfo: () => Promise<AppInfo>;
}

declare global {
  interface Window {
    reentry?: ReentryBridge;
  }
}
