import { contextBridge, ipcRenderer } from 'electron'

// The personal audits window (#451, 3.27): only what that page needs. Refresh it, say when it was last refreshed, and keep the photos you ignore.
// The page works in a browser too; there it finds no flickrFetchAudits and keeps ignores in the browser as before.
contextBridge.exposeInMainWorld('flickrFetchAudits', {
  refresh: (): Promise<{ refreshed: boolean }> => ipcRenderer.invoke('auditsWin:refresh'),
  lastRefreshed: (): Promise<number | null> => ipcRenderer.invoke('auditsWin:lastRefreshed'),
  ignored: (): Promise<{ list: string; photo: string; title: string }[]> => ipcRenderer.invoke('auditsWin:ignored'),
  ignore: (list: string, photo: string, title: string): Promise<boolean> => ipcRenderer.invoke('auditsWin:ignore', list, photo, title),
  unignore: (list: string, photo: string): Promise<boolean> => ipcRenderer.invoke('auditsWin:unignore', list, photo),
  // Ignore all / Bring back all on a section, sub-list or group (9 Dec): many photos of one list in one go
  ignoreMany: (list: string, rows: { photo: string; title: string }[]): Promise<number> => ipcRenderer.invoke('auditsWin:ignoreMany', list, rows),
  unignoreMany: (list: string, photos: string[]): Promise<number> => ipcRenderer.invoke('auditsWin:unignoreMany', list, photos),
  // Not a rule on a Rules to consider list (code review 3.27): one line for the suggestion, so it isn't suggested again
  notRule: (rule: string, reason?: string): Promise<boolean> => ipcRenderer.invoke('auditsWin:notRule', rule, reason),
  // Not a rule › one tag inside the other (#457, 3.28): FlickrFetch writes that rule into place-rules.txt
  insideRule: (inside: string, around: string): Promise<boolean> => ipcRenderer.invoke('auditsWin:insideRule', inside, around),
  undoNotRule: (rule: string): Promise<boolean> => ipcRenderer.invoke('auditsWin:undoNotRule', rule),
})
