import { app, clipboard, Menu, type MenuItemConstructorOptions, type ContextMenuParams, type WebContents } from 'electron'

// The right-click menu in every FlickrFetch window (#590): Copy, Select All and Look Up for selected text, Copy Link on a link, and Cut, Copy and
// Paste in a text box. Windows had no right-click menu, so selected words (a photo's title, a tag) seemed impossible to copy.

type Params = Pick<ContextMenuParams, 'selectionText' | 'isEditable' | 'linkURL' | 'editFlags'>

/** The menu items for one right-click, as roles and labels; empty when there is nothing to offer. */
export function contextItems(p: Params, copyLink: (url: string) => void, lookUp?: () => void): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = []
  const selected = p.selectionText.trim() !== ''
  if (p.isEditable) {
    items.push({ role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy }, { role: 'paste', enabled: p.editFlags.canPaste }, { type: 'separator' }, { role: 'selectAll' })
  } else if (selected) {
    items.push({ role: 'copy' })
    if (lookUp) items.push({ label: `Look Up “${p.selectionText.trim().slice(0, 30)}${p.selectionText.trim().length > 30 ? '…' : ''}”`, click: lookUp })
  }
  if (/^https?:\/\//i.test(p.linkURL)) items.push(...(items.length ? [{ type: 'separator' } as MenuItemConstructorOptions] : []), { label: 'Copy Link', click: () => copyLink(p.linkURL) })
  if (!p.isEditable) items.push(...(items.length ? [{ type: 'separator' } as MenuItemConstructorOptions] : []), { role: 'selectAll' })
  return items
}

function attach(wc: WebContents): void {
  wc.on('context-menu', (_event, params) => {
    const items = contextItems(params, url => clipboard.writeText(url), process.platform === 'darwin' ? () => wc.showDefinitionForSelection() : undefined)
    if (items.length) Menu.buildFromTemplate(items).popup()
  })
}

export function registerContextMenus(): void {
  app.on('web-contents-created', (_event, wc) => attach(wc))
}
