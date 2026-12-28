// A stand-in for Electron's own module, so app code that asks for the user data folder or registers a handler can be loaded in a test.
// The "user data" folder is a fresh empty folder in the system's temporary files, so a test can open the app's real database code and
// settings file without ever touching your own library.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const userData = mkdtempSync(join(tmpdir(), 'flickrfetch-tests-'))
process.on('exit', () => { try { rmSync(userData, { recursive: true, force: true }) } catch { /* the Mac clears it later */ } })   // each test file takes its own folder away
export const app = { getPath: (): string => userData, getVersion: (): string => '0.0.0', isPackaged: false, on: (): void => {} }
export const ipcMain = { handle: (): void => {}, on: (): void => {} }
// Tests set isEncryptionAvailable, encryptString and decryptString; the newer calls the app uses (#420) follow them
export const safeStorage = {
  isEncryptionAvailable: (): boolean => false,
  encryptString: (s: string): Buffer => Buffer.from(s, 'utf-8'),
  decryptString: (b: Buffer): string => b.toString('utf-8'),
  async isAsyncEncryptionAvailable(): Promise<boolean> { return safeStorage.isEncryptionAvailable() },
  async encryptStringAsync(s: string): Promise<Buffer> { return safeStorage.encryptString(s) },
  async decryptStringAsync(b: Buffer): Promise<{ shouldReEncrypt: boolean; result: string }> { return { shouldReEncrypt: false, result: safeStorage.decryptString(b) } },
}
export const shell = { openExternal: async (): Promise<void> => {} }
export const dialog = {}
export const clipboard = { writeText: (): void => {} }
export const BrowserWindow = class {}
export const Menu = { buildFromTemplate: (): { popup: () => void } => ({ popup: (): void => {} }) }
export const session = { fromPartition: (): never => { throw new Error('no web session in tests') } }
export const Notification = class { static isSupported(): boolean { return false }; show(): void {}; on(): void {} }
export default { app, ipcMain, safeStorage, shell, dialog, clipboard, BrowserWindow, Notification, session }
