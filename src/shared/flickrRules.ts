import type { PhotoSize } from './types'

// What Flickr's rules ask of FlickrFetch, in one place (#632).

/** Flickr's own words, which its API terms ask every app to show where people see them: About, the sign-in page and Discover. Never reworded. */
export const FLICKR_NOTICE = 'This product uses the Flickr API but is not endorsed or certified by SmugMug, Inc.'

/** Who follows you (#447) comes from reading a page on flickr.com. Off until Flickr says an app may do that. The main process checks this too, so while
 *  it is off nothing is read. */
export const FOLLOWERS_ON: boolean = false

/** True when Flickr says this photo may not be downloaded and it isn't your own. Your own photos are never left out, and a photo Flickr says nothing
 *  about downloads as before. */
export const downloadsOff = (sizes: PhotoSize[], owner: string | undefined, me: string | null | undefined): boolean =>
  sizes.some(s => s.noDownload) && !isMine(owner, me)

/** Your own photo. When Flickr doesn't say whose it is, it isn't treated as yours. */
export const isMine = (owner: string | undefined, me: string | null | undefined): boolean => !!(owner && me && owner === me)

interface ListedSize { label: string; width: number; height: number; source: string; media: 'photo' | 'video' }

/** Someone else's Original comes with an address the API can't use: only a download link on flickr.com sends the file, and on 31 Dec 2026 that link
 *  refused every request. An Original whose address ends in Flickr's key (?s=…) is a real one from the API, so it stays, whoever's photo it is. */
export const linkOnly = (s: ListedSize): boolean => s.media === 'photo' && s.label === 'Original' && !s.source.includes('?')

/** The sizes FlickrFetch may save or copy: all of them for your own photo; for someone else's, the ones Flickr's API really gives an app. */
export const apiSizes = <T extends ListedSize>(sizes: T[], owner: string | undefined, me: string | null | undefined): T[] =>
  isMine(owner, me) ? sizes : sizes.filter(s => !linkOnly(s))

/** The largest picture in a list of sizes. */
export const largestPhoto = <T extends ListedSize>(sizes: readonly T[]): T | undefined =>
  sizes.filter(s => s.media === 'photo').reduce<T | undefined>((best, s) => (!best || s.width * s.height > best.width * best.height ? s : best), undefined)

/** Why a photo can't be downloaded. It doesn't say the owner decided it, because Flickr only says that it isn't allowed. */
export const noDownloadLine = (media?: 'photo' | 'video'): string => `Flickr doesn’t allow downloading this ${media === 'video' ? 'video' : 'photo'}. Its owner may have turned downloads off.`
