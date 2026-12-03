# UAT 3.18 (Tag Menus)

How to run it: run `npm run dev` (restart it if it is already running, because the Edit tag changes are in the main process). **Use a tag that sits on only one or two photos**, so a test touches almost nothing. Everything below can be undone from the card. Editing must be on (it is, if 3.17 worked).

## One menu on every tag (#310)

- [x] A1 **Tags screen.** Every row has a gray **⋯** at its right end, always shown. Point at it: a gray square appears behind it. Press the ⋯: a menu opens with Open in FlickrFetch, Open on Flickr, Open in Flickr's organizer, then Edit on all N photos… and Delete from all N photos… (N is that row's count). Pressing the ⋯ does **not** tick the row.
- [x] A1b **Several rows ticked.** Tick two rows: every row's ⋯ turns pale and pressing it does nothing; pointing at it says "Several tags are ticked. Use Edit tag… or View photos below, or untick them first." Untick one: the ⋯ works again (on the row you press it on).
- [x] A2 Clicking the row itself still ticks it. The bar below the list now shows **Edit tag…** beside View photos (the Edit tag… at the top stays too). With two tags ticked, the bar's Edit tag… opens the card with both in Replace; ticking Delete in it deletes both.
- [x] A3 Open in FlickrFetch shows the photos with that tag. Open on Flickr opens that tag's page on your Flickr. Open in Flickr's organizer opens the organizer with those photos (and says so under the button).
- [x] A4 **A row near the bottom of the list.** Scroll so a row is at the very bottom and press its ⋯: the menu opens upward and is fully readable, not cut off. Keyboard: Tab to a row's ⋯ (it shows when focused), Return opens it, Esc closes it.
- [x] A5 **Photo viewer (My Flickr).** Open one of your photos. Point at a tag: a small arrow appears beside it. Clicking the tag name still shows photos with that tag. The arrow, or a right-click on the tag, opens the menu: the three Open lines, Edit on all photos…, Edit on this photo…, Delete from this photo…, Delete from all photos….
- [x] A6 In Discover (someone else's photo) the tags are plain, as before: no arrow, no menu.
- [ ] A7 With editing off (Settings, Revoke editing access), the Edit and Delete lines say "turns on editing" beside them, and choosing one opens the Turn on editing steps.

## Health Check (#310, #312, #321)

- [x] B1 **What moved.** A finding row now shows **Edit tag…** (the main button), Add to plan, This one is fine, and an **Open ▾** menu. View photos, Open in Flickr's organizer and Open on Flickr are gone from the row and are in Open ▾ (the lines there say In FlickrFetch, On Flickr, In Flickr's organizer).
- [x] B2 **A fix with tags.** On Names stuck together or Run-ons, press Edit tag…: the card opens with the tag in Replace and the suggested tags already in the with box, as chips. Change the box first (type another tag) and press Edit tag…: your edited version is what fills in.
- [x] B3 **A fix of nothing.** On Sentence tags, Generic tags, Numbers only or Camera file names, press Edit tag…: the card opens on **Delete tag** with the tag filled in.
- [x] B4 **Typed more than one way** and **Singular and plural**: Edit tag… opens with the tag and its fix. Preview says how many photos will change.
- [x] B4b **Spelling findings keep Edit tag….** On Typed more than one way, both a "capitalization only" finding (JAsper, Jasper, jasper) and a "spacing or punctuation differs" one have a working **Edit tag…**. For one on a few photos, Preview and Change work. For one on more than 200 photos, Preview says it is too many for one run, gives the time, and **Change** stays off. Open one photo with that tag and use **Edit on this photo** to fix it there: that works at any size.
- [x] B4c (all three pass, 2 Dec) **A garbled tag opens its photos.** On Odd characters, find a "garbled characters" row (such as YaxcabÃ¡, search yax). **Open ▾, In FlickrFetch** opens the photo viewer on the photos with that tag (not an empty Photostream). Close it: you are back on the row. **On Flickr** opens one photo with that tag, on its own Flickr page (Flickr's own tag page shows "no matches" for these tags when you are signed in). **In Flickr's organizer** opens the organizer with the photo. Try one more garbled tag.
- [ ] (not testable: no garbled tags left; Tags-screen door checked by me in dev, viewer tag-name door not checked on screen) B4d **The other two doors.** On the Tags screen, search yax, tick a garbled tag (YaxunÃ¡) and press **View photos** at the bottom: the viewer opens on its photo, not an empty Photostream. Open that photo from the Photostream, and in the viewer click the garbled tag's name: the viewer opens on the tag's photos. Tick a garbled tag and an ordinary one with Any: both sets show. Ordinary tags still open the Photostream as before.
- [x] B4e (notice and "anyway" button seen on the 16,544-photo tag; the mid-size tag was skipped, no tag of that size, 2 Dec) **Long runs.** Edit tag on a tag with more than about 300 photos, then Preview: an amber notice says about how long it takes (in hours when long), and that you can pause and undo. On a tag with about 1,800 photos or more, the button reads **Change N photos anyway**. A small tag shows neither. A one-photo edit from the viewer never does.
- [x] B5 **Photos missing a tag** has no Edit tag… (it adds a tag instead of changing one), and works as before.
- [x] B6 **The plan list.** Add a Sentence tag to the plan and open Plan: its row is one or two readable lines, ends with "…", shows the whole tag when you hover it, the badge and buttons sit beside or under it. **Copy as checklist** and **Save as spreadsheet** still carry the whole tag.

- [x] B7 (works; felt a bit slow, being timed) **The list updates by itself.** In Health Check, use Edit tag… on a finding whose tag is on one or two photos and run it. Close the card (or leave the finished screen open). Within about 10 to 20 seconds the finding drops off the list, and the Tags screen shows the new tags, without you pressing Update now. The finished screen says the Tags list updates by itself. Undo all (before you close the finished screen) does the same in reverse: the tag comes back in the list after a moment. If it does not, Update now still works by hand; tell me how long you waited.

- [x] B8 **Odd characters.** On Odd characters, find the garbled "musã©e" (it should say 13 photos), press Edit tag…, and Preview: it says "13 photos will change", with Before musã©e and After musée (it used to say "No photos need to change"). Run it only if you want to fix those 13 photos; Undo all puts them back.

## Delete a tag (#309)

- [x] C1 In the Edit tag card, press **Delete** in the **Replace | Delete** switch at the top: the with box goes away, and Preview works with only the tag to delete. Press Replace: the with box comes back, with what you typed still in it.
- [x] C2 Preview says "N photos will lose this tag", After says "Deleted. Every other tag stays.", and the button says **Delete from N photos**.
- [x] C3 **Run it** on a tag that sits on 2 photos: "Deleted from 2 photos." Check one photo on Flickr: the tag is gone and its other tags are unchanged.
- [x] C4 **Undo all** on the finished screen: the tag is back on both, exactly as before.
- [x] C5 **A photo whose only tag is the one deleted** (the case I could not test without writing to Flickr). Use a throwaway photo with just one tag. If Flickr accepts it, the photo ends with no tags and Undo puts the tag back. If Flickr refuses, the finished screen says 1 photo couldn't be saved and the photo is as it was. Tell me which happened.
- [x] C6 Pause and Resume work for a delete as for a replace.

## On one photo

- [x] D1 From a tag in the viewer, **Edit on this photo…**: the card says "Only this photo changes", has the tag in Replace, and "This photo has it". Type a tag in with and Preview: "1 photo will change". Run: only that photo changes (check another photo with the same tag is untouched).
- [x] D2 **Delete from this photo…** opens the card on Delete with the same note; running it changes only that photo. (**Delete from all photos…** in the viewer also passed.)
- [x] D3 After either, close the card: the viewer's tag list shows the new tags without reopening the photo. Undo all works.
- [x] D4 **Edit another tag** on the finished screen goes back to the whole-library choice (no "Only this photo" note).

## A kept record of tag corrections (#322)

How it works, in short: after each scan of your tags, any tag a check had flagged that is now gone gets one row in a permanent record (date, check, tag, what the check suggested, what you used, how it was fixed). **The first scan after installing only takes a snapshot, so logging starts with the second scan.** Nothing is recoverable from before that.

- [x] E1 (not seen on a fresh library; Wally's copy already held a log) **Before anything is logged.** Health Check, Tune checks (the gear, top right), scroll to the bottom: under the "marked fine" line there is a new line saying FlickrFetch keeps a note of corrections and that nothing is kept yet.
- [x] E2 (the log was already running when UAT began) **Take the snapshot.** Library data, Update now (this is the first scan). Nothing is logged by it.
- [x] E3 (shown by the log: 176 edit-run rows, 2 Dec) **An Edit tag correction.** In Health Check, use Edit tag… on a finding whose tag is on one or two photos, run it, then Library data, Update now. Tune checks now says it has kept 1 correction (or more).
- [x] E4 (shown by the log: 14 plan-item rows, 2 Dec) **A plan item.** Add a finding to the plan, fix that tag on Flickr yourself, Update now twice if needed. The count goes up. (The plan row drops off by itself as before.)
- [x] E5 (passes, 2 Dec) **Save them as a spreadsheet.** The link saves a file. Open it: one row for each, with the check, the tag, what was suggested and what was used. An edit-run row shows the tags the run changed it to; a fix made on Flickr itself shows the used column empty with "outside the app, or the tag was removed".
- [ ] E6 (not tested; assumed fine, 2 Dec) **Undo.** Run an Edit tag, press Undo all, Update now: nothing new is logged for the undone run.
- [ ] E7 (not tested; assumed fine, 2 Dec) **A rule change is not a correction.** Edit the generic words list (Health Check, Tune checks) and Update now: the count does not change.
- [x] E8 (passes, 2 Dec) The screen stays responsive and the count survives restarting the app. (A backup of the library file from before 3.18 is at `~/Library/Application Support/flickr-fetch/flickrfetch.db.before-3.18`, if anything looks wrong with the data.)

## A video from On This Day (#323)

- [x] F1 On This Day, open a year that has a video (for example November 30, 2019 has "The morning after recap"), click the video: the viewer shows a **play button** on it, and pressing it plays the video.
- [x] F2 The same from the **Timeline** day view: a video opens with a play button and plays. A photo still opens as before.

## Fix pass, 2 Dec (#326, #327, #328)

- [x] G1 **The Plan box stays on screen (#326).** Make the window narrow until the Plan button drops to the left, then press Plan: the whole box is readable, not cut off at the left edge. Widen the window: it still sits under the button.
- [x] G2 **A plan row (#327).** Add two findings to the plan (one Sentence tag or Generic tag, one with a fix) and open Plan. Each row is the thing to do on one line (long tags cut with "…", whole tag on hover), then a row under it: kind badge, **Edit tag…**, **Open ▾**, and a labeled **Remove from plan** at the right. **Edit tag…** closes the plan and opens the card with the fix filled in (a fix of nothing opens on Delete). **Open ▾** has In FlickrFetch, On Flickr, In Flickr's organizer. **Remove from plan** takes it off the plan. Copy as checklist and Save as spreadsheet still carry the whole tag.
- [x] G3 **Photos missing a tag can be parked too.** On Photos missing a tag, **Add to plan** sits beside This one is fine. In Plan the row reads Add "X" to N photos that may need it, with an **Add "X" in Flickr's organizer** button and Remove from plan. After you add the tag and press Update now, it drops off the plan by itself.
- [x] G4 **The tag menu in every viewer (#328).** On the Tags screen open a tag's ⋯, In FlickrFetch, and in the viewer that opens point at a tag: the small arrow appears; **Edit on this photo…** works. Clicking a tag's name opens that tag's photos in another view. Same from On This Day, Timeline and Map.
- [ ] G5 (not testable: no garbled tag left; re-test whenever one turns up) **B4d again** (needs a garbled tag): Tags screen, tick it, View photos; then from the Photostream open the photo and click the garbled tag's name.

## Not part of this version

The personal key for editing only (#318) is its own sprint, after a mock-up of the setup steps.
