# UAT 3.16 (Your own key and sign-in)

How to run it: install the build (the .dmg path is at the end of the release message) or run `npm run dev` and restart it once, because the key, sign-in and App health changes are in the main process. You need a second Flickr key for the first block: create an app for non-commercial use at Flickr's app page and copy its key and secret. Tick each line and send everything in one batch.

Editing tags is not part of this version. There is no Editing row in Settings; that arrives in 3.17.

## Your own key (#124)

- [ ] A1 **Section.** Settings, General, **Flickr access**: "Flickr limit: Shared with everyone who uses FlickrFetch", a button "Use a key of your own…", and two short lines of explanation.
- [ ] A2 **Wrong key.** Paste a made-up key and secret, press "Check the key and switch": a plain message appears under the form, and nothing changes.
- [ ] A3 **The app's own key.** Paste the key FlickrFetch already uses (ends in the last four shown in App health): "This is the key FlickrFetch already uses. Paste the key of an app you made on Flickr."
- [ ] A4 **Switching.** Paste your own key and secret. You land on the sign-in page, which says "Signing in with your own Flickr key (ends …)". Sign in. Settings now shows "Yours alone (your key ends …)".
- [ ] A5 **Back.** On the sign-in page (not signed in), "Use the shared key instead" signs you out cleanly and the note disappears. "Go back to the shared key" in Settings does the same from inside.
- [ ] A6 **Back button.** On the "Almost there" step of the sign-in page, Back returns to the first screen.

## A sign-in Flickr takes back (#316)

- [ ] B1 With the sign-in made, remove FlickrFetch from your Flickr apps list ([Flickr's apps page](https://www.flickr.com/services/auth/list.gne)), then click anywhere that loads from Flickr (Albums): you are taken to the sign-in page with "Flickr took back FlickrFetch's sign-in…", not "Invalid auth token".
- [ ] B2 Quit and reopen an app whose sign-in was taken back: it opens on the sign-in page with the same note.
- [ ] B3 The installed app and `npm run dev` keep their data in the same folder (`~/Library/Application Support/flickr-fetch`), so they share the key and the sign-in. Switch the key in one: the other, once restarted, is on the same key and needs the same sign-in.

## App health (owner only, #314)

- [ ] C1 Profile menu: **App health** shows for your account. The request counts, the key in use, "Check with Flickr" and the version are there. Settings no longer shows a request count.
- [ ] C2 Check with Flickr says "Flickr accepts this sign-in (permission: read)…" while signed in.

## Tag boxes (#315)

- [ ] D1 **Photostream.** Filters, Tags: type `paris` then Return (a chip). Type `new york` then Return: one chip "new york". The chip's × and Backspace on an empty box remove chips. The photos update as you go.
- [ ] D2 **Paste.** Paste `paris, london, rome` into the box: three chips. Paste `a b c` (no commas): three chips. Paste `"new york" paris`: two.
- [ ] D3 **Same tag twice.** Add `New York`, then `newyork`: one chip and a note that they are the same tag.
- [ ] D4 **The other four.** Albums (inside an album), Map, Discover people and Discover groups use the same box. On the Map, removing a chip re-runs the filter.
- [ ] D5 **Tags screen.** "View photos" on the Tags tab fills the Photostream's box with chips.

## Smaller things

- [ ] E1 **Copy menu.** A photo's side panel has one **Copy** button with Attribution (Creative Commons photos only) and All metadata; "Copied" shows afterward.
- [ ] E2 **Year box.** In a date filter, type a year of more than four digits: it stops at four. Check one on the Photostream and one in History.
