// Names a camera or phone leaves behind, used for photo titles and for tags.
// Titles a camera or phone leaves behind: IMG_1234, IMAG0069 (many scanners and phones, #512), DSC_0042, P1000234, 20240315_101500, "Photo on 3-15-24 at 10.15 AM".
// The WHOLE title has to look like that (a copy number or file ending is allowed), so "IMG_1234 sunset at the
// beach" or "Image 2013 recap", which someone typed, are left alone.
const COPY_BITS = String.raw`(?:[ _-]?(?:\(\d+\)|\d{1,3}|copy|edit(?:ed)?|hdr|pano|burst\d*))*`
const CAMERA_TITLES = [
  new RegExp(String.raw`^(?:img|imag|dsc|dscn|dscf|dsci|pict|mvi|mov|vid|gopr|gp|pxl|sam|cimg|dcp|image|p)[_-]?\d{3,}` + COPY_BITS + String.raw`(?:\.[a-z0-9]{2,4})?$`, 'i'),
  new RegExp(String.raw`^\d{8}[_ -]\d{4,9}` + COPY_BITS + '$', 'i'),
  /^\d{4}-\d{2}-\d{2}[ _-]\d{2}[.:]\d{2}(?:[.:]\d{2})?$/,
  /^photo on \d[\d/.-]*(?: at \d{1,2}[.:]\d{2}(?:[.:]\d{2})?(?: ?[ap]m)?)?$/i,
  /^screenshot[ _-]\d{4}-\d{2}-\d{2}(?: at \d{1,2}[.:]\d{2}[.:]\d{2}(?: ?[ap]m)?)?$/i
]
// A camera's own short code and a number: AB1_0123 (#540, 3.42). Capitals only, so a word with a number (Garage_004) is left alone, and never a year.
// For titles only: a tag like that is often meant.
const OWN_CODE = /^\p{Lu}{2,3}\d?_(?!(?:19|20)\d{2}$)\d{3,5}$/u
const isCameraName = (t: string): boolean => CAMERA_TITLES.some(re => re.test(t))
export function isCameraTitle(title: string): boolean {
  const t = title.trim()
  return t !== '' && (isCameraName(t) || OWN_CODE.test(t))
}

// For tags, a short prefix glued straight to digits is usually a real word (p900 is a camera model, image2013 a year, mov1080 a video size),
// so those need a separator (p_1000, image-2013). Names such as img1234 and dsc01234 still count.
const AMBIGUOUS_TAG_PREFIX = /^(?:image|vid|mov|mvi|gp|sam|p)\d/i
export function isCameraTag(tag: string): boolean {
  const t = tag.trim()
  return t !== '' && isCameraName(t) && !AMBIGUOUS_TAG_PREFIX.test(t)
}


/** A tag that is a web address (#597, 3.36): www.example.org, the same with the dots dropped (wwwexampleorg), a full address, or a bare domain like
 *  example.com. It says nothing about the photo. A name with a dot in it (St. Louis, Washington D.C.) isn't one. */
const TLD = '(?:com|org|net|edu|gov|info|io|biz|us|co\\.uk|org\\.uk)'
const TLD_NO_DOTS = '(?:com|org|net|edu|gov|info|io|biz|us|couk|orguk)'
export function isWebAddressTag(tag: string): boolean {
  const t = tag.trim().toLowerCase()
  if (/^https?:\/\//.test(t) || /^www\.[a-z0-9-]+\./.test(t)) return true
  if (new RegExp(`^[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.${TLD}(?:/\\S*)?$`).test(t)) return true
  return new RegExp(`^(?:https?)?www[a-z0-9]{3,}${TLD_NO_DOTS}$`).test(t.replace(/[^a-z0-9]/g, ''))
}
