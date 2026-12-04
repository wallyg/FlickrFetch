# UAT 3.20 (Check Tuning)

How to run it: **quit the installed FlickrFetch first**, then run `npm run dev` (the two share one data folder). Nothing here needs a Rebuild. Only step E4 writes to Flickr.

What changed in one line: a new check for garbled titles, a wider net for typos, fewer false alarms, true counts for odd spellings, and a few small fixes.

**Round 2:** section F. Step F6 writes to Flickr.

**Round 3:** only section G is new. In G10 you change a photo on Flickr yourself; FlickrFetch writes nothing in this section.

**Round 4:** only section H is new: the same buttons on every list. Nothing in it writes to Flickr. Passed on 4 Dec.

**Round 5:** only section I is new: misspelled titles. In I5 you change a title on Flickr yourself; FlickrFetch writes nothing in this section. Passed on 4 Dec.

**Round 6:** only section J is new: fixes from a code review. Nothing in it writes to Flickr.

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

## A plan for photos and albums (Health Check)

- [ ] G1 **Photos**, **Garbled title**: **Add to plan** on one row. It leaves **Open**, **In plan** under **Show** goes up by one, and so does the number on **Plan**.
- [ ] G2 Tick two rows. The bar above the list offers **Add to plan**; press it.
- [ ] G3 **Albums**, **Albums in no collection**: tick two albums and **Add to plan**. On **May be missing from an album**, **Add to plan** on one row.
- [ ] G4 **Plan**: lines are grouped under **Photos**, **Albums** and **Tags**. Open a group. Try **Open all … in Flickr's organizer** on a photo group, and **Remove** on one item: the list behind updates too.
- [ ] G5 Add more than five photos from one check, then **Remove these from plan**: it asks once more first, with **Keep them** beside it.
- [ ] G6 Still on **Photos**, **Edit tag…** on a tag line in the box opens the card. **Cancel**.
- [ ] G7 **Copy as checklist** and paste it somewhere: photos, then albums, each under its check, then tags, with links. **Save as spreadsheet** has the same lines.
- [ ] G8 **In plan** list: **Remove from plan** on a row, and for ticked rows in the bar.
- [ ] G9 **Possible duplicates**: **Add to plan** on a group moves the whole group to **In plan**.
- [ ] G10 Put one garbled-title photo in the plan. Retype its title on Flickr, and retype one that is **not** in the plan. Press **Update**: both leave Health Check, and the planned one drops off **Plan**.
- [ ] G11 **Tune checks**: the line about kept fixes now covers tags, photos and albums, and its count went up. **Save them as a spreadsheet**: your two rows read **plan item** and **outside your plan**.

Good to know: a photo you delete on Flickr is only noticed after a **Rebuild**.

## The same buttons on every list (Health Check)

Every row reads: the place to fix it, **Add to plan**, **This one is fine**, **Open**.

- [ ] H1 **Photos**, any list: **Open on Flickr** (blue), **Add to plan**, **This one is fine**, **Open**. Under **Open**: **In FlickrFetch**, a map line on rows that have a hint, and **In Flickr's organizer**.
- [ ] H2 **Albums**, **Photos in no album** and **May not fit its album**: the organizer is the blue button. **Open** holds the photo in FlickrFetch and on Flickr, and on May not fit the album in both places too.
- [ ] H3 **Albums**, **Albums in no collection**: **Open on Flickr** (blue), **Add to plan**, **This one is fine**, **Open** with **The album in FlickrFetch**.
- [ ] H4 **May be missing from an album** and **Photos missing a tag**: **Show the photos** comes first. Untick every photo: a line says to tick one, where the blue button was.
- [ ] H5 **Possible duplicates**: each group reads organizer, **Add to plan**, **Not duplicates**, **Open**.
- [ ] H6 **Tags**, any other list: unchanged on **Open**.
- [ ] H7 **In plan**, on photos and on tags: the same buttons, with **Remove from plan** where **Add to plan** was. On tags, **Edit tag…** and **This one is fine** are new here.
- [ ] H8 **Marked fine**: **Undo**, then **Open**. The text above is dimmed; the buttons and the open menu are not.
- [ ] H9 On a tag list with nothing planned, **In plan** reads "Nothing from this check is in your plan." (It used to say "Nothing marked fine yet.")
- [ ] H10 **Photos**: **Open**, **In FlickrFetch** shows that photo over the list. The arrows step through the rows, and **Escape** puts you back on the list where you were.
- [ ] H11 **Albums**: **Open**, **The album in FlickrFetch** opens the album, and **Health Check** at the top left brings you back to the same list.
- [ ] H12 **Possible duplicates**: **Open**, **In FlickrFetch** shows just that group, so you can flip between them.
- [ ] H13 **Photos missing a tag**: **Open**, **This tag in FlickrFetch** shows the photos that already have the tag.

## Misspelled titles (Health Check, Photos)

- [x] I1 Under **Titles and descriptions** there is a new list, **Misspelled title**, about **340** photos. It is a Warning, so it sits with the Warnings, just above **No description**. The first count after opening the app takes a few seconds.
- [x] I2 Each row is marked **Spelling** and shows **Should read:**. Where the word is on more than one photo, the line says on how many.
- [x] I3 Read about 30 rows. How many are real mistakes? (My estimate: about 7 in 10. Examples of ones that are not: Ktown, Chief Ouray.)
- [x] I4 **This spelling is fine** on a word that is on several photos: they all leave **Open**. **Marked fine** lists them all, and **Undo** on one brings them all back.
- [x] I5 **Add to plan** on one row, retype that title on Flickr, then **Update**: it leaves the list and drops off **Plan**.
- [x] I6 **Tune checks**: **Misspelled title** can be switched off or made an Issue, like any check. The **Overview** counts it.

## Fixes from the code review

- [x] J1 **Photos**, **Misspelled title**: about **353** photos in all. **Asbhury** is new (a slip copied through a numbered series), and **FBAIR** is new (capital words are checked properly now; mark it fine if it is a name).
- [x] J2 Add a photo to your plan from **Too many tags**. In **Tune checks**, raise that check's limit so the photo is no longer flagged, press **Update**: it is **still** in your plan. Put the limit back and remove it.
- [x] J3 **Possible duplicates**: tick a few photos, **Add to plan**, then **Remove from plan**: nothing you had marked fine changes.
- [x] J4 **Health Check** counts appear promptly after opening the app.
- [x] J5 **Plan**, **Save as spreadsheet**: the **Type** column names each check in words, tags included.
- [x] J6 **Photos**, **Too many tags**: each row says how many tags the photo carries, beside the date taken. Check your tag limit in **Tune checks** is where you want it.
- [x] J7 Open an album, press **Select photos** and tick some. Without going back, click the **Health Check** tab and open a different album from there: it opens with nothing selected and no filters.
- [x] J8 Repeat J2: the planned photo stays, now labeled **No longer flagged** on its **In plan** row and in the **Plan** box, where the group line says how many. Put the limit back: the label goes. **Remove from plan** works either way.

## Duplicate sizes (Health Check, Photos, Possible duplicates)

- [x] K1 Each card shows the **whole picture** (not a square cut) and its size in pixels. A group says **Same size** or **Different sizes**; where they differ, one card is marked **Largest**.
- [x] K2 Scroll to the bottom and press **Show more**: the new cards fill in their sizes after a moment. Leave the list and come back: sizes show at once.
- [x] K3 Press **Not duplicates** on a group of crops: the quick reasons include **A cropped or resized version**.

