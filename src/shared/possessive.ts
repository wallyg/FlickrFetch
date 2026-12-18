// The "One-word tags ending in 's" check (#498): the venue words and the share that decide a tag names a place (Joe's), changeable in Tune checks.
// Shared so Tune checks can show the standard list and put it back.
export const VENUE_SHARE_DEFAULT = 30   // percent
export const DEFAULT_VENUE_WORDS: string[] = `restaurant restaurants bar bars pub pubs cafe cafes coffee coffeeshop diner diners deli delis bakery bakeries pizzeria pizza steakhouse steak grill grille tavern bbq barbecue brewery breweries store stores shop shops market markets mall hotel hotels inn motel hostel theater theatre cinema museum nightclub club lounge burger burgers hamburger fastfood food foodporn dining eatery bistro brasserie gallery bookstore bookshop shopping departmentstore supermarket retail bodega cocktail cocktails wine winebar brunch lunch dinner breakfast sandwich sandwiches sushi ramen noodles icecream dessert candy chocolate donut donuts bagel bagels cheesecake dive divebar sportsbar`.split(/\s+/).filter(Boolean)
const clean = (w: string): string => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
/** The venue words to use: yours if you changed them, cleaned the way Flickr cleans tags; the standard list otherwise. */
export function venueWords(saved: unknown): Set<string> {
  const list = Array.isArray(saved) ? saved.filter((w): w is string => typeof w === 'string').map(clean).filter(Boolean) : []
  return new Set(list.length ? list : DEFAULT_VENUE_WORDS.map(clean))
}
/** The share (10 to 90 percent) as a fraction. */
export function venueShare(saved: unknown): number {
  const n = typeof saved === 'number' && Number.isFinite(saved) ? Math.round(saved) : VENUE_SHARE_DEFAULT
  return Math.min(90, Math.max(10, n)) / 100
}
