# UAT 3.20 (Check Tuning)

How to run it: **quit the installed FlickrFetch first**, then run `npm run dev` (the two share one data folder). Nothing here needs a Rebuild. Only step E4 writes to Flickr.

What changed in one line: a new check for garbled titles, a wider net for typos, fewer false alarms, true counts for odd spellings, and a few small fixes.

**Round 2:** only section F is new. Step F6 writes to Flickr.

Mark each item you disagree with as a **defect** (it does not do what it says) or a **design change** (it does, and you want something else).

## Garbled titles (Health Check, Photos)

- [ ] A1 Under **Titles and descriptions** there is a new list, **Garbled title**, right after "No title, or a camera-file title". It shows **8** photos.
- [ ] A2 Three rows are marked **Web code** and show **Should read:** with the code turned back into & or an apostrophe. Five are marked **Question marks**, with no suggestion.
- [ ] A3 **Open on Flickr** on a Web code row goes to that photo. (Retype it there if you like; it leaves the list after an Update.)
- [ ] A4 **This one is fine** on a question-marks row offers "The question marks are meant". **Marked fine** lists it, and **Undo** brings it back.
- [ ] A5 The **Overview** counts the new list as an Issue. **Export this list** saves a spreadsheet with the Kind column filled in.

## Possible typos (Health Check, Tags)

- [ ] B1 The list is much longer (about **196** open, up from about 20). Your earlier ones are at the top with the same labels.
- [ ] B2 The new ones are marked **Less certain** and come last. **Least sure first** puts them on top.
- [ ] B3 Read about 20 of the Less certain ones. How many are real typos? (My estimate: about 7 in 10. Examples of ones that are meant: italia, nomade.)

## Fewer false alarms

- [ ] C1 **Sentence tags**: ones that are mostly capitalized come last, marked **Maybe a long name**. Check the bottom of the list reads that way.
- [ ] C2 **Possessive on its own** is gone from the left column. **Tune checks** turns it back on; turn it on, look, and leave it as you prefer.
- [ ] C3 **Accented twins**: on any tag list, if two rows differ only by accents, **This one is fine** on one takes both, and the pop-up names both. **Undo** under Marked fine brings both back.
- [ ] C4 **Run-ons**: nothing new to see for you. The rule only stops new ones like Baseball bat from turning up; ones you already planned or marked fine stay put. Check that **national bank** is still under **In plan**.

## Garbled tags

- [ ] D1 **Odd characters**, Reason **Garbled characters**: **ManjusrÄ«** is listed, with **Manjusrī** filled in. A second, Japanese or Chinese one is listed with no repair, because part of it is lost.

## Odd-spelling counts (Health Check, Tags, Odd characters)

Your library has already been counted once, during my check, so the rows show results straight away. If you have uploaded or changed photos on those tags since, a **Count odd spellings** button appears above the list.

- [ ] F1 Counted rows read like **3 photos spelled :baby · 85 spelled normally**.
- [ ] F2 Rows where no photo is spelled the odd way are gone: **'Mercado** and **'girl** from the list, and **Tags:** from the **Plan** box.
- [ ] F3 On a counted row, **Open**, **In FlickrFetch** shows only those photos (the viewer says **Spelled :baby**, 1 of 3).
- [ ] F4 **Open**, **On Flickr** on a counted row goes to one of those photos, where Flickr shows the odd tag.
- [ ] F5 **Edit tag…**, **Preview** on a counted row says only that many photos will change, and that the others keep their spelling.
- [ ] F6 Optional, writes to Flickr: run that edit. Only those photos change. After the list updates by itself, the row goes.
- [ ] F7 **Add to plan** on **:baby**: its line in the **Plan** box says **(3 photos)**, not 88. Then **Remove from plan** if you were only trying it.

## Small fixes

- [ ] E1 Open a photo from the Photostream, switch to Health Check **without closing it**, and press the arrow keys, then **Escape**. You stay on Health Check. Then open a photo again: **Escape** still closes a photo you can see.
- [ ] E2 **Add to plan** on a garbled tag, then **Copy as checklist** and paste it somewhere: that line links to a photo, and the link shows the photo with the tag. Other lines still link to tag pages.
- [ ] E3 **App health** (profile menu), **Check with Flickr**: an answer appears under Viewing and another under Editing.
- [ ] E4 Optional: **Edit tag…** on one Less certain typo that is real, run it, and check the result.
