import type { AuditCategory } from '../../shared/types'

// Opens one Health Check tag list from anywhere (#617: a tag Flickr keeps apart has "Open in Health Check" in its menu). The main page goes to Health
// Check, which opens the list.
export const OPEN_TAG_CHECK = 'ff:open-tag-check'
export interface TagCheckAsk { category: AuditCategory }
export const openTagCheck = (category: AuditCategory): void => { window.dispatchEvent(new CustomEvent<TagCheckAsk>(OPEN_TAG_CHECK, { detail: { category } })) }
