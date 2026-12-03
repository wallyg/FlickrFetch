# UAT 3.19 (Editing Key)

How to run it: **quit the installed FlickrFetch first**, then run `npm run dev`. The dev app and the installed app share one data folder, and 3.19 changes how sign-ins are kept, so the older installed copy would find itself signed out. Everything below that writes to Flickr uses **a tag on one or two photos**, and can be undone from the card.

What changed in one line: viewing, downloading and Discover always use FlickrFetch's shared key. Your own key, and a second Flickr sign-in that allows changes, are used only to save tag edits.

## The first launch after updating (you have your own key saved)

- [x] A1 The app opens on the **sign-in page**, with a note: "FlickrFetch now uses its shared key for viewing, so sign in once more. Your own key and your sign-in for editing are kept for editing tags."
- [x] A2 Sign in as usual. It opens on your photos, and the note is gone. Quit and reopen: no second sign-in, no note.
- [x] A3 **Settings, General, Flickr access** shows: **Viewing: Uses FlickrFetch's shared key**, then **Editing: On**, then directly under it **Your key: Saved (ends xxxx), used for editing only**, then the "Good to know" note last (reordered after your review). There is no "shared or yours alone" row, no "Use a key of your own…" and no "Go back to the shared key".

## Viewing never uses your key

- [x] B1 **Discover** works with editing on and your own key saved: open Discover, People, and a person's Photos. Their photos load. (In 3.17 and 3.18 this showed a notice about Flickr's limit.)
- [x] B2 **App health** (profile menu): two groups. **Viewing**: Key: the shared key built into the app; Sign-in: **Check with Flickr**, which says Flickr accepts this sign-in. **Editing**: Key: your own key (ends xxxx); Sign-in: On: FlickrFetch can change your tags. (Regrouped after your review: look at it again.)

## Editing still works

- [x] C1 On the Tags screen, use **Edit tag…** on a tag that sits on one or two photos, and run it. It changes and Undo all puts it back, as in 3.17.
- [x] C2 **Sign out and sign in again** (profile menu). Open Settings, Flickr access: **Editing is still On** (the same Flickr account keeps its editing sign-in).

## Setting up and taking away (these use your Flickr account; each can be done again)

- [x] D1 **Revoke editing access…**: it says your key stays saved and your sign-in for viewing is not affected. Press **Revoke editing access**: Editing says **Off**. You are still signed in, and Discover still works.
- [x] D2 Press **Edit tag…** on the Tags screen: the card opens on the setup steps. Step 1 shows your key as saved; step 2 is "Sign in again, allowing changes".
- [x] D3 **Turn on editing…** (Settings): Open Flickr, allow changes, type the code, Finish. Editing says **On** and you were never signed out.
- [x] D4 **Forget my key…** asks first; confirm: Your key says **None**, Editing says **Off**, and you are still signed in. **Add your key…** takes the key and secret again with **Check and save the key**, and no sign-out. (Saving a different key turns editing off until you allow changes again.)

- (replaced by the F section) D5 **New setup wording.** The key steps read the same in Settings and in the Edit tag card. To see step 2: Revoke editing access, then Turn on editing. To see step 1 too: Forget my key first (have your Key and Secret ready). Step 1 is **Get your own Flickr key** with a **Get a key from Flickr** button and **Save key**; step 2 is **Allow FlickrFetch to change your tags** with Open Flickr, Code and Finish. Say whether Flickr's own page matches what step 1 asks.

## Simpler editing setup (replaces the D steps' wording)

- [x] F1 **Editing on.** Settings, Flickr access: **Editing: On: FlickrFetch can change your tags**, button **Turn off editing**, and under it "Uses your key ending xxxx · **Remove key**". There is no separate "Your key" row.
- [x] F2 **Turn off.** Press **Turn off editing**: no question. Editing says **Off**, a line says your key is kept and links to Flickr's list of apps, and the button is **Turn on editing**. You stay signed in.
- [x] F3 **Turn on again.** Press **Turn on editing**: only the "Allow FlickrFetch to change your tags" step. Open Flickr, allow, type the code, Finish. On.
- [x] F4 **Remove key.** Press **Remove key**: it asks first. Confirm: Editing is **Off**, the button is **Set up editing…**, and it opens both steps. Add your key back (have your Key and Secret ready) and finish.
- [x] F5 **Edit tag card** with editing off still shows its steps, and Editing is on says you can turn it off in Settings.

- [x] F6 (passes after the review fixes, with a real Edit tag and Undo all) **What next.** Turn off editing, then press **Turn on editing**: a boxed panel headed **Turn on editing** says one approval is left, with three numbered steps. Press **Open Flickr**: a line says to paste the code, and the cursor is in the Code box. Finish: Editing is On and a line says to use Edit tag… on any tag. (Setting up with no key shows **Set up editing**, Step 1 of 2 and Step 2 of 2.)

## Without a key of your own (a second account, or anyone you share the app with)

- [ ] (not tested with a second account; the no-key state was seen in F4) E1 Someone who never saved a key can sign in, view, download and use Discover. Edit tag… leads to the setup steps, starting with "Add your own Flickr key", and says they stay signed in.

## Fixes from the 3.18 code review (check in dev before the release)

- [x] G1 **Two viewers.** On This Day, open a photo, click one of its tags: a second viewer opens. The right arrow moves only the top one. Escape closes only the top one, and you are back on the first photo, still in place.
- [x] G2 **A comma stays in one tag.** Health Check, Typed more than one way (search for a tag with a comma, if you have one), or type a comma into the box of a "Use this spelling" row, then Edit tag…: the with box holds one tag, comma and all. On Run-ons or Names stuck together it still splits into several. Press Cancel.
- [ ] G3 (optional) **A big tag in a pop-over viewer.** Click a very common tag in an On This Day viewer: the count shows there is more, and going past the last loaded photo loads the next page.

## Not part of this version

Editing several tags at once (ticking findings and running them together) is its own sprint, after a mock-up.
