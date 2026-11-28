# v3.16: release notes

Title for the GitHub release: **v3.16 — Your own Flickr limit, and a sign-in that tells you what happened**

---

FlickrFetch 3.16 lets you use a Flickr key of your own, makes a sign-in that Flickr takes back obvious instead of confusing, and gives every tag filter the same tag box.

**Your own Flickr limit**
- Settings has a Flickr access section. Everyone starts on the key built into the app, shared by everyone who uses it; Flickr counts requests per key. A key of your own, free and about two minutes to set up, gives you a limit that is yours alone.
- FlickrFetch checks the key with Flickr before switching, and says plainly if you paste the key the app already uses. The key is kept encrypted by the macOS keychain.
- A sign-in belongs to the key that made it, so switching signs you out. The sign-in page says which key it is using, links back to the shared key, and has a Back button on the code step.

**A sign-in Flickr takes back**
- If the app is removed on Flickr, or another sign-in replaces yours, FlickrFetch signs you out and says so, instead of showing "Invalid auth token" on screen after screen.

**One tag box everywhere**
- The Photostream, Albums, Map and both Discover filters use the same box: Return, Tab or a comma makes a chip, a pasted list becomes chips, and a space inside a typed tag stays in it. Two tags that are the same on Flickr are added once, and the box says so.

**Smaller things**
- The photo viewer's Copy attribution and Copy all metadata are one Copy menu.
- The year in a date filter stops at four digits.
- An App health screen for the app's owner, with the request counts moved out of Settings.

**Honest limits**
- The app is not yet signed with an Apple Developer ID, so macOS may ask you to open it once from System Settings, Privacy & Security.
- macOS asks for your Mac password about the keychain the first time you open an updated copy. Choose Always Allow.
- Flickr takes back one app's sign-in when another app of yours signs in (for example a copy using a different key). Use the same key in every copy you run.
- Editing tags on Flickr is not in this version. It is planned for 3.17.

**Installing**
Open the .dmg and drag FlickrFetch onto Applications, replacing the old copy. Your sign-in and settings carry over, and you stay on the shared key until you choose your own.
