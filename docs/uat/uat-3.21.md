# UAT: 3.21 Tag and Organizer Shortcuts

Install: open `dist/FlickrFetch-3.21.0-arm64.dmg` and drag FlickrFetch onto Applications. Opening the organizer changes nothing on Flickr.

## A. Copy tags (#359)
- [ ] A1. Tags: search for a word many of your tags share. Beside the count, click **Copy all**. A note says how many were copied. Paste into a note: the names are separated by commas.
- [ ] A2. Select three tags. In the bar at the bottom, click **Copy**. Paste: just those three.
- [ ] A3. Search for a tag that has a comma in it, copy it, and paste: it is wrapped in quotes.

## B. Organizer from selected tags (#362)
- [ ] B1. Select two tags. Click **Open in Flickr's organizer**. The number it says it opened matches the photo count in the bar.
- [ ] B2. Switch **any** to **all** and open again: it opens the smaller set. When the count is 0 the button stays in place, grayed out, and pointing at it says why.
- [ ] B3. Make the window narrow: nothing is cut off.

## C. Photostream (#361)
- [ ] C1. View a tag's photos, open **More**, and click **Open N shown in Flickr's organizer**.
- [ ] C2. Clear the filter and open **More**: that line is not there.
- [ ] C3. Click **Select photos**, then **Select all**. Every photo shown is selected.

## D. Wording (#358, #360)
- [ ] D1. The Tags sort menu reads **A to Z**, **Z to A**, **Most photos first**.
- [ ] D2. The count reads "80 tags contain …", and "1 tag contains …" for a single match.
- [ ] D3. In **Edit tag…**, type a tag you don't have: the message points to the **Updated** button.

## E. Changelog
- [ ] E1. The in-app changelog shows 3.21.

## F. Fixes from testing (#379, #380)
- [ ] F1. Select several tags: they sit on their own line, with the buttons underneath.
- [ ] F2. Switch **any** and **all**, add and remove tags, and click **Copy**: the buttons on the right do not move.
- [ ] F3. Select more than four rows of tags: no tag is sliced, and a line says to scroll to see them all.
- [ ] F4. Open the organizer: the "Opened …" note appears above the buttons without moving them.
- [ ] F5. Select two or more tags that share a photo: the count reads "N different photos", and pointing at it explains.
- [ ] F6. Spot check the wording: tooltips and messages say **select**, not tick (Tags, On This Day, Health Check Albums, the collage maker).

## Found in testing, round 2
- Defect: at 0 photos the state is easy to miss; only the organizer button grays out, faintly, and View photos stays lit.

Result: all other items passed (4 Dec). The wording was not checked exhaustively by hand.

## G. Fix from testing, round 2 (#379)
- [ ] G1. Select several tags and switch to **all** so nothing matches: an amber note says no photo has all of them.
- [ ] G2. **View photos** and **Open in Flickr's organizer** are both gray, and pointing at either says why. **Clear**, **Copy** and **Edit tag…** still work.
- [ ] G3. Switch back to **any**: both buttons light up again, and nothing moved.
