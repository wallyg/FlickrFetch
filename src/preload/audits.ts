import { contextBridge, ipcRenderer } from 'electron'

// The personal audits window (#451, 3.27): only what that page needs. Refresh it, say when it was last refreshed, and keep the photos you ignore.
// The page works in a browser too; there it finds no flickrFetchAudits and keeps ignores in the browser as before.
contextBridge.exposeInMainWorld('flickrFetchAudits', {
  refresh: (): Promise<{ refreshed: boolean }> => ipcRenderer.invoke('auditsWin:refresh'),
  lastRefreshed: (): Promise<number | null> => ipcRenderer.invoke('auditsWin:lastRefreshed'),
  ignored: (): Promise<{ list: string; photo: string; title: string }[]> => ipcRenderer.invoke('auditsWin:ignored'),
  ignore: (list: string, photo: string, title: string): Promise<boolean> => ipcRenderer.invoke('auditsWin:ignore', list, photo, title),
  unignore: (list: string, photo: string): Promise<boolean> => ipcRenderer.invoke('auditsWin:unignore', list, photo),
  // Ignore by group: a whole section or album group in one go, and back again
  ignoreAll: (list: string, items: { photo: string; title: string }[]): Promise<number> => ipcRenderer.invoke('auditsWin:ignoreAll', list, items),
  unignoreAll: (list: string, photos: string[]): Promise<number> => ipcRenderer.invoke('auditsWin:unignoreAll', list, photos),
})
