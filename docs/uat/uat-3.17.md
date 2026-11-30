# UAT 3.17 (Tag Editor)

How to run it: run `npm run dev` (restart it if it is already running, because the sign-in and editing changes are in the main process), or install the build. **Start with a tag on only one or two photos**, so a test touches almost nothing. In the Tags list, a tag that shows "1 photo" is perfect. Everything below can be undone from the card.

## A sign-in remembers its key (#317)

- [x] A1 Open the app signed in as usual: it opens on your photos, not the sign-in page. (A sign-in made before 3.17 has no record of its key and is trusted.)
- [x] A2 Sign out and sign in again. Open **App health** (profile menu) and press **Check with Flickr**: it says Flickr accepts this sign-in.
- [x] A3 Optional, with dev and the installed app both open: switch the key in one (Settings, Flickr access). In the other, click anywhere that loads from Flickr: it goes to the sign-in page and says the sign-in was made with a different key. It does not say "Flickr took back…".

## Turning on editing (#95)

- [x] B1 **Tags** tab: there is an **Edit tag…** button beside Machine tags. Nothing else on the screen moved.
- [x] B2 With editing off, **Edit tag…** opens "Turn on editing": three steps (your own key, sign in with permission to edit, editing is on). With your own key already in use, step 1 shows a tick.
- [x] B3 Step 2: **Open Flickr**, allow changes, type the code, **Finish**. Step 3 lights up, and **Continue** becomes pressable. (If editing is already on, the card opens straight on the choice.)
- [x] B4 Settings, Flickr access: **Editing: On**. **Revoke editing access…** still works as before.
- [x] B5 The README says "Read-only unless you turn editing on", and the Tags screen's info note under Library data says Edit tag changes your tags on Flickr only when you choose.

## Edit tag (#311)

- [x] C1 **Choose.** Press **Edit tag…**: "Replace [box] with [box]". Type a tag that sits on one photo and press Return: it becomes a chip, and a line says "1 photo in your Tags list has it".
- [x] C2 Select a tag with its checkbox first, then press **Edit tag…**: it opens with that tag already in the Replace box.
- [x] C3 In the "with" box, type `ffedit-test` and press Return, then Tab or comma after another one. Paste a list into it: each tag becomes a chip. `New York` and `newyork` add once, with a note.
- [x] C4 **Preview** stays gray until both boxes have a tag. Then: "1 photo will change", Before and After chips. A tag that is in both boxes says it stays on the photos. Nothing mentions minutes (the time shows only when it is over 10 minutes).
- [x] C5 **Run.** Press **Change 1 photo**: a count and a bar, then "1 photo changed." Open that photo on Flickr: the old tag is gone, the new one is there, and its other tags are unchanged.
- [x] C6 **Undo all** on the finished screen: "Undone. 1 photo has the earlier tags back." Check the photo on Flickr: exactly as it was.
- [x] C7 **Close and reopen** after a run: it opens on the choice, not the old result (Undo is available only until you close the finished screen). This includes a run you paused just as it reached the last photo: it counts as finished, not as paused.
- [x] C8 **Pause and resume** (a tag on 5 to 10 photos): Pause, then close the card and open Edit tag again: it shows the paused run with Resume. Resume finishes it. Undo all puts them all back.
- [x] C9 After a change, the Tags list is out of date until **Library data, Update now**. The finished screen says so.
- [ ] (not separately reported) C10 A photo that has someone else's tags on it, or would pass 75 tags, is left alone, and the finished screen says how many.
- [ ] (not separately reported) C11 Revoke editing access (Settings), then open **Edit tag…**: it asks to turn editing on again.

- [x] C12 **A limit on your own key.** With your own key in use, open Discover, People, and a person's Photos. It says Flickr only lets your own key search your own photos and tells you to switch back to the built-in key, instead of showing Flickr's raw message. (Other people's photos cannot load while your own key is in use. That is Flickr's limit, and a fix is planned for 3.18.)

- [x] C13 **Sentence tags (#320).** Health Check, Tags: a new check **Sentence tags** sits in the group with Run-ons. Open it: the "40 Bond Street is a luxury condominium..." tag is there marked Very likely, with the other pasted-caption tags (about 137 in the library, most Possible or Very likely). Ordinary long names such as place names are not listed.
- [x] C14 **The Marked fine popup (#319).** On any check, click **This one is fine**: the popup names the tag (long names are cut with "..."). Pick a reason: it says Saved for that tag, with the reason.

- [x] C15 **Sort by how sure.** Health Check, Tags, open Possible typos (or Run-ons, Names stuck together): the Sort box now offers **Most sure first** (the old Suggested order) and **Least sure first**. Least sure first lists the Possible rows first. On a check where every row is equally sure (Numbers only, Generic tags), the box still says Suggested order.

- [x] C16 **A replaced tag is un-ticked.** Tick two or three test tags, press **Edit tag…**, and change them all to one new tag. Run it, close the card, then **Library data, Update now**. The old tags are gone from the list and from the selection bar; tick the new tag and press **Edit tag…**: the Replace box holds only that tag.

- [x] C17 **The Copy menu stays inside the photo panel.** Open any photo in Discover so the details panel is narrow, then press **Copy**. Both choices (Attribution, All metadata) are fully readable, not cut off on either side. Moving the pointer over a choice tints it, so you can see what you are about to pick. (Check one more menu elsewhere, such as **More** on the Photostream, still opens and tints the same way.)

- [ ] C18 **Review fixes.** (a) **Discard:** use a tag on a few photos, start a change, press Pause right away. If nothing has changed yet, the card offers **Discard** beside Resume; Discard takes you back to the choice. A paused run that has changed photos shows Undo all, not Discard. (b) **Marked fine:** the "Saved for..." line stays up about three and a half seconds, and a note you type ending in a full stop shows only one. (c) **Menus:** the Copy menu and a **More** menu still open inside their panel. (d) **Tag selection:** tick many tags and press Update now: the screen stays responsive.

## Not part of this version (3.18)

The tag menu on every tag, and Edit tag from Health Check, come next. They will change existing controls, so each will start with a short list of what moved.
