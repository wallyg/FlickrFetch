export interface Release {
  version: string
  date: string
  highlights: string[]
  milestone?: string  // for X.0 releases: one-sentence headline shown instead of bullets
}

const changelog: Release[] = [
  {
    version: '3.50',
    date: 'January 2027',
    highlights: [
      'Library updates and Rebuild keep your list safe — if Flickr leaves out some photos, albums or collections, FlickrFetch asks again or leaves your list as it was. Before, Rebuild could take photos off your list that are still on Flickr',
      'Follower counts are hidden for now — Discover › People no longer shows who follows you back, or who you don\'t follow back. Those counts came from reading a page on flickr.com, and we\'re checking with Flickr whether an app may do that. The people you follow are still there',
      'Discover follows Flickr\'s download setting — if Flickr doesn\'t allow downloading someone else\'s photo, its page says so. When you download several photos, those are left out, and FlickrFetch says how many. Your own photos aren\'t affected',
      'With Download size set to Original in Settings, photos you save from Discover come at the largest size Flickr allows (often the original size, sometimes a little smaller), and your own still download at full size',
      'Some lists in Health Check › Tags take longer to count — lists such as Odd characters now check one photo every 3 seconds, to leave room in the hourly limit that all FlickrFetch users share. Editing tags and titles is as fast as before',
      'About names every service the app connects to — it left out OpenStreetMap, which is used only if you turn on the street map. OpenStreetMap can tell where you\'re looking, sometimes to within a block',
      'A smaller app — files FlickrFetch never used are gone'
    ]
  },
  {
    version: '3.49',
    date: 'December 2026',
    highlights: [
      'Sort your albums — a new menu on Albums, and inside a collection, sorts by title, number of photos or newest. It changes only the list on your screen, never the order on Flickr, and FlickrFetch remembers your choice',
      'Search inside a collection — a collection\'s page now has a search box, says how many albums it holds, and shows how many photos are in each',
      'Search albums and collections without typing accents — "cafe" finds "Café"',
      'Sorting an album sorts all of it — before, only the photos loaded so far were sorted, so "newest" could start in the wrong place. Now the rest of the album loads first',
      'See what\'s flagged in an album — press the link beside the photo count on an album\'s page. Health Check opens with only that album\'s photos, and "Back to" at the top returns you to the album',
      'Album names to tidy — a new check in Health Check › Albums finds likely typos in your album names, and spaces at the start or end. You fix the name on Flickr',
      'Send filtered photos to Flickr\'s organizer — filter an album, press ⋯ at the top of its page, then press the first line, such as "Open 42 shown in Flickr\'s organizer"',
      'The Empty albums check is now off unless you turn it on — if you\'ve changed its setting before, yours stays. To turn it on, go to Settings › Health Check › Tune checks',
      'Fixed — Next and Previous on a photo from an album now follow the order and filters on screen',
      'Fixed — if your albums don\'t all load, Albums keeps the ones it has, says so, and gives you a Try again button',
      'Fixed — if Flickr sends only part of your album list during an update, FlickrFetch no longer removes the missing albums, or choices you made about them such as This one is fine. It says so, and you can update again',
      'Fixed — in Rows view, you return to the same spot in your photos after you close a photo or come back from another screen',
      'Fixed — on a filtered album, the download button waits until every match is found, so none are left out',
      'Faster — on a large library, the first time you open Health Check after starting FlickrFetch, the app pauses for less than half as long as before'
    ]
  },
  {
    version: '3.48',
    date: 'December 2026',
    highlights: [
      'Photos with the same problem are on one row — May not fit its album now puts them together, such as 12 photos in one album that were all taken far away. Each row says why, and which album is a better fit if there is one. Your place in the list stays when you mark something',
      'The buttons act on the photos you check — press Show the photos and uncheck any you want to leave out. Open in Flickr\'s organizer, Add to plan and These are fine then use only the checked photos',
      'These don\'t belong — on May be missing from an album, you can turn down only the photos that don\'t belong. Before, the whole album was marked fine, so it never suggested anything again. Albums you marked fine before can now suggest new photos',
      'Finds batches of photos in the wrong place — a group of photos far from the rest of an album used to go unnoticed when they were all together. May not fit its album and the album map now show them, so you may see more photos there',
      'Fewer false alarms for nearby albums — when two albums cover areas that overlap, a photo is flagged only if its own title names the other place',
      'Albums in a series are judged the same way — if most of your "New York: …" albums go by place, the others do too. A choice you made yourself never changes. To change one, press Change under a row\'s photos, or go to Settings › Album Checks. "Anything (leave alone)" is now called "Don\'t check"',
      'See one album\'s problems — Health Check › Photos › Summary shows albums that stand out, and you can find any other album there. Every photo check then shows only that album, until you press × beside its name',
      'Counts are in photos — May not fit its album and May be missing from an album count each photo once, everywhere',
      'Your plan says what to do — each line for an album is a step, such as "Move 12 photos from one album to another", and opens those photos in Flickr\'s organizer',
      'Find an album without its accents — typing "cafe" finds "Café". In the album box on Map, On This Day and Timeline, you can also use the arrow keys and Return',
      'Fixed — backups could include where some photos were taken, even with "Include where my photos were taken" turned off. This affected photos Health Check had flagged. Backups you saved before this version may still show those places. Before sharing one, save a new backup with that option off, and share the new one instead'
    ]
  },
  {
    version: '3.47',
    date: 'December 2026',
    highlights: [
      'Select everything your search finds — on the Photostream, search or use Filters, press Select photos, then Select all. It takes every match, including the ones further down that haven\'t loaded yet. Before, it took only the photos on screen. You can add a tag to, or remove one from, up to 5,000 photos at once. Downloads have no limit',
      'Pick photos from several searches — the search, Tags and Filters stay on screen while you select, in albums too. Photos you picked yourself stay selected when you search for something else, and the bar says how many aren\'t shown. After Select all, changing the search clears the selection',
      'A shorter bar while you select — it\'s one line, with the number of selected photos at the start. In a narrow window, the buttons that don\'t fit are under ⋯',
      'Refresh updates your library list too — on the Photostream, Albums and Collections, Refresh now also updates FlickrFetch\'s own list of your Flickr photos, so Health Check and Tags are up to date. The Photostream keeps your search, filters and place',
      'Press ⌘R to refresh from any screen — it\'s also in the menu bar, under View › Refresh. A small sign at the top of the window shows the update. You can keep working while it runs',
      'Add a tag shows how long it takes — before you add a tag to many photos, you see about how long it will take, and how many of the photos aren\'t shown on screen',
      'Fixed — the Last 7 days and Last 30 days filters could be a day off in the evening. Inside an album, photos uploaded in the evening could show under the next day',
      'Fixed — when you opened a photo from a search and kept pressing Next, FlickrFetch went on to photos that weren\'t in your search',
      'Fixed — closing a photo you found with Photo ID… no longer leaves the Photostream empty, and pressing Return in Photo ID… no longer closes the photo as it opens',
      'Fixed — the On This Day card no longer covers the last photos or buttons in a list. On the Photostream and in albums, it stays away while you select photos',
      'Fixed — a new search or sort order starts at its first photos, not partway down',
      'Fixed — the daily library update no longer gets put off on days when you edit tags or titles'
    ]
  },
  {
    version: '3.46',
    date: 'December 2026',
    highlights: [
      'Overwrite replaces only the same photo — if two photos have the same title, downloading one no longer replaces the other. The new one gets a number in its name. A smaller copy never replaces a larger one you already have. To choose what happens, go to Settings › Downloads › If file already exists',
      'Skip no longer misses photos — a different photo that happens to have the same name is now saved with a number instead of being skipped',
      'Closing the save box no longer loses your ZIP — FlickrFetch asks whether to choose a place for it or discard the photos. Photos in a ZIP count as downloaded only once the ZIP is saved',
      'See when a download fails — if a download can\'t start, or stops partway, the bar at the bottom of the window says why and has a Try again button. For your own photos, History keeps the reason too. Before, some downloads failed without a word',
      'Try again gets the photos that failed — they go to the same folder, at the same size, with the same choices as the first time. For a ZIP, they go in a second ZIP, and the first stays as it is',
      'Quit asks first — if photos are still downloading when you quit, FlickrFetch tells you how many are done and what stops. Pressing Return keeps the app open'
    ]
  },
  {
    version: '3.45',
    date: 'December 2026',
    highlights: [
      'Fix several accented tags at once — in Health Check › Tags, open Accented tags missing a plain spelling or Plain tags missing an accented spelling, check the boxes of the tags you want, and press the Fix button at the bottom. You see every tag with its new spelling first, and can change or uncheck any. Your tags stay as they are, and the new ones are added beside them',
      'History shows what you changed on Flickr — it opens on a new tab, Changes on Flickr, with the titles, descriptions and tags you changed in FlickrFetch, newest first. Find a change by typing a tag or a title. Each has Undo, or says why it can\'t be undone. Your downloads are in the second tab',
      'Recent changes… — this link opens History. It\'s above every tag list in Health Check, and above Misspelled title and Spacing and punctuation in title. It replaces Recent title fixes… and the Last edit line on the Tags screen',
      'Undo does as much as it can — photos and titles you\'ve changed since are left alone, and the rest go back. Before, one later change could stop the Undo of a whole edit. If an edit only added tags, Undo takes those off and leaves your other tags as they are',
      'See the photos an edit left alone — when an edit skips some photos, See details has a button that opens them in FlickrFetch, one after another, each with the reason above it. For titles, press See which',
      'Better accent suggestions — Plain tags missing an accented spelling now finds more of the accents a name should have. It used to add one and miss the others, so you got Café Quebec instead of Café Québec',
      'Fixed — if Flickr refuses three changes in a row, the edit now pauses and gives Flickr\'s reason. Before, it said your internet connection was the problem'
    ]
  },
  {
    version: '3.44',
    date: 'December 2026',
    highlights: [
      'One queue for all your edits — fixes to titles and edits to tags now wait in one queue, and each one starts by itself when the one before it is done. You no longer have to wait for one to finish before you start the next: press Fix or Change and it takes its turn. On the lists in Health Check, a row says Queued until then',
      'One button at the top of the window — it says what\'s going on and how many edits are queued. Press it to see them all in one box: how far along the current edit is, what\'s next, and what\'s finished. The two separate buttons, one for titles and one for tags, are gone',
      'Undo any finished edit — each finished edit in the box has its own Undo… button, even while other edits wait. The Undo goes next. Before, a tag edit lost its Undo when the next one finished',
      'Take back a Remove — if you take an edit out of the queue by mistake, press Undo on its row within a few seconds and it keeps its place',
      'Pause and Stop — Pause holds everything in the queue until you press Resume. Stop this edit ends only the current one, going or paused: what\'s done stays done, and the next edit starts',
      'Quitting pauses the queue — if you close FlickrFetch while edits are waiting, they\'re still there when you open it again. They start when you press Resume',
      'Fixed — if your internet connection drops while tags are being changed, the queue now pauses after three photos in a row can\'t be reached. Before, it went on through every edit in the queue without changing anything'
    ]
  },
  {
    version: '3.43',
    date: 'December 2026',
    highlights: [
      'Type the right spelling — in Health Check › Photos › Misspelled title, press Fix it in… on a row. The new Change it to box holds the spelling FlickrFetch suggests, and you can type a different one, or two words if a space was missed. Every new title is shown before you start. When two spellings are likely, there\'s a button for each. If the word isn\'t in your titles, your tags or your Mac\'s dictionary, you\'re told to check it first',
      'Previous and Next while you edit — the Edit title… and Add tags… cards now have Previous and Next at the top when you open them from a Health Check list, so you can look around without saving, or go back to one you just saved. They replace Skip. If you\'ve typed something that isn\'t saved, the card asks first. Command-[ and Command-] work too',
      'No freeze after a save — Health Check used to stop for several seconds after each change, while it checked your whole library again. It now does that in the background. The list on screen stays as it was until the new one is ready, a few seconds later',
      'One progress box for titles and tags — fixing many titles and editing a tag on many photos now show the same box, with Pause, Stop and the time left. It says that you can close it and the work goes on, and where to press to see it again',
      'Recent title fixes… — this link above Misspelled title and Spacing and punctuation in title opens a list of the titles you fixed together, with Undo all for each group. It replaces the green line and the Undo earlier title fixes… link',
      'Easier to check before you fix — when every title needs the same kind of fix, the Check the changes box lists them all at once, with nothing to open',
      'Check titles while another edit runs — in Health Check › Photos, you can now press Fix it in all… or Fix all… while other titles or tags are being changed. A box opens where you can check every title, and its Fix button turns on when the other edit finishes. When several titles share a misspelling, Fix it in all… is now blue, so it\'s easier to spot',
      'Undo asks first for tags too — undoing a tag edit on several photos now asks before it puts the old tags back, as it does for titles. Right after an edit to one photo, it\'s still one press',
      'Lists open at the top — when you pick another list in Health Check, or change its filter or sort, you start at the first row. If you leave Health Check and come back to the same list, it still keeps your place'
    ]
  },
  {
    version: '3.42',
    date: 'December 2026',
    highlights: [
      'New list: Spacing and punctuation in title — in Health Check › Photos, finds titles with extra spaces, an empty part between commas, curly quotes or invisible characters. It replaces the list Curly quotes or apostrophes in title. Press Fix all… to fix the whole list, up to 1,000 titles at a time, or select some and press the Fix button at the bottom. You see every change first and can uncheck any title. It runs in the background, one title about every 4 seconds, with Pause and Undo all. If you change a title yourself before its turn, it\'s left alone',
      'New list: File number at the end of a title — finds titles that end in a camera\'s file number, like Water Wheel_8020. Press Edit title… and the number is already taken out, or press This one is fine if it belongs there',
      'Misspelled title finds more — it now also finds a wrong word repeated in up to 40 titles, when the right word is in many more of them. The Edit title… card shows why it suggests a change. When two spellings are likely, it offers both and lets you pick',
      'Fix one misspelling in every title that has it — in Health Check › Photos, open Misspelled title and press the Fix it in… button on a row. It shows when two or more titles have the same misspelling, or start with the same misspelled place. To fix only some, select them and press the Fix button at the bottom. You see every title first and can uncheck any. Only the misspelled word changes, and Undo all puts the old titles back',
      'Spellings you said are fine — in Settings › Health Check › Tune checks, Misspelled title now lists them all, with how many titles use each. Press Remove to have the list check that word again',
      'The Edit title… card is shorter and safer — the new title is in the box, and the old one is right under it with what changes marked. Closing it, or pressing Skip or This one is fine, asks first if you\'ve typed something. One save now makes every fix FlickrFetch is sure of. A less certain one isn\'t filled in until you press Use this fix',
      'Far from the place its title names — each row now has Edit title…, for when the title is wrong and the location is right. Distances are in miles',
      'Selecting photos — in the Photostream and albums, pressing Esc now clears what you\'ve selected first. Press it again to leave. With nothing selected, the button to leave says Cancel instead of Done',
      'Remove a tag from some photos — the list of tags now has a search box that finds any tag on the photos you selected, not only the first 200. You can sort it A to Z or by most photos',
      'No title, or a camera-file title finds more — it now also lists titles that are only a camera\'s short code and a number, like AB1_0123',
      'Fixed — undoing a stopped tag edit no longer removes a tag you added by hand. Fixing a tag\'s spelling while adding another tag no longer changes how the photo\'s other tags are written, even ones with curly quotes or long dashes'
    ]
  },
  {
    version: '3.41',
    date: 'December 2026',
    highlights: [
      'Tags other people added — anyone on Flickr can add tags to your public photos if your Flickr settings allow it. Open one of your photos, and any tags other people added now sit on their own line under yours, with who added them. To remove one, point at it, press the arrow that appears and choose Remove. Your other photos with that tag keep it. Changed your mind? Press Put back as my tag: it comes back as your own tag, because Flickr can\'t put it back under the other person\'s name',
      'Adding a tag and keeping the old one — edits like Put both on every photo now leave the photo\'s other tags alone. Before, an older tag could sometimes be split in two',
      'Fixed — if changing a tag\'s spelling leaves a photo without the tag, the edit now pauses and tells you which tag is missing. Press Resume to finish it',
      'Next and Previous are faster — on a photo\'s page, the next photo loads while you look at this one, so it shows right away. The photo you just left no longer flashes up first',
      'Photos you\'ve fixed now leave every Health Check list the same way — after you fix a title, a description or missing tags, the photo stays in the list, marked as saved, until the next library update. Then it goes away, as already happened on the tag, album and duplicate lists. To undo a title or description after that, open the photo\'s page',
      'Fixed — in Health Check › Tags, you can now fix a tag\'s spelling and add another tag in one edit, like changing "BRooklyn" to "Brooklyn" and adding "NYC". Before, the new tag was added but the spelling stayed wrong. If you tried this before, check that tag and fix its spelling again'
    ]
  },
  {
    version: '3.40',
    date: 'December 2026',
    highlights: [
      'New list: Names broken into pieces — in Health Check › Tags, finds names that ended up as separate tags, like "Orange" and "County" instead of "Orange County". Each row shows the broken tags, the tags you likely meant and its photos. On a row, open its photos in Flickr\'s organizer, remove the broken tags and add the right ones (Copy puts the right ones on your clipboard, with quotation marks). Fixed photos leave the list after your library\'s next update',
      'Two ways to edit a tag — Edit in FlickrFetch… and Edit on Flickr… are now side by side on the Tags screen, on a photo\'s page and in Health Check. Edit in FlickrFetch… works through your photos for you, and you can undo it. Edit on Flickr… copies the name you type and opens Flickr\'s page in your browser, where you paste it and press Save. Flickr then renames the tag on your photos. Changing only the capitals works too. FlickrFetch shows the change after your library\'s next update. You can\'t undo a change made on Flickr. Opening its page also ends Undo for tag edits you made in FlickrFetch. Edit on Flickr… is grayed out for tags it can\'t change safely, including any on more than 3,000 photos',
      'No more counting by hand — Odd characters, Two capitals at the start, One-word tags ending in \'s and Lookalike characters now count their photos by themselves after each library update, so the Count buttons are gone. The shortest count goes first. Counting waits while you edit tags or download, and picks up where it left off. Changing a tag in FlickrFetch no longer starts a recount of its photos',
      'Odd characters finds more — in Health Check › Tags, the Odd characters list now also finds a stray \' at the end or in the middle of a tag, like Tower\' or Main Street\' Station. Open the list to review them. Normal apostrophes, like the ones in Joe\'s, Sailors\' Memorial and Rockin\', aren\'t listed',
      'Fixed — on Names you usually write another way, opening a row\'s photos shows only the photos that row counts. Typed more than one way shows up to six spellings on a row and now says how many more there are. The back-to-top arrow no longer covers Hide for today on the On This Day card'
    ]
  },
  {
    version: '3.39',
    date: 'December 2026',
    highlights: [
      'Add a tag — in Health Check › Tags › Photos missing a tag, press a row\'s Add button (it names the tag and count, like Add "Brooklyn" to 12 photos…) to see the photos first. Uncheck any that shouldn\'t get the tag, then press Add and FlickrFetch adds it for you. Their other tags stay as they are. To take it off again, press Edit tag… on the Tags screen, then Undo this edit. To use Flickr\'s organizer instead, press Open on the row. On your Photostream or in an album, press Select photos, pick photos, then press Add a tag to 5 photos… A tag typed in quotes, the way Flickr\'s own tag box takes it, is fine',
      'Add tags to untagged photos — on Health Check › Photos › No tags, press Add tags… to go down the whole list one photo at a time; the heading counts every photo on it. Each photo is shown large, with the tags of the photos taken just before and after as buttons you can press to add. Save and next (or ⌘Return) saves and opens the next photo; Skip moves on without saving',
      'Better tag suggestions — Photos missing a tag now reads titles like "New York - Hell\'s Kitchen: Pier 84". If most of your photos with titles starting "New York - Hell\'s Kitchen" are tagged Hell\'s Kitchen, the ones without that tag are listed as missing it, even with no other clue. Accents and punctuation don\'t matter. A title that starts with one of your tags also counts as a clue',
      'New list: Names you usually write another way — in Health Check › Tags, two ways of writing one name that Flickr keeps as separate tags, like Theatre and Theater, St. and Saint, & and "and", or Historical and Historic. Each row fills in the way you write it on more photos, beside Use this tag; press Edit tag… to switch. To keep both, press Put both on every photo… (also on Singular and plural): it adds both tags to every photo that has either one. You see the counts first, then it runs as two queued edits. On the Tags screen, a tag on this list has Fix in Health Check in its menu',
      'Edit tag and Remove — when some photos already have the new tag, Edit tag\'s preview says so: those photos only lose the old one. On the Tags screen, open a tag\'s menu and choose Remove this tag from some photos… to see that tag\'s photos, ready to select. Pick the ones that shouldn\'t have it, then press Remove',
      'May not be meant to be public — also lists public photos in an album where almost every photo is private, and names the album. If they\'re meant to be public, press the row\'s button (like Public photos in "Beach Trip" are fine) to clear them all at once. To undo that choice, go to Tune checks',
      'Health Check — lists keep your place: go from Summary back to Lists on Photos, Albums, Tags or Backup and you\'re where you left off. After you press Count odd spellings, Odd characters, Two capitals at the start and One-word tags ending in \'s each show only their own count. After counting, a note says how many rows left the list and how many still have photos to fix. On Two capitals at the start, the two capitals are highlighted ("RIte"). A garbled tag like "Ãle-de-France" is found in Odd characters, with Île-de-France as its fix',
      'Edit queue — if you press Change for the edit that\'s already running, Edit tag tells you instead of adding it again. If you quit while an edit runs, FlickrFetch finishes the photo it\'s on and pauses; press Resume on the Tag edits screen to continue. If you quit during an Undo, press Undo this edit on the Tag edits screen to finish putting tags back. A queued edit that couldn\'t start says why, and one held up by a paused edit says so. In Health Check, a row whose edit is waiting shows Queued',
      'Fixed — the Tags screen no longer shows a tag with a stray quote mark (Church” instead of Church). A row leaves Two capitals at the start once no photo uses its spelling anymore. The opened Tags box in the photo toolbar no longer covers its label'
    ]
  },
  {
    version: '3.38',
    date: 'December 2026',
    highlights: [
      'Edit queue — while one tag edit runs, you can set up the next: press Change as usual, and it joins the queue and starts by itself when the one before it finishes. If that edit is already in the queue, Edit tag says so instead of adding it twice. Press Remove on any queued edit you change your mind about. Queued edits stay in the queue if you quit FlickrFetch, and FlickrFetch asks before quitting while an edit runs',
      'Tag edits — while an edit runs, a button in the top bar on every screen shows how far along it is, like "Editing tags · 3 of 173 photos". Press it to see Pause or Resume and Stop under the progress bar, the queue, and a one-line summary of each finished edit that points out anything to check. The screen no longer jumps around as each edit finishes',
      'Undo your last edit later — press Edit tag… on the Tags screen to see your last edit and Undo this edit. It\'s there until your next edit finishes, even after you quit FlickrFetch. Undo asks once before it puts the tags back',
      'Change and next — in Health Check\'s tag lists, Change and next (Delete and next for a delete) makes the change and opens the next row right away, like Save and next on titles. Skip moves on without changing anything',
      'One photo\'s tags — in the photo viewer, press Edit beside Tags to add, remove or retype any of the photo\'s tags, then press Save tags to save all your changes at once',
      'Photos with other people\'s tags — tags other Flickr members added to your photos no longer stop an edit. In Edit tag, Undo and the photo viewer, FlickrFetch changes just your own tag on those photos and leaves theirs as they are',
      'Remove a tag from some photos — on your Photostream or in an album, filter by one tag, press Select photos and pick the photos, then press the Remove button, which names the tag and how many photos. Only those photos lose the tag; the rest keep it. With no tag filter, you choose from the tags the photos have',
      'Separate tag — on the Tags screen and in the photo viewer, a Separate tag label marks a tag that Flickr keeps apart from another of your tags because of a curly apostrophe, a long dash or a hidden character. The odd character is highlighted, and the tag\'s menu has Fix in Health Check',
      'Tags screen — many more tags show as you typed them ("New York"), not as Flickr stores them ("newyork"). The photo count for the tags you pick no longer flashes an old number after a change. Open in FlickrFetch still works when your library list may be out of date: it asks Flickr instead. The list stays put while your library list updates',
      'Lookalike characters — to clear out spellings no photo uses anymore, press Check photos above the list. Rows with no photos left are removed. A row also goes away by itself after you edit its tag and none of its photos still use that spelling',
      'Fixed — Greek tags with a circumflex (ῆ) open with all their photos in Edit tag. A finished edit no longer leaves photos marked pending in History. Edit tag warns you when the change could split another tag on the same photos in two, because Flickr still has that tag under an old spelling. Count odd spellings now covers One-word tags ending in \'s. On the Tags summary, a check whose tags are all in your plan opens them under In plan, not on a list that says there\'s nothing left to review'
    ]
  },
  {
    version: '3.37',
    date: 'December 2026',
    highlights: [
      'Search — the search box now looks at titles only. To search descriptions too, choose Title or description in the menu beside the search box. On your own Photostream it finds every match at once, from your library list',
      'Rebuild once — after installing, rebuild your library list once so Title or description can search every description: in Health Check, press Library, then choose Rebuild from scratch. Nothing on Flickr changes',
      'Photo toolbar — two lines: how you see your photos on the first, and Filters, search and tags on the second. A tag you type filters the list once you press Return or type a comma. When your tags don\'t all fit, "+3" says how many more there are; press it to see them all. ⌘F or Edit › Find… goes to the search box. On a single photo it finds words on the page, like a browser',
      'Your plan — the Plan count shows only what\'s left to do. Fixes, photos deleted from Flickr and items the checks no longer flag wait in a Done group at the bottom, each with the reason, until you press Clear done. Clear done can be undone for a few seconds',
      'Health Check — the buttons at the top stay on one row when there\'s room; when there isn\'t, My audits, Tune checks, the Library button and Plan move together to a second row. The How it works button is now an icon, and the Library button shows when your library list was last updated ("Library · 6 h ago"). In a narrow window some buttons show only their icons',
      'Reason menus — every Health Check list has the same Reason menu. You can pick any line, including group headings. Lines keep their order, and a reason with nothing in it is dimmed. An empty list says which filter emptied it, and Export this list saves only the rows shown. On Typed more than one way the menu is called Spellings',
      'Two capitals at the start — Count odd spellings now counts these tags too, so each row\'s number covers only the photos typed with the slip, not every photo with the tag. The numbers on this list may go down after counting',
      'Easier to tell apart without color — Health Check charts draw Issues in bright red and Warnings in pale amber, so the two differ in lightness as well as color. The Library button turns amber with a warning icon once your library list is more than a week old; press it and choose Update now. Download history marks each download with a check, a warning sign, a cross or a dash. The view button you\'re using (List, Grid or Rows) has an outline. Privacy icons show in List view, and in the Lookalike characters list the lookalike characters are bold and underlined',
      'Fixed — when a page of photos won\'t load, the photos you\'ve scrolled through stay on screen and Try again loads the rest. An album that won\'t open now has Try again. Someone else\'s photos no longer say "No public photos" when your search simply found nothing. A photo Flickr sends twice no longer leaves extra photos stuck at the top of the grid. The Typed more than one way check no longer shows "0 photos". Edit tag buttons stay on one line with a long tag name. The backup box says plainly what the file holds, including titles and descriptions of private photos'
    ]
  },
  {
    version: '3.36',
    date: 'December 2026',
    highlights: [
      'New checks in Health Check — Same words in two tags: pairs like Musée d\'Orsay and Musée d’Orsay that Flickr keeps as two tags, so people searching for one miss the other\'s photos. Edit tag… puts all their photos under one tag. Curly quotes or apostrophes in title: titles like Macy’s, fixed by saving them in Edit title. Lookalike characters: tags with a curly apostrophe, a long dash, an accent separate from its letter or an invisible character, which Flickr treats as separate tags',
      'Straight marks when you save — tags, titles and descriptions you save in FlickrFetch get straight apostrophes and quote marks, and accents joined to their letters. Tags also get hyphens in place of long dashes. A gray note under the box tells you when this happens. Downloaded file and folder names join accents too, so they match on other computers and drives',
      'Accented tags — clicking Open in FlickrFetch on a tag like cemitérios now shows every photo with it. Flickr\'s search finds such tags only on photos that also have the plain spelling. When Flickr\'s search finds no photos with a tag, the Photostream offers the ones in your library list. The list filters find d’Orsay when you type d\'Orsay',
      'Spelling checks — Possible typos now finds a misspelling even when it\'s on many photos, like Pennsylania. Possible typos and Misspelled title both find a word typed twice, like "the the". File-name tags is now called File names and web addresses, and it also lists tags like www.example.org',
      'Fixed — Edit tag… now works on tags with an accented capital, like École Militaire. A tag\'s photo list no longer mixes in photos from a tag that looks almost the same, like Cafe and Café. Possible typos no longer labels a misspelled word as Greek. A photo on your plan to make private now counts as fixed for May not be meant to be public',
      'Easier to see — Issue dots in Health Check are now filled and Warning dots are rings, so you can tell them apart without relying on color. Photo strips show bigger, sharper photos in three checks: Photos missing a tag, No country or state tag, and May be missing from an album. When a check\'s details are long, the box now scrolls instead of running off the window'
    ]
  },
  {
    version: '3.35',
    date: 'December 2026',
    highlights: [
      'New checks in Health Check — No country or state tag: public photos on the map that are missing the place tag you usually add there. May not be meant to be public: public photos with a tag you mostly use on photos that aren\'t public. Two capitals at the start: tags like Pearl HArbor. Each new check shows a New label until you open it or for 30 days, whichever comes first',
      'Changes to checks — Unknown or default date also finds a camera or scanner clock reset to January 1, and says why it flagged each photo. Photos missing a tag suggests the other half of a pair you always use together, like NY and New York, and skips photos taken far from where you use the tag. Taken after it was uploaded allows for time zones. Typed more than one way starts without tags that differ only in capitals; choose Only capitals differ from its Show menu to see them',
      'Tune checks has a search box and a Show menu, and checks you turn off move to the end, dimmed. In One-word tags ending in \'s, you can change the words that mark a place or business, like restaurant or bar. Photos you\'ve fixed leave your plan the next time you open it. Right-click offers Copy in every window. My audits opens right away, updates in the background, and ⌘F finds words in it',
      'Fixed — Roman numerals like XIIIe are no longer called typos, a state at the start of a title is no longer read as a city, and photos whose placeholder dates are a second apart are no longer flagged as far away on the map from photos taken around the same time'
    ]
  },
  {
    version: '3.34',
    date: 'December 2026',
    highlights: [
      'Back up your FlickrFetch data — save a file with your Health Check marks, spelling words, edit history and download record, and restore it here or on another Mac. In Settings › General',
      'Photos deleted on Flickr — once a day FlickrFetch checks for them in the background and takes them off your library list, without a Rebuild',
      'Library history — FlickrFetch now notes what changes outside the app and which photos are deleted on Flickr, for views coming in a later version. The Updated menu shows today\'s changes',
      'Fixed — saving library spreadsheets no longer freezes the app or leaves a half-saved folder, and a very old library list no longer calls every photo Public'
    ]
  },
  {
    version: '3.33',
    date: 'December 2026',
    highlights: [
      'Sign out — now asks first, from the menu bar too, and says what stays on this Mac and what signing out will stop, like a download that\'s running',
      'Sign out and remove my data — a new, optional choice that also clears your library list and the history FlickrFetch keeps on this Mac. Your downloads and your photos on Flickr stay. In the Sign out box and Settings › General',
      'Someone else\'s On This Day — if their list is more than a day old, it updates by itself when you open their On This Day tab',
      'Safer behind the scenes — your sign-in details never go into the app\'s records, and video downloads are checked to come from Flickr. Nothing for you to do'
    ]
  },
  {
    version: '3.32',
    date: 'December 2026',
    highlights: [
      'Someone else\'s On This Day and Timeline — on a person\'s page in Discover, open the new On This Day or Timeline tab and click the Show button. FlickrFetch keeps a list of the photos they share with you and refreshes it once a day. Nothing is downloaded, and nothing changes on Flickr. The people you set up appear at the top of Discover › People',
      'Discover — a person\'s Photos tab and Download all no longer stop at about 4,000 photos, and photos that aren\'t public show a privacy badge, as in My Flickr',
      'Click a tag or a date on a photo — in the photo viewer, a tag, the Taken date or the Uploaded date shows the matching photos on the Photostream. "‹ Back to the photo" returns you to it',
      'The photo viewer — a privacy badge that\'s easier to read, with who can see the photo on hover; details that say when they\'re loading, and offer Try again if they can\'t load; a Play button on videos; and Open on Flickr › Flickr\'s organizer. The tag menu says how many photos an edit will change',
      'Selecting photos — the Photostream, albums, the Timeline and On This Day use the same buttons: Select all, Clear selection, Download and Done. On Health Check lists, Select all and the filter box now sit beside the list\'s count. On Tags, the main button is now Open in FlickrFetch',
      'On This Day — new « and » buttons jump past empty days to the nearest date with photos',
      'Keyboard and screen readers — press Tab to move between photos and Return to open one. Screen readers say which photo you\'re on and name the buttons that show only an icon',
      'Fixed — date searches find photos taken in the early morning; a failed copy says so; a photo found by its ID shows whose it is; Download album works for an album in a collection; a black video thumbnail fixes itself; and Edit tag no longer shows an error when you open it after an earlier edit finished in the background'
    ]
  },
  {
    version: '3.31',
    date: 'December 2026',
    highlights: [
      'On This Day map — in On This Day, open the insights. The new Places card shows where photos from this date were taken, in every year. Click it, or the "have a location" link above the photos, or Open › On the Map, to see them on the Map. Each year\'s Open menu has On the Map too. The insights now sit in four columns (two by two in a narrower window), and the Time of day chart\'s hour labels sit under their own hours',
      'The Map — when you open it from another screen, it shows the same photos, zooms out to fit them all, and keeps "Back to …" at the top while you\'re on the Map. A new date choice, Same day, any year, shows the photos taken on one date in every year, and Zoom to show all appears when some of the photos are off the edge of the map',
      'An album on the Map — Show on the Map, at the top of an album, opens the Map with just that album. Beside it, a Far from the rest list shows photos placed a long way from the rest of the album, which usually means a wrong location or the wrong album. Click one to see where it is',
      'Who follows you — Discover › People now has count tiles: Following, Follow you back, Don\'t follow you back, and You don\'t follow back. Click one to see those people. The counts come from your followers page on flickr.com, which needs its own sign-in: sign in under Settings › Flickr access. Refresh reads the lists again. A person\'s page says whether you follow each other',
      'Someone else\'s tags — a Tags tab on a person\'s page lists their most-used tags (Flickr shares up to 500), with the same search and letter buttons as your own Tags. Click a tag to see their photos with it. Their Albums and Collections have a search box, as yours do',
      'Two new sorts on Tags — Fewest photos first brings tags used only once (often typos) to the top. On your own Tags, Newest uploads first puts the tags on your latest uploads at the top. Your Tags also show a single total, instead of two numbers that didn\'t match',
      'Fixed — Discover showed a friends and family photo from someone you follow as Public. It now shows who can see each photo, as Flickr says',
      'Clearer words — the date a photo went onto Flickr is "Uploaded" everywhere, as on Flickr. Counts say "1 photo", never "1 photos". The dashboard\'s sentences were rewritten so their numbers add up',
      'Smaller fixes — Esc on a photo opened from the Timeline\'s camera roll closes just the photo. The Back to Health Check button no longer disappears when you change a filter on the Photostream. A dashboard link to a check you switched off says so and offers Turn it on. Titles like IMAG0069 now count as camera-file titles in the "No title, or a camera-file title" check. Group names in Discover › Groups show characters like ">>" and apostrophes instead of codes. Health Check counts an album\'s videos separately from its photos. Signing out also deletes the photo copies FlickrFetch kept on this Mac to show photos faster'
    ]
  },
  {
    version: '3.30',
    date: 'December 2026',
    highlights: [
      'Fewer false alarms in Health Check — Possible typos no longer flags names that differ only by an accent, like École Militaire, or a tag whose photos already carry the right spelling too. Names like SFist and DCist are no longer taken for a Caps Lock slip, and Singular and plural stops asking about a pair once you mark either one fine. Tags joined at a capital now also catches shorter joins, like ParkNYC',
      'Choose your spelling languages — Settings › Health Check › Tune checks, under Misspelled title, Possible typos or Tags run together, lists every language your Mac can check. A word in one you pick is never flagged in a title. In Possible typos it is kept as Less certain, with its language named',
      'Spelling across titles and tags — a word flagged in your titles is now flagged in your tags too, and marking the word fine in one place covers both. Suggestions also name the spellings your tags already use, as in "Your tags also use cemitério (67 photos)". When your tags use another spelling more often than your titles use theirs, that spelling is the one suggested, and the titles\' one is still named',
      'Several tags in one — a new tag check finds a tag that holds a list of your own tags, like "streetart graffiti brooklyn", or two spellings joined by a comma. Edit tag… splits it into the tags shown',
      'Sentence tags you can tune — choose how long a tag must be before it is flagged (75 letters and digits unless you change it in Settings › Health Check › Tune checks). Each row shows its length, and a new sort puts the longest first',
      'Select several rows on any Health Check list — the bar for selected rows is now a tray at the bottom of every list, so selecting a row never pushes the list down. Tag checks get checkboxes too, and the tray says how many tags and photos, as in "3 tags selected · 2,400 photos". Shift-click selects a run of rows, Esc clears them, and changing the sort keeps them selected',
      'This one is fine asks better questions — the reasons are clearer, and cover answers that used to need Other. A reason like "I\'ll rename it later" adds the row to your plan instead, so you come back to it. The bar has an Undo link and stays up while you use it from the keyboard, and Marked fine rows show the reason you gave',
      'A steadier Edit tag — if another tag edit is running or paused, the card says so and waits, instead of the new edit quietly disappearing. The card is titled with the tag it edits, Esc or a click outside no longer closes it while you have tags typed or can still Undo all, and the list no longer jumps back to the top after a change. While an edit runs, a small Editing tags button at the top of Health Check and Tags shows how far along it is. Click it to open the edit',
      'Typing tags — Return, Tab, a comma or a semicolon ends a tag, and a space never does, whether you type or paste. Quotes around a tag keep it in one piece. A quote mark with no partner is removed, and the card says so, instead of quietly breaking the edit',
      'Smaller fixes — the tag counts on Health Check\'s Tags overview now match the lists, a row in your plan that is no longer flagged now offers just Remove from plan and Open, selected tags on the Tags page are deselected once their edit finishes, and Cmd+F in an open box no longer jumps to the list behind it'
    ]
  },
  {
    version: '3.29',
    date: 'December 2026',
    highlights: [
      'Collage: change the photos — click a photo in the picture, or a small photo in step 3 (Photos), to select it. A toolbar above it lets you Replace it, Remove it, Keep it (📌: Shuffle then leaves it where it is), move it left or right, or Zoom in on it',
      'More ways to change the photos — double-click a photo to replace it, drag one small photo onto another to swap them, and click + to add one. Changing How many no longer swaps out the photos you already have',
      'Replace a photo — the Replace box shows every photo from that photo\'s year, earliest first, with a Year menu for other years and Show more for long lists. Point at a photo to see it bigger, with its title and the time it was taken. Double-click a photo to use it',
      'Any year, at random — a new choice in Photos from picks photos at random from all of the day\'s photos, so years with more photos are more likely to appear. Shuffle picks a new set',
      'Two style changes — a new FlickrFetch style: a cream page with a soft blue-to-pink wave behind the heading and along the bottom. Tinted now fills the page with a strong color picked from your photos, and a Tint choice under the styles makes it Light, Medium or Strong',
      'Remembers your look — the Collage or card window opens with the style, layout, shape, size and tint you used last',
      'Clearer wording — the window\'s text was reviewed and rewritten. The question about photos that aren\'t public is asked once for a set of photos, not every time you save, copy or share, and the "Saved…" message clears as soon as you change the picture',
      'Easier to use — Esc steps back one thing at a time (the enlarged photo, the Replace box, the selected photo) before it closes the window. Save, Copy and Share say Saving…, Copying… and Sharing… while they work. The year on each small photo is easier to read, and the window works better with the keyboard and screen readers',
      'Health Check › Albums — in May not fit its album, each photo\'s date is shown once, as in "Taken Jan 27, 2024", and the line below it says when most of the album\'s photos were taken'
    ]
  },
  {
    version: '3.28',
    date: 'December 2026',
    highlights: [
      'Save video originals — apps get only a re-made copy of each video, but Flickr\'s own Download button still gives you the original. When a download has videos, Confirm download now asks what to do with them: Save originals, Regular download or Skip. With Save originals, the photos download as usual, and a window opens each video\'s Flickr page, one at a time. Click Flickr\'s ↓ download arrow there (FlickrFetch rings it in pink), once per video. FlickrFetch saves the original in the same folder as the photos, named the same way, adds the title, description, tags and date from Flickr, and opens the next video',
      'More on video originals — if Flickr sends a smaller copy, the save window says so and deletes it, so you can try again. The photos in that download wait until the save window finishes (or you press Stop or close it), then download by themselves. Stop keeps what\'s saved, and next time only the videos still missing are offered. Health Check › Backup › Video originals has a Save button on each album, and marks each saved video "Original saved"',
      'A new downloaded mark — a small green dot at the bottom right of a thumbnail means the photo or video is downloaded. A hollow ring means the original wasn\'t saved, only a smaller copy. The mark stays while you select photos, and updates as soon as a download finishes or you clear download records',
      'Refresh on Photostream, Albums and Collections — a Refresh button at the far right loads the list again from Flickr, so photos, albums and collections you just added there show up without restarting FlickrFetch. On Photostream it used to be hidden in the ⋯ menu',
      'A clearer download bar — when Flickr is busy and FlickrFetch waits to try a photo again, the bar says so. It also counts failed photos as they happen, not only at the end. Each finished download in its list shows the time it ended and the videos it left out, and a canceled download stays on the bar until you close it',
      'Download history — a canceled download now says so and shows how many weren\'t tried. Each download also notes the videos it skipped, or saved separately in the save window, because of what you chose for videos, and any whose original wasn\'t saved yet. Photos that didn\'t download are called "failed" everywhere. On a photo\'s page, Reset is now called Clear download record',
      'File numbers that match — with numbers in file names turned on, a photo tried again, or downloaded using the Never downloaded choice, now gets its number from its place in the whole album or photostream, instead of starting over at 001',
      'Odd characters (a check on the Tags tab of Health Check) — when only a few photos need counting again (they changed on Flickr, often from your own tag fixes), FlickrFetch recounts them by itself the next time it checks Flickr for changes. "Count odd spellings" is now only for big batches',
      'My audits (shown only if you have set up your own audits page) — Not a rule now asks why: not related, one place inside the other, or another reason. Pick "inside" and FlickrFetch writes that rule into your place rules for you. The reason is saved with the line in audits.txt',
      'Smaller fixes — the On This Day card at the bottom right no longer covers the buttons of a box like Confirm download. Clearing download records now also updates Health Check › Backup › Video originals right away. In Edit title and description, opened from a Health Check list, "This one is fine, next" is now a button at the bottom left, and always moves on to the next photo (on the first photo it used to close the box). For a misspelled title it names the word it keeps, as in Keep “Quélen”, next'
    ]
  },
  {
    version: '3.27',
    date: 'December 2026',
    highlights: [
      'Clearer Health Check — above each check\'s list, two or three lines now say what it finds, why it matters and what to do. Press Show details, just below those lines, for the full rules. A bar above each list shows how many are on it, with Sort on the right, and an empty list now gets its own box. Some checks have clearer names: "Tags joined at a capital", "Unknown or default date", "Description looks blank" and "Pinned at 0, 0 (in the ocean)", among others',
      'Odd characters (a check on the Tags tab of Health Check) — its Reason menu now groups the problems into broken characters and stray punctuation, so you can look at one kind at a time. Viewing a long list of its photos now shows all of them, not just the first 400',
      'My audits (shown only if you have set up your own audits page) — the page opens in its own FlickrFetch window, with a Refresh button and the time it was last refreshed. Ignore hides one photo from a list, and Ignore all hides every photo in a section or group. FlickrFetch saves your choice, and after the next refresh those photos stay off the list. Until then, Show ignored lets you bring them back; after that, delete the photo\'s line in audits.txt',
      'Smaller fixes — in Health Check\'s tag lists, Open › On Flickr now works for tags with accented letters like é. It opens a search of your photos for that tag, where before it opened a Flickr tag page with no photos. Also, if FlickrFetch\'s window doesn\'t appear within a few seconds, it now tries again instead of staying stuck on the opening picture'
    ]
  },
  {
    version: '3.26',
    date: 'December 2026',
    highlights: [
      'Size and time before you download — Confirm download now says about how big a download is, how much space is free, and about how long it will take (worked out from your recent downloads, so the time shows after your first one). It warns only when a download won\'t fit, would leave the disk nearly full, or takes a big share of little room, and you can still go ahead. While downloading, FlickrFetch pauses if less than 5 GB is left, so you can free up space and press Resume',
      'Already downloaded — FlickrFetch now remembers where each photo was saved. Confirm download says how many in a download you have saved before and in which folders, with Skip those or Download here too',
      'Why a download failed — Download history says why each photo failed, with Open in FlickrFetch and Open on Flickr to look into it. A photo deleted on Flickr is counted as no longer on Flickr instead of failed; once Flickr says so twice, it is taken off your library list so it is not tried again',
      'Video originals — Flickr keeps the original of every video, but apps now get a re-made copy. Health Check › Backup › Video originals lists your videos by album, each with what its regular download loses: Download broken, Lower resolution, No HDR in download or More compressed. FlickrFetch checks once a day whether Flickr has fixed this and says so when it does. Video downloads are now saved as the kind of file Flickr really sent and recorded as Flickr\'s copy, not the original',
      'Smaller fixes — a one-photo download is named for the kind of picture Flickr sent, the Saved smaller list explains itself in plain words, an empty Backup list says so clearly, and the My audits button says what it is'
    ]
  },
  {
    version: '3.25',
    date: 'December 2026',
    highlights: [
      'Real originals again — Flickr had started sending a 1024-pixel copy in place of an original. Originals now come from Flickr\'s own download link at full size. For friends, family and private photos, sign in to flickr.com once in Settings > General > Flickr access; signed out, a download at Original size asks first. When Flickr is busy, downloads wait and ask again, and pause themselves if it keeps up. Every saved photo is checked: an error page or a stand-in fails so it can be tried again, and a smaller copy is counted as smaller. The Backup list of those can download them again',
      'Library spreadsheets — Health Check has an Export menu with Dashboard as PDF… and Library spreadsheets (CSV)…, which saves five linked files in a new folder: photos, albums, which photo is in which album, tags with their spellings, and which tag is on which photo. They link by photo ID, album ID and tag, for a spreadsheet or an AI assistant. Made from the list on your Mac, so Flickr is not asked; photo locations only if you check the box',
      'Find a photo by its ID — Photo ID… in the Photostream search now opens any of your photos, not only the ones already loaded, and Return opens it too. The search box shows one clear outline while you type',
      'Copy a photo — the Copy menu beside a photo now has Photo (for messages), Photo (original) and Flickr link, beside Attribution and All details. Right-click one of your photos in a grid, or the big photo in the photo viewer, for the same two photo sizes under Copy Flickr link. For messages is about 2048 pixels, to paste into Messages, Mail or Notes',
      'Clearer wording — the list FlickrFetch keeps of your photos is called your library list everywhere, problems start with what couldn\'t be done, and many notes in Health Check, Settings, Downloads and History are shorter and plainer',
      'Safer tag edits — a photo with a tag that has a straight double quote (") in it is left alone and the edit says why, because Flickr would drop the quote or split the tag',
      'Upkeep — FlickrFetch now runs on a current Electron, the framework it is built on, with its security fixes. The app\'s page now loads only its own code and Flickr\'s pictures'
    ]
  },
  {
    version: '3.24',
    date: 'December 2026',
    highlights: [
      'Faster title editing — Save and next now opens the next photo right away while the save finishes in the background, and the next photo is read ahead so it is ready. A line at the foot of the card says Saving…, then flashes green with Saved and Undo, beside a count of how many you have saved. Under the title, the suggested fix and the title as it is on Flickr now each get their own line. If a save doesn\'t go through, it says why, with Try again, or Open it when the photo changed on Flickr. Quitting while a save is still going asks first',
      'Fix typos in fewer clicks — Edit tag… on a Health Check tag list now opens straight on Before and After with the fix filled in (Edit the fix still lets you change it, and Cancel leaves without changing anything). When the change is done, Fix the next typo opens the next one in the list, so each typo is Change, then Fix the next typo',
      'Upkeep — an updated library for talking to Flickr, with its security fixes'
    ]
  },
  {
    version: '3.23',
    date: 'December 2026',
    highlights: [
      'Edit titles and descriptions — change one photo at a time without leaving FlickrFetch. Press Edit beside a photo\'s title or description in the viewer, Edit title… or Edit description… on the title and description lists in Health Check, or Edit on a line in your plan. The card reads the photo from Flickr, sends only what you changed, and asks before removing a description. It needs editing turned on',
      'Working down a list — where a check has a suggested title, the card fills it in, and shows just the change, with the letters that differ marked. Save writes and closes, and Save and next carries on to the next photo. A saved row stays where it is until you leave the list. On these lists, Open on Flickr is now under Open',
      'Undo for titles and descriptions — puts your old text back, from the list, the card or the photo viewer, and leaves alone anything changed on Flickr since',
      'Place typos — Misspelled title now also catches a mistyped place at the start of a title, such as Boston - Back Boy, even when the typo is a real word or repeats across several photos',
      'Sentence tags — a tag now has to be 75 characters or more to be listed, so long names turn up less often',
      'My audits — if you keep a page of your own audits in FlickrFetch\'s data folder, Health Check shows a button that brings it up to date and opens it',
      'Fixes — the arrow keys and Escape no longer act on a photo viewer while a dialog is open over it'
    ]
  },
  {
    version: '3.22',
    date: 'December 2026',
    highlights: [
      'Leftover tags — Flickr\'s search can keep listing photos under a tag they no longer have, so deleting it seemed to do nothing. A delete now says so, and offers Clear photos on Flickr, which adds the tag to each of them and removes it again. Their tags end up as they were',
      'Finish here — a paused or stopped edit no longer stands in the way of your next one. Finish here keeps what has changed, leaves the rest, and still offers Undo all',
      'A safer Undo — Undo now reads each photo first, so tags added since your edit stay, and it takes about twice as long as before. A photo that can\'t be put back is kept on the list, with Try Undo again, and a save that Flickr never confirmed is checked',
      'Edits you don\'t lose track of — an edit that finishes while the card is closed shows its result the next time you open it, turning editing back on returns you to a paused edit, and signing out pauses a running edit',
      'Better tag spellings — where you have typed a tag more than one way, a Caps Lock slip (New YOrk) is no longer the spelling shown. Names change after your next update, and nothing changes on Flickr',
      'Fixes — on Edit tag, the warning that photos need counting again now goes away when you change the tags, the Tags list now catches an Undo made while it is still updating or tried a second time, and resuming an edit no longer drops a half-saved photo from Undo'
    ]
  },
  {
    version: '3.21',
    date: 'December 2026',
    highlights: [
      'Copy tags — on Tags, Copy puts the selected tags on the clipboard, separated by commas, and Copy all, beside the count above the list, copies every tag your search or letter shows',
      'Quicker to Flickr\'s organizer — the bar for selected tags can now open their photos there. On a filtered Photostream, More can open everything shown without selecting first, and selecting photos there now has a Select all button',
      'A steadier bar for selected tags — the tags sit on their own line, up to four rows, with the buttons in a fixed place under them. When the selected tags come to no photos, the bar says so in color and View photos and the organizer button turn gray, and the count says different photos when some have more than one of the tags',
      'American English throughout — rows and photos are now selected, and a few other British words and spellings are gone',
      'Fixes — the Tags sort menu reads A to Z and Z to A, the count above the list reads correctly (80 tags contain), and the Edit tag card now names the Updated button instead of one that is not on screen'
    ]
  },
  {
    version: '3.20',
    date: 'December 2026',
    highlights: [
      'Possible duplicates shows sizes — each card shows the whole picture and its size in pixels, each group says Same size or Different sizes, and A cropped or resized version is a new reason when you mark a group Not duplicates',
      'Garbled titles — Health Check, Photos has a new check, Garbled title: titles that show a web code such as &#39;, have three or more question marks, or have scrambled letters. Where the whole title can be put right, the row shows how it should read. You fix it on Flickr',
      'Misspelled titles — Health Check, Photos has another new check, Misspelled title: a word in one or two of your titles that is one letter off a word you use very often, and that your Mac\'s spell checker does not know. Each row shows how the title should read. This spelling is fine accepts the word in every title that has it',
      'More possible typos — Possible typos now looks a little wider, and lists the extra finds last, marked Less certain',
      'Fewer false alarms — Run-ons leaves alone a tag you also typed with a space. Sentence tags that are mostly capitalized come last, marked Maybe a long name. Possessive on its own is now off unless you turn it on in Tune checks. This one is fine also covers the same tag spelled with or without accents',
      'More garbled tags — Odd characters now catches more scrambled letters, such as a long vowel (ī)',
      'True counts for odd spellings — Flickr treats MoMA: and MoMA as one tag, so an Odd characters row used to show the count for both. Count odd spellings now reads those photos and shows how many are really spelled the odd way, and how many are spelled normally. The row\'s photos, its plan line and Edit tag then cover only those, and your other photos keep their spelling. A row where no photo is spelled that way drops off by itself',
      'Add to plan for photos and albums — the lists under Health Check, Photos and Albums now have Add to plan, one row at a time or for everything you select, and In plan under Show. The one Plan button holds them with your tag fixes: photos and albums are grouped by check, and a group of photos opens in Flickr\'s organizer in one go. Copy as checklist and the spreadsheet include them. After an Update, the ones you have fixed drop off by themselves. Nothing here changes Flickr',
      'Your plan keeps what you put in it — a planned item leaves the plan only when it has been fixed or is gone. If its check simply stops flagging it, because a setting or something else changed, it stays and is labeled No longer flagged',
      'The same buttons on every list — each row in Health Check now reads the same way: the place to fix it, Add to plan, This one is fine, then Open with the other places to look. A row in your plan keeps the same buttons, with Remove from plan, and a row marked fine has Undo and Open',
      'Open in FlickrFetch — photo and album rows can now be looked at without leaving the app. A photo opens in the viewer over the list, with the arrows stepping through its rows, and an album opens on its own screen with a way back to Health Check',
      'A record of what gets fixed — FlickrFetch already kept a note when a flagged tag was fixed. It now does the same for flagged photos and albums, whether or not they were in your plan. It stays on your computer, and Settings, Tune checks saves it all as one spreadsheet',
      'Fixes — Escape and the arrow keys no longer reach a photo left open on another tab. The plan checklist and the spreadsheets link a tag with an odd character to one of its photos, because Flickr\'s tag page shows no matches for it'
    ]
  },
  {
    version: '3.19',
    date: 'December 2026',
    highlights: [
      'Your own key is for editing only — viewing, downloading and Discover now always use FlickrFetch\'s shared key, so nobody needs a key of their own to look at photos. Before, a key of your own meant other people\'s photos in Discover could not load. A key of your own, and a second Flickr sign-in that allows changes, are now used only to save tag edits',
      'No more signing out — adding or removing your own key no longer signs you out of FlickrFetch. Turning editing on adds a second sign-in beside your normal one, and turning it off forgets only that one',
      'A simpler editing setup — Settings, Flickr access now has one Editing line with one button: Set up editing…, Turn on editing or Turn off editing. Your key is a small line under it, with Remove key. The setup steps are in plain words, the same in Settings and in the Edit tag card',
      'If you already used your own key — FlickrFetch asks you to sign in once more, with a note saying why. Your key is kept. If editing was on, its sign-in is kept too, so editing carries on without any new setup',
      'Fixes — with one photo viewer opened over another, the arrows and Escape now work only the top one. Edit tag from Health Check keeps a suggested tag that has a comma in it as one tag. A tag clicked in a pop-over viewer shows all its photos, a page at a time. A missing tag parked on your plan stays there when you change the numbers in Tune checks'
    ]
  },
  {
    version: '3.18',
    date: 'November 2026',
    highlights: [
      'One menu on every tag — a ⋯ at the right of each row on the Tags screen, a small arrow beside each tag in the photo viewer (or right-click it), and an Open button on each Health Check finding. The same lines everywhere: Open in FlickrFetch, Open on Flickr, Open in Flickr\'s organizer, then Edit and Delete',
      'Edit tag from Health Check — each finding that has a fix now has an Edit tag… button. It opens the Edit tag card with the fix already filled in, still yours to change. Add to plan is still there if you would rather do it on Flickr yourself',
      'Delete a tag — the Edit tag card can delete a tag from every photo that has it, with nothing put in its place. You see how many photos will lose it first, and Undo all puts them back',
      'On one photo — from a tag in the photo viewer, Edit on this photo and Delete from this photo change just that photo',
      'Moved on Health Check — View photos, Open in Flickr\'s organizer and Open on Flickr now sit in the Open menu on each finding. Edit tag… is the main button; This one is fine and Add to plan stay',
      'A long tag in your plan — a pasted caption used to be squeezed into a narrow column and run to twenty lines. It is now cut to one readable line, with the whole tag on hover and in Copy as checklist',
      'A kept record of tag corrections — when a tag a Health Check flagged is fixed (from your plan, with Edit tag, or on Flickr itself), FlickrFetch keeps a note of what the check suggested and what you used, on this computer, so the checks can be tuned. Settings, Tune checks shows how many and can save them as a spreadsheet',
      'Your plan, reworked — each line is now the thing to do, then one row of buttons under it: Edit tag… (fix it here), an Open menu, and a clearly labeled Remove from plan. It no longer runs off the edge of a narrow window. A Photos missing a tag row can now be added to your plan too, so anything fixable can be parked until you have done it',
      'Long edits, said plainly — Edit tag now tells you before a long run how long it will take, in hours when it is long, and that you can pause and undo. A change that only fixes spelling (like BOston to Boston) works by reading every photo with the tag, so it is limited to 200 photos at a time; the card says so and nothing is changed. Use Edit on this photo for a single photo at any size',
      'Tags with odd characters now open their photos — a tag with a garbled character in it (like Yaxcabã¡) used to open nothing from In FlickrFetch, On Flickr or the organizer. Each now opens the photos that have it',
      'The tag menu in every photo viewer — the photo viewer you reach from Health Check, On This Day, the Timeline, the Map and Suggested photos now has the same tag menu as the Photostream, including Edit on this photo',
      'A video plays from On This Day and the Timeline — it opens in the photo viewer with a play button',
      'Menus open upward when they would run off the bottom of a list'
    ]
  },
  {
    version: '3.17',
    date: 'November 2026',
    highlights: [
      'Edit tag — on the Tags screen, replace a tag with one or more other tags on every photo that has it. You see how many photos will change, with Before and After, before anything happens. Every other tag on a photo stays as it is. It works at about a photo a second, can pause and pick up where it left off, and Undo all puts every photo\'s tags back exactly as they were',
      'Turning on editing — the first time, the Edit tag card walks you through a key of your own and a Flickr sign-in that allows changes. FlickrFetch can change tags only; it cannot delete photos. You can revoke editing access in Settings any time, and editing stays off until you turn it on',
      'A sign-in remembers its key — if the key in use is not the key that made your sign-in, FlickrFetch now says so and signs you out, instead of showing "Invalid auth token"',
      'A plain notice for a limit on your own key — Flickr only lets a key of your own search your own photos, so with one in use, other people\'s photos in Discover can\'t load. FlickrFetch now says so and tells you to switch back to the built-in key, instead of showing Flickr\'s raw message',
      'Sentence tags — a new check in Health Check, Tags, for a whole caption or paragraph pasted in as a tag (60 or more characters). It lists them for you to retype or remove',
      'Marked fine says what — the popup after "This one is fine" now names the tag you marked, and the Saved line says what was saved',
      'Sort by how sure — on the checks where some rows are surer than others, the Sort box says Most sure first (what was Suggested order) and adds Least sure first, so you can start with the Possible ones'
    ]
  },
  {
    version: '3.16',
    date: 'November 2026',
    highlights: [
      'Your own Flickr limit — Settings now has a Flickr access section. Everyone starts on the key built into the app, shared with all its users. A key of your own, which is free and takes about two minutes to set up, gives you a request limit that is yours alone. FlickrFetch checks the key with Flickr before it switches, and tells you plainly if you paste the key the app already uses',
      'Signing in with a key of your own — switching keys signs you out (Flickr ties a sign-in to the key that made it), and the sign-in page now says which key it is using, has a link back to the shared key, and a Back button on the code step',
      'A sign-in Flickr takes back is noticed — if the app is removed on Flickr, or another sign-in replaces yours, FlickrFetch now signs you out and says so, instead of showing "Invalid auth token" on screen after screen',
      'One tag box everywhere — in the Photostream, Albums, Map and both Discover filters you type a tag and press Return, Tab or a comma and it becomes a chip; paste a list and each tag becomes a chip; a space inside a typed tag stays in it. Two tags that are the same on Flickr are added once, and the box says so',
      'One Copy button in the photo viewer — Copy attribution and Copy all metadata are now one Copy menu',
      'A date box that stops at four digits — the year in every date filter can no longer run on past 9999',
      'App health, for the app\'s owner — a screen in the profile menu with the request counts, the key in use and a check of the sign-in with Flickr. The request count has left Settings'
    ]
  },
  {
    version: '3.15',
    date: 'November 2026',
    highlights: [
      'One door into the collage maker — one "Make a collage" button, and the maker itself asks where the photos come from: one from each year, one year only, or the photos you selected; selecting photos gives a bar with Collage, Download and Open',
      'Any number of photos, spread across the years — pick how many (up to 8, 6 for Polaroid); with fewer photos than years they are spread evenly so the newest and oldest always show, and every collage goes oldest first with photos from the same year together',
      'Three steps instead of one long panel — Style (look and shape, with previews made from your own photos), Layout (arrangement cards with drawings) and Photos (replace, swap, shuffle), with the source and count always visible at the top',
      'New arrangements — Mosaic (tiles of different sizes, with the big tile in different places) and By year (photos grouped under a heading for each year); arrangements that would look the same as another in your chosen shape are grayed out with the reason; Matched is now called Tinted',
      'Swap and replace — click a photo on the Photos step to pick a different one from that day, or drag one onto another to swap places; point at a small photo to see it larger',
      'Move and zoom — click a photo in the picture, drag it to move it inside its slot, and zoom in; Reset puts it back',
      'Share with links — Share ▾ sends the picture with or without one line for each year of the day, each a link to that day on your Flickr page (a year with a single photo links to the photo itself); Copy ▾ has Copy image and Copy links',
      'A footer on every picture — your Flickr address and "Made with FlickrFetch", instead of printed links under each photo',
      'Click a photo to open it, Select photos to pick them out — on On This Day and the Timeline a click now opens the photo in the app (as in the Photostream) and a Select photos button turns selecting on; on the Photostream Select photos is now the main button, back out of the More menu, with Download all beside it',
      'Collage, Download and Open on every level of On This Day — the day, each year and your selected photos each get the same three buttons, and Open offers In FlickrFetch, On Flickr and In Flickr\'s organizer; the insights fold into one line you can open'
    ]
  },
  {
    version: '3.14',
    date: 'November 2026',
    highlights: [
      'A dashboard on the Health Check front page — your library in numbers: how healthy your tags, photos and albums are, how many of each you have, who can see them, what is filled in, when you took photos (by year, decade, month, day and time of day), where (by country and US state), your most-used tags, your biggest albums and a few records. Every figure opens the photos behind it, with a way back, and Save as PDF keeps a copy of the whole page',
      'Health Check says it plainly — no more "Fixed" or "Dealt with": a tag problem that is gone simply drops off your plan, and everything without a problem is "No problems". The rings are red, amber and gray (no green, so they work for red-green color-blind viewers), every row shows tags and then photos, and small rows still show a bar',
      'One top for every screen — the Timeline, On This Day, the Map and the Photostream share one layout: the title and count on the left, the main button and a More menu on the right, the filters below',
      'On This Day card in the corner — the card now floats at the bottom right instead of sitting between the bars, and stays until you hide it for the day; "Across the years" shows your top 5 years with a button for the rest',
      'Confirm download looks different — it says what will be saved in each file and what will not, with a Change link beside each, and only Cancel and Start download at the bottom',
      'About — About FlickrFetch is now in your avatar menu as well as the Mac menu; the About box has a calmer background, "Photos by Wally", and the Flickr attribution unchanged; Discover > Explore has the same header as the other Discover tabs',
      'One spacing, one heading size and one chip look everywhere — gaps follow a single scale, screen, dialog and card titles use three sizes, and the one-off italics are gone',
      'Smaller things — a darker red for Issues; Cmd+F on the Map opens Filters and the album box; the notice about different photo counts has an alert icon and a dismiss button; wording tidied in Settings'
    ]
  },
  {
    version: '3.13',
    date: 'November 2026',
    highlights: [
      'One hover card for every tip — pointing at a button, an (i) mark or a grayed-out button shows the same white card, right away, drawn above everything so it is never cut off (the Map\'s Tags tip used to hide behind the tab bar). It also appears when you Tab to a control',
      'Date stamp in file names is now a pattern you build — type something like yyyy.MM.dd \'at\' HH-mm and see the result as you type, pick one of four quick patterns, or open "Build from parts" and click the pieces. Problems are explained in words, and your old choice carries over unchanged',
      'On This Day collages — a Share… button opens the Mac share sheet with the picture, a Shuffle button picks a fresh set of photos, the Polaroid frame is redrawn so the captions never overlap and the cards fill the picture, and the header has more room',
      'Every dialog behaves the same — Esc closes it, clicking outside closes it, and focus stays inside. "Change settings" in the download confirm box now opens Settings in front of it, and the box names what you are downloading plainly ("1 photo", not "1 photos")',
      'If a screen runs into an error you now see a message with a Reload button instead of a blank window, and only that tab is affected',
      'A steadier look and plainer words — a clear blue ring when you move with the keyboard, buttons darken a little under the pointer, checked boxes are pink, no filled blue buttons, Flickr\'s editor is always "Open in Flickr\'s organizer", errors read "Couldn\'t …", and labels are in sentence case',
      'Your files and downloads — a photostream download keeps the sort order you chose; very long titles (including Japanese, Chinese or emoji) no longer stop a photo saving; characters you type into the file-name text can no longer break a save; two photos with the same title in one download no longer replace each other; downloads of chosen photos (shown, by day, or “Try again”) save into the right folder instead of one named with a count',
      'Collections and filters — downloading all albums in a collection asks first, never queues an album twice, and keeps sub-collections in their own folders; an album download with the Privacy filter on takes the same photos the screen shows (“Friends & Family” used to download nothing)',
      'Download history — a download that cannot start says why and can be dismissed; failed photos are kept in the history for every kind of download; “Clear batch download history” no longer erases which photos you have downloaded; Clear history also clears the list of failed photos; the album filter in History reports errors',
      'Accounts and Flickr — your library list and download records now belong to the account you signed in with (sign out and in as someone else starts clean, and signing back in shows your own again); a sign-in that Flickr has taken back sends you to the sign-in screen; a mistyped sign-in code can be corrected without starting over; when Flickr asks the app to slow down it waits and tries again, and Settings shows how many requests this computer has sent; free accounts get a calm, dismissible note about the 1024 px limit on My Flickr and Discover',
      'Discover — Cancel works for a single photo, which is also named by your File naming settings; a person’s Albums lists all of them, not the first 50; you can find a person from a link to one of their photos or albums, or from their Flickr id; the Groups tag filter takes commas and finds “New York” as “newyork” like the other tag boxes; opening a photo in Explore no longer crashes the screen',
      'Steadier everywhere — an album that fails to load a page no longer tries again and again; lists that cannot be read say “Couldn’t load this” with Try again instead of staying on Loading; Reset download records says so when it cannot read the album; slow answers for something you have already left (On This Day’s Show all, a finished download, the Map photo tray) no longer land on the wrong screen; a very wide panorama alone on the last row of a photo grid no longer runs past the window; “Open in Flickr’s organizer” says so when it cannot open; sign-in and settings now live in the same folder as the rest of your data'
    ]
  },
  {
    version: '3.12',
    date: 'November 2026',
    highlights: [
      'One look across the app — every color now comes from one brand guide. Gray hints and descriptions are a little darker and easier to read, the thin lines are one cool gray, warnings are amber and problems red everywhere, and shadows, dimmed backdrops and white panels over photos come in a few set strengths. Text is only regular or bold, nothing is smaller than 11 points, and corners and layers follow one scale',
      'One set of line icons — the emoji and the plain characters that stood in for icons (the cross, check mark, warning sign and arrows) are now drawn icons of the same weight, and the top bar shows a clock for History and a cog for Settings',
      'One kind of button — the main, "do this", gray, put-aside and red looks are now the same on every screen. On This Day\'s "Make a shareable collage" button is the same size as its neighbors, with a small picture on it',
      'Clicking a photo in the Map\'s side panel, or in the suggested photos under Albums and Tags, opens it in the app (arrows move through the photos, "Open on Flickr" is a button) instead of jumping to the browser',
      'Clearer hover notes in Settings, and the "Updated" menu in Health Check reads more plainly; the example for replacing spaces in filenames was wrong and is fixed. A hover note now opens next to its (i) icon, not at the far edge of the row',
      'Health Check has a pulse "How it works" button beside Tune checks, and Album Checks shows a small computer or person icon on each album to say whether the app picked or you did, with Reset only on yours'
    ]
  },
  {
    version: '3.11',
    date: 'November 2026',
    highlights: [
      'On This Day and the Timeline have the same filters as the Photostream and the Map — a Photos / Videos switch and a Filters button with six privacy choices (All, Public, Friends, Family, Friends & Family, Private, each with a count) and an album box where you can pick several albums. What you pick shows as chips with a Clear all. Counts, downloads and the batch editor follow them, and Open in Photostream carries the Photos / Videos and privacy choices over',
      'Health Check — a new "Include videos in the checks" switch in Tune checks, and No location can have its own choice of videos and of public or not public photos, since videos often have no location',
      'Show on the map now works on every location check (Vague location, Far from its neighbors, Location at 0, 0 and the others), marking the photo\'s own place with a pink ring',
      'Free Flickr accounts — the Confirm Download box now says when Flickr limits downloads to 1024 px, a finished download says how many photos were saved smaller than the original (with a link to the list), and Download History tags each photo Original or Smaller size. Pro accounts see none of this',
      'The Map keeps a group of photos on both sides of the date line together as one circle',
      'Settings has a new Album Checks tab for choosing how each of your albums is judged by the Health Check album checks (it was a long list inside Tune checks). An album that fits both a place and a date is now judged by place, and an album judged by subject names its tag',
      'Cmd+F now also finds in a person\'s album under Discover, and typing in filter boxes waits the same short moment everywhere before searching'
    ]
  },
  {
    version: '3.10',
    date: 'November 2026',
    highlights: [
      'Map — a new tab that shows your photos with a location as dots and numbered circles on a map of the world. Drag to move, scroll with two fingers to move, pinch or Cmd and scroll to zoom. The circles split as you zoom in. Click one to see its photos (newest first), open one on Flickr, or download them all. The map repeats sideways so you can cross the date line, stops at the poles, and keeps its place when the photo panel opens and closes',
      'Map filters — show only photos or only videos, one privacy level, photos with certain tags (any or all of them), photos in an album, a date range (taken or posted), or only photos whose location is precise or only vague. The counts, the circles and the downloads all follow the filters',
      'Street map — a switch on the Map (off until you turn it on) draws streets and place names under your photos, using OpenStreetMap. Turning it on asks OpenStreetMap for the map images of the area you are looking at, and nothing else is sent. Those map images (not your photos) are saved on this computer, and Settings shows how much room they take, lets you set a limit and clear them',
      'Vague location — a new Warning in Photos for photos whose location is only a country or region, so they sit in the middle of it on the map. It can be an Issue or Off in Tune checks like any other check',
      'Narrower windows — the window can now be made as narrow as about 560 points (there was no limit before). The tabs wrap onto a second line instead of being cut off, and History and Settings show only their icons when there is no room for their names',
      'The tab order is now Photostream, Albums, Collections, Tags, Timeline, On This Day, Map, then Health Check'
    ]
  },
  {
    version: '3.8',
    date: 'November 2026',
    highlights: [
      'Cmd+F (Ctrl+F on Windows) now jumps to the search box on Photostream, Collections, History, and the Discover People and Groups tabs, and only the tab you are looking at answers it.',
      'Health Check is easier to read — every check now has a one-line description and short rules you can open (ⓘ), Issues are red and Warnings amber, the tabs run Overview, Photos, Albums, Tags, Backup, and the Albums summary splits into your albums and the photos in them. May not fit can be shown by reason, and each May be missing suggestion can be opened to see the photos, deselect the ones that do not belong, and open the rest in Flickr\'s organizer.',
      'Tune checks is shorter to move around — jump chips for Photos, Albums and Tags, and every check folds to one line (switch colored by what it means, a mark on the ones you changed).',
      'Clearer wording in the sign-out, reset-records and History clear boxes: what happens on one line, what is not affected on the next. The Problem screen is split into shorter paragraphs.',
      'Album fit — two new lists in the Albums tab. "May not fit its album" shows photos taken long before or after the rest of their album, or far from where the rest were taken; a photo is left alone when the photos taken right beside it are in the same album. "May be missing from an album" suggests photos whose title starts with a place most of whose photos are in the album, or that were taken right beside photos already in it, with a button to open them in Flickr\'s batch editor. Each suggestion says why, and nothing is added or removed for you',
      'What an album is about — FlickrFetch guesses whether each album is organized by date, place or subject (or by nothing in particular) from its own photos and lets you change it album by album in Tune checks (How each album is judged), or from a suggestion. Both lists are Warnings and can be Off in Tune checks. No new scan is needed',
      'Wrong place — "May not fit its album" now also flags a photo filed in another place\'s album (its title, or the photos taken right beside it, point to a neighboring district\'s album) and a photo that sits in two albums for different places. Both can be switched off in Tune checks',
      'Location hints — in Photos, a photo with no location now suggests where it was taken, from photos taken within a few minutes of it that agree with each other (with a map link), and a photo with no title or a camera-file title suggests how its title could start. A new Warning, "Far from the place its title names", lists geotags far from the city their title says. Nothing is changed for you: add the location or title in Flickr',
      'Reasons for "This one is fine" — after you mark something fine, a small bar at the bottom offers a few quick reasons for that check (or your own words), and you can skip it. The reasons stay on this computer, show under each check in Tune checks, and can be saved as a spreadsheet, so the checks can be tuned from what you actually dismiss. Undo removes the reason too',
      'Singular and plural — a new Warning in the Tags tab for the rare form of a tag you mostly use the other way (alleys beside alley). It is flagged only when the two are never on the same photo and the photos keep similar company, so tags you use both ways on purpose, possessives and different words are left alone. Fix it by replacing the rare tag on Flickr',
      'Possessive on its own — a new Warning in the Tags tab for a one-word possessive tag such as Cliff\'s, which is usually either the plain name (Cliff) or missing its second word (Cliff\'s Amusement Park). Names of restaurants, bars and shops, and longer names, are left alone',
      'Download updated photos no longer fetches again photos you saved through a selection, and a failed sign-in request gives a plain message instead of telling you to check a file',
      'Possible duplicates — a new Warning in the Photos tab that groups photos with the same date and time taken, to the second, that were uploaded at different times (a re-upload matches; a burst does not). Each group shows its photos side by side with upload time, tags, albums and privacy, marks the first upload, and lets you open them on Flickr, send them to the batch editor, or mark the group Not duplicates. Nothing is deleted. The minimum gap between uploads is a number in Tune checks',
      'A safer Rebuild — if Flickr\'s list changes while FlickrFetch is reading it (a photo uploaded mid-scan, say), your list is now left as it was and you are asked to run Rebuild again, instead of photos being dropped from it. Discover now lists everyone you follow (not just the first 200), and title searches there look through up to 1,000 results',
      'Fewer lost changes and dead ends — a setting changed just before you close Settings is now saved, and History and Discover show a Try again instead of waiting forever when something fails to load; pressing Next twice at the end of a Discover page no longer skips a photo',
      'Safer downloads and sign-in — a download that fails or is canceled no longer damages a copy already on your disk, a stalled connection now times out instead of hanging, folder names from Flickr can no longer step outside your download folder, and the sign-in no longer writes your token to the log',
      'Photos missing a tag on the Tags overview, and a fifth clue: a title that names the tag (such as "Eiffel Tower at night" and the tag Eiffel Tower)',
      'Fewer false alarms in Tags — "Names stuck together" now flags a tag only when every piece is also a tag you use on its own, and "Run-ons" skips real words such as cheesecake',
      'Photos missing a tag — a new Warning in the Tags tab. It suggests a tag for photos that most similar photos carry: a tag that nearly always comes with another (brooklyn and nyc), the same album, the same title place, or photos taken right beside it. A tag is suggested only when at least two of these agree. Each row is one tag with a button that opens the photos in Flickr\'s batch editor so you can add it there',
      'How each check decides — hover the name of any check in Tune checks (ⓘ) or in the lists to see exactly how it works, in plain words',
      'Tune checks shows the numbers behind the Album fit lists and the new missing-tag check, with live counts, so you can calibrate them. Titles that start with a place are optional: an automatic setting switches those rules off when too few of your titles have one'
    ]
  },
  {
    version: '3.7',
    date: 'November 2026',
    highlights: [
      'Album checks — a new Albums tab in Health Check lists photos that are in no album, empty albums, albums in no collection, albums with a single photo, albums with no description and albums that share a title. Photos in no album and empty albums are Issues, the rest are Warnings, and each can be Off in Tune checks. Photos in no album can be sent to Flickr\'s batch editor to be put in an album',
      'Fewer false "No tags" — Flickr\'s photo list sometimes leaves out the tags of a photo that has them, so FlickrFetch now double-checks every photo that looks untagged before listing it. Your next Update does this once for the photos already listed',
      'One more scan — FlickrFetch now reads which photo is in which album, so your library list needs a Rebuild once more (Health Check, then the data button, then Rebuild; a few minutes). After that, Update keeps the albums current'
    ]
  },
  {
    version: '3.6',
    date: 'November 2026',
    highlights: [
      'More photo checks — Health Check now finds photos taken in the future or after they were uploaded, placeholder dates (such as 1 January 1970), descriptions that are only a link, only code, a list of tags or a copy of the title, photos with only one tag, photos with too many tags (the limit is yours to set), photos located at 0, 0, and photos far from the others taken around the same time. Each one is an Issue, a Warning or Off, like the rest',
      'More tag checks — Health Check also lists generic tags (photo, camera, iphone and so on; the word list is yours to edit), tags that are only numbers (years are left alone), tags that are really file names (IMG_1234), and, if you switch it on, tags used on a single photo',
      'Videos counted as videos — On This Day, the Timeline and the camera roll now say "50 photos and 2 videos", videos show a small play badge, and collages leave them out',
      'Backup report — a new Backup tab in Health Check shows how much of your library you have downloaded and the date of your last download, with lists of what is not downloaded, what is new since your last download, and what changed on Flickr after you downloaded it. Each list has a Download button. From now on FlickrFetch also remembers which size each photo came down at, so a fourth list shows photos saved smaller than the original (free Flickr accounts only get sizes up to 1024 px)',
      'Fix in Flickr\'s batch editor — one click opens Flickr\'s own editor with the photos from a Health Check list, a tag, a day, a month or your selection already loaded (500 at a time). Right-click a photo for the same',
      'Easier to read and use — Health Check list sidebars have clear section titles and scroll when long, every Health Check list has a Sort box above it (including Title Z to A), checks that cannot count until you rebuild show a dash, the Tags tab can sort Z to A, the Photostream can sort by Flickr\'s "most interesting" (Flickr ranks about 4,000 photos that way), Cmd+F jumps to the Filter box in Health Check lists, and Open on Flickr is now a blue button on photo cards',
      'First launch — the app is now signed as a whole, so a downloaded copy should say it cannot verify the developer (with Open Anyway) instead of calling itself damaged',
      'One more scan — the new checks need your library list rebuilt once more (Health Check, then the data button, then Rebuild; a few minutes). Until then they show zero'
    ]
  },
  {
    version: '3.5',
    date: 'November 2026',
    highlights: [
      'On This Day — a new tab shows photos taken on today\'s date in other years, grouped by year. A big calendar page anchors the top, with Yesterday and Tomorrow beside it and a Jump to date button; boxes below show the years as bars (busiest highlighted), the most-used tags with counts, the time of day as a small chart, and how many photos have a location. A public / not public switch filters the view',
      'On This Day card and notification — a one-line notice at the top of My Flickr tells you how many photos you took on this date; point at it to see the years, the busiest year, the most common tags and a few of the photos (hide it for the day, or turn it off in Settings). Optionally get one macOS notification a day while FlickrFetch is open',
      'Timeline — a new tab shades every month you took photos. Click a month to see it day by day as a calendar, then click a day to see its photos. A key above the grid explains the shading, a back button says where it goes, and arrows step to the previous or next month or day. Each month square also shows its photo count. Open any month or day in the Photostream, or download it',
      'Camera roll — click a day on the Timeline to see its photos, or press Camera roll on a month to see the whole month in calendar order, grouped by day with a heading for each, oldest or newest first. See in On This Day shows that date across the years',
      'Easier long pages — a round up-arrow button appears at the bottom right of the Photostream, Albums, Collections, the Tags list, On This Day, the Timeline, the camera roll and the Health Check lists once you scroll down, and takes you back to the top. On This Day has a Photo size slider, and Cmd+F on Albums jumps to the search box. On This Day also puts a line between years, shows each year\'s Open in Photostream and Download as small buttons with icons, and shows tag counts in brackets so they do not read as part of the tag',
      'Collages and cards — turn a day\'s photos into a shareable picture: choose 1 to 6 photos, a layout (Grid, Feature, Banner, Row, Column) and a frame (Polaroid, Matched, Paper, Gallery, Film) whose colors come from your photos. Turn on "Use public photos only" to leave out private ones. Add short Flickr links, then save or copy the image at standard or large size and in a shape that suits where it is going: auto, square, portrait, story or wide, with the photos resizing to fill the shape. Each collage opens with a calendar page, "On This Day", how many photos that day holds, and its most common tags on one row, with a small "Created with FlickrFetch" mark in the corner, and every year sits on its own photo. If you selected photos first you can use those or one from each year',
      'Tags browsing — clicking # now opens a row of digits 0 to 9, and Other opens a row of writing systems (Chinese & Japanese, Accented Latin, Greek, Cyrillic and more), with accented Latin split by plain letter when the group is large',
      'New Health Check tab and tab bar — Tag audit and Photo health moved out of the Tags tab into their own Health Check tab (switch between the two at the top). The Tags tab is back to browsing tags, with a pointer to Health Check. The controls on Health Check now share one compact row (the On This Day card steps aside on Health Check, Tags and Timeline), so more of the report fits on screen. In the lists, the Open / Marked fine choice, sort and export now sit in the left column under the problem types, and a Filter box sits under them. One thin divider separates the views from the checkup: Photostream, Albums, Collections, On This Day, Timeline, Tags | Health Check. Each line in the audit Plan box now shows its problem type and has a ✕ to remove it, and the audit lists can be sorted by most photos, fewest photos or A to Z',
      'Health Check front page and Tune checks — Health Check now opens on an Overview with a scorecard for Tags and for Photos, the Biggest Issues to address across both, and the Warnings to review. Every check is an Issue (a problem that needs attention, counted in your score), a Warning (listed, never lowers the score) or Off, and Tune checks (a tab in Settings, also reached from the Health Check tab) lets you set each one, and FlickrFetch can quietly Update your library list for you: every time you open it, once a day (the default), or never. Update replaces Refresh and Rebuild replaces Full rescan, both behind one data button that shows how fresh your library list is. Plan opens as a panel from its button instead of pushing the page down, and both dashboards are redesigned around one headline, one chart by type and a Biggest Issues to address list',
      'One look for buttons — the main action on each screen is now pink everywhere, chosen switches and list rows share one soft pink highlight, and other buttons share one quiet style',
      'One more scan — On This Day and the Timeline need your library list rebuilt once more (Rebuild on the Health Check tab, a few minutes) to learn which photos are public and where they were taken. Until then everything works except the public / not public switch. Nothing on Flickr is changed',
      'The About screen now says FlickrFetch checks GitHub for new versions (there are still no FlickrFetch servers, analytics or tracking), and the Problem screen no longer lists album names among the embedded fields'
    ]
  },
  {
    version: '3.4',
    date: 'November 2026',
    highlights: [
      'Tag audit — a new Audit switch in the Tags tab lists likely tag problems by type: names stuck together after a lost comma, possible typos, accented tags with no plain twin (Flickr search can\'t find accented tags), plain tags that may need accents, odd characters, run-ons, and tags typed more than one way. Each finding has an editable suggested fix',
      'Plan and "This one is fine" — add findings to a plan, a checklist to work through on Flickr (copy it or save it as a spreadsheet), or mark a finding fine to hide it for good. After a Refresh, items you\'ve fixed check themselves off',
      'Export this list and Open on Flickr — save any list as a spreadsheet (it opens in your Downloads folder), and jump from any tag straight to its page on Flickr',
      'Metadata health — a new Health switch lists photos with no title or a camera-file title (IMG_1234), no description, no tags, or no location, with thumbnails, as a to-do list for Flickr',
      'Dashboards — both Audit and Health open on an Overview: number tiles, bars by type, how clean your library is, the biggest single issues, a by-year chart, and where the gaps cluster. Click anything to open its list',
      'One more scan — Health needs your tag list rebuilt once (Full rescan, a few minutes). It also keeps titles, descriptions, locations and thumbnails on your computer. Nothing on Flickr is changed',
      'The Full rescan confirmation now says "Rescan" instead of "Queue Again"'
    ]
  },
  {
    version: '3.3',
    date: 'November 2026',
    highlights: [
      'Tags tab — a new tab in My Flickr that lists every tag you\'ve used. Build the list once (a minute or two for a big library), then browse by letter, narrow with a second row of letters, or search by "contains", "starts with", "ends with", or exact match. Pick several tags and press View photos to see them in your photostream, ready to download',
      'Tags show as you typed them — "New York" instead of "newyork" — and tags you\'ve typed more than one way are flagged. Searching "new york" or "newyork" finds the same tag',
      'Refresh and Full rescan — Refresh only reads photos that changed since last time; Full rescan starts over. Press Cmd+F (Ctrl+F on Windows) to jump to the tag search',
      'Click a tag — in a photo\'s details, every tag is now a button. From your photostream it shows all your photos with that tag; from inside an album it filters that album, with a link to search your whole photostream instead',
      'Links in descriptions work — links, bold, italic, and lists in a photo\'s description now display properly instead of showing raw code',
      'Cleaner descriptions in your files — downloaded photos now get a plain-text description (links written as "text (address)"). A new "Keep Flickr\'s HTML" switch in Settings → Metadata keeps the original instead',
      'New buttons on every photo — Open on Flickr, Copy attribution (a ready-made credit line for Creative Commons photos), and Copy all metadata. Right-click a photo in the grid for Open on Flickr and Copy Flickr link',
      'Fixed tag searches that found nothing for tags with accented letters, such as Québec or Honshū',
      'Easier-to-read tooltips and confirmation messages — separate ideas now sit on their own lines',
    ]
  },
  {
    version: '3.2',
    date: 'November 2026',
    highlights: [
      'License filter — filter photos in your photostream and albums, Groups, and People by Creative Commons, Public Domain, US Government, or All Rights Reserved, so you can find photos you\'re free to reuse',
      'Filters respond as you go — the Apply buttons are gone; dropdowns and buttons take effect instantly, typed searches run when you pause, and your photos stay on screen (dimmed) while new results load instead of flashing blank',
      'Brand waves — the soft FlickrFetch wave pattern now appears in the About window and behind the People and My Groups headers',
      'Friendlier empty screens — "nothing here" messages now say what\'s going on and what to try next',
      'Sidecar JSON files — an opt-in setting (Settings → Metadata → Output files) that saves a companion .json file next to each downloaded photo with its title, tags, date, location, and license',
      'Clearer download history — each batch now shows a colored status dot and badges for downloaded, errors, and skipped, with expandable details; failed photos open by default when a batch partly succeeded',
      'Lato throughout — the brand typeface now appears across the whole app, not just the sign-in screen',
      'Brand color cleanup — buttons, badges, and status messages now use one consistent set of brand colors',
      'Branded installer — the Mac installer window now has the FlickrFetch look',
      'Smaller app — the logo image is a third of its previous size',
    ]
  },
  {
    version: '3.1',
    date: 'November 2026',
    highlights: [
      'Group photo date filter — narrow a group\'s photos by when they were taken or posted, using presets or a custom range',
      'Filters now apply when you say so — the Groups filter drawer has an Apply button, so changing several filters no longer reloads the grid after each one',
      'Large group warning — downloading all photos from a very large group now asks you to confirm first, since it can take a while to start',
      'Fixed the grid going blank when filters emptied the results and then cleared',
    ]
  },
  {
    version: '3.0',
    date: 'November 2026',
    milestone: 'FlickrFetch 3.0 — justified photo grid with real aspect ratios, plus polish throughout',
    highlights: [
      'Justified photo grid — photos now display at their true aspect ratios instead of uniform square crops; a row height slider (100–300px) lets you dial in how dense or spacious the grid feels',
      'Downloaded badge — a green checkmark badge appears in the top-right corner of tiles you\'ve already saved, so you can see at a glance what\'s in your library without opening every photo',
      'Queue bar redesigned — the status area is now two lines: count and status on top, album name below; long names truncate gracefully instead of crowding the important info',
      'Clearer queue controls — a "Clear completed" button appears whenever batches finish stacking, replacing the per-item dismiss buttons',
      '"Reset records" now confirms in-app — tapping the overflow menu (⋯) on an album brings up an in-app modal instead of a system dialog, consistent with how every other confirmation works',
      'Sign out now requires a confirmation step — a quick in-app check before disconnecting your Flickr account',
    ]
  },
  {
    version: '2.4',
    date: 'November 2026',
    highlights: [
      'Export any album, collection, or selection as a ZIP archive — choose "Individual files" or "ZIP archive" before starting a batch download; a manifest.json is included automatically',
      'Update notifications — FlickrFetch now checks for new releases at launch and shows a badge on the Settings icon plus a banner inside Settings when an update is available',
      'Filter any photo grid by download status — use the Downloaded dropdown in More Filters to show All, Not Downloaded, or Downloaded photos',
      'List view across every photo grid — switch between grid and list with the density toggle; list view shows a download arrow on photos you\'ve already saved',
      'Strip parentheses or square brackets from photo titles in File Naming — useful when titles like "NYC Highline (2024)" clutter filenames',
    ]
  },
  {
    version: '2.3',
    date: 'November 2026',
    highlights: [
      'Collections now show a 2×2 photo collage thumbnail on each card — at a glance you can see what\'s in each collection',
      'Search and filter your collections by name, just like Albums',
      'Download All Albums — queue every album in a collection with one tap; each album downloads into its own subfolder under the collection\'s folder',
      'Batch history now shows exactly which photos failed in past downloads — tap "failed" on any batch row to expand the list',
      'List view for albums and collections — switch between grid and list with the density toggle; your preference sticks across the app',
      'Discover People now has a Collections tab — browse any user\'s collection hierarchy, drill into sub-collections, and open albums, just like your own Collections tab',
      'Fixed: collection mosaics now show photos from each sub-collection instead of repeating the same one',
    ]
  },
  {
    version: '2.2',
    date: 'November 2026',
    highlights: [
      'Pause and resume downloads mid-queue — handy when you need your connection back; the queue holds its place and picks up where it left off',
      'Failed downloads are now listed by name after a batch completes — tap "Retry X failed" to re-queue just the ones that errored',
      'Fixed: grid density in Discover People no longer affects your main photostream grid size',
      'Fixed: History no longer mixes in Discover downloads with your own photostream and album batches',
      'Fixed: Discover load-more photo count now stays accurate when a title filter is active',
      'Fixed: Discover posted-date filter now uses your local midnight instead of UTC',
    ]
  },
  {
    version: '2.15',
    date: 'November 2026',
    highlights: [
      'Discover now remembers your place — switching to You and back keeps your scroll position and open album',
      'People tab: friends and family photos now appear alongside public contacts\' photostreams',
      'People tab: full search, media filter, sort, grid size, and date-range filter on both photostreams and album photo views',
      'Discover download history tracked separately — Discover downloads appear in their own section in History',
      'Lazy image loading across all photo grids — large libraries scroll and filter faster',
      'You and Discover pills now show tooltips on hover',
      '"The Problem FlickrFetch Solves" — new link on the sign-in screen and in About for the full backstory',
    ]
  },
  {
    version: '2.1',
    date: 'November 2026',
    highlights: [
      'New Discover mode — browse and download photos from your contacts, groups, and Flickr\'s Explore feed',
      'People tab: search your contacts, browse their photostream and albums, download individual photos or select multiple',
      'Groups tab: browse your group pools with a filter for quick lookup; download the full pool or select photos',
      'Explore tab: browse today\'s most interesting photos on Flickr; download individually or in bulk',
      'Creator, License, Photo URL, and Photo ID are always embedded when downloading Discover photos — required for proper attribution',
      'Downloads route to organized subfolders: Users/username/, Groups/groupname/, and Explore/',
    ]
  },
  {
    version: '2.0',
    date: 'November 2026',
    milestone: 'FlickrFetch 2.0 — a polished, cohesive app built on two years of features',
    highlights: [
      'Brand color system applied throughout — navy headers, consistent blue and pink accents, cream backgrounds',
      'Header redesigned: History and Settings are now icon buttons with tooltips; Sign out moved inline with the account handle',
      'Terminology standardized app-wide — "Show in Finder," "Clear Filters," "Download," and other labels are now consistent everywhere',
      'Dates in photo detail now include time — Taken, Posted, and Updated all show date and time, not just date',
      'Settings changes apply immediately — no Save button; every toggle and picker saves as you go',
      '"Last downloaded" date in photo detail is more prominent; "Updated on Flickr since your last download" warning stands out as an amber box',
      'Download confirm modal redesigned — Quality and Save to shown in a summary card; metadata fields split into what\'s embedding and what\'s not; Track checkbox reads as a clear decision',
      'Queue bar now distinguishes "skipped" (file already exists) from "size unavailable" (requested resolution not on Flickr)',
      'Empty states added throughout — albums, collections, and history filters all explain what\'s missing and offer a next action',
      'Since v1.0: batch downloads with queue, Smart Sync and download history, full-text and tag search, date and privacy filters, video playback, photo detail view, metadata embedding with per-field controls, Creative Commons badges, file naming with tokens, and 70+ quality-of-life improvements across two years of active development',
    ]
  },
  {
    version: '1.11',
    date: 'November 2026',
    highlights: [
      'History panel has a new Photos tab — browse every photo you\'ve downloaded with thumbnail, title, date, and photo ID',
      'Search photo download records by title or photo ID; filter by download date range (presets or custom) or by album',
      'Remove individual photo download records inline, or clear records in bulk by time range, before/after a date, or all at once',
      'Album "Reset records" button now resets all photos in the album — not just the ones currently loaded on screen',
      'Photo ID search in the photostream toolbar now filters the grid live; an "Open →" button appears when the photo isn\'t in the loaded set',
    ]
  },
  {
    version: '1.10',
    date: 'November 2026',
    highlights: [
      'Download History panel (clock icon in toolbar) shows every batch — source, date, and a breakdown of saved, skipped, and already-downloaded photos',
      'Smart Download on albums and photostream: "Download Never Downloaded" skips photos you already have; "Download Updated" fetches only photos changed on Flickr since your last download',
      'Photo detail shows when a photo was last downloaded, with a warning if it\'s been updated on Flickr since',
      'Dates section in photo detail now includes the Flickr "Updated" date alongside Taken and Posted',
      '"Track this download" checkbox on the confirm modal — uncheck to run a batch without recording it in history',
      'Queue bar done message now includes "already downloaded" count when smart filter excludes photos',
    ]
  },
  {
    version: '1.9',
    date: 'November 2026',
    highlights: [
      'CC license badges now appear inline in the metadata panel — Attribution, NonCommercial, NoDerivs, and ShareAlike icons next to the license name',
      'Metadata fields with no value now show a clear "No description" / "No tags" message instead of blank space',
      'Video loading shows a spinner overlay on the thumbnail while playback initializes — no more blank black area',
      'Photo and album grids show a shimmer skeleton while loading instead of an empty canvas with centered text',
      'Download confirmation modal summarizes photo/video count, quality setting, destination folder, and all active metadata fields before the queue starts',
      'Photostream scan progress bar appears while auto-loading pages with an active filter; "Scan next 1,000" and "Scan all remaining" buttons offered after the 10-page auto-load cap',
      'Album search covers all pages — when a search is active, remaining album pages are fetched automatically so no albums are missed',
      'Download done message now reads "24 original photos saved successfully" for clarity',
    ]
  },
  {
    version: '1.8',
    date: 'November 2026',
    highlights: [
      'Login screen redesigned — cleaner two-column layout with both authorization steps visible upfront',
      'Photo counter in the detail viewer now reads "Photo 8 of 100" instead of "8 / 100+"',
      'Load count updated to "100 of 71,098 photos loaded · Scroll for more"',
      'Album download button now reads "Download Album" for clarity',
      '"Download Size" setting renamed to "Photo Resolution"; detail view label updated to match',
      '"Dimensions" label in photo detail renamed to "Photo Resolution"',
      'Selection toolbar: "Deselect All" renamed to "Clear Selection"; count reads "4 photos selected"',
      'Cancel button in selection toolbar is now gray, distinguishing it from navigation links',
      'About screen: What\'s New moved to the left column as a compact link below the version badge',
      'About screen: updated product description and Flickr attribution copy',
    ]
  },
  {
    version: '1.7',
    date: 'November 2026',
    highlights: [
      'ExifTool is now bundled — no Homebrew installation required for metadata embedding',
      'Search your photostream and albums by title — choose contains, starts with, ends with, or exact match',
      'Tag filter: search for photos by one or more tags, with any/all matching',
      'Date range filter: narrow by date taken or date posted, with one-click presets and custom date ranges',
      'Privacy filter now includes Friends & Family as a distinct option, matching Flickr\'s own privacy levels',
      'All search and filter controls available in both the photostream and album photo views',
      'Filter drawer keeps secondary filters (Tags, Date, Privacy, Camera placeholder) tucked away until needed',
      'Active filters show as dismissible chips below the toolbar; sort order aligned across all views',
      'Album list has its own name search with the same operator options',
    ]
  },
  {
    version: '1.6',
    date: 'November 2026',
    highlights: [
      'Videos now play in the photo detail view — click the play button to stream at the best available quality',
      'Back button moved to the top-left corner of the image panel for easier navigation',
      'Metadata panel reordered: Location now appears just after Dates, followed by Description, Tags, and Camera',
      'Dimensions label added to the pixel size display',
    ]
  },
  {
    version: '1.5',
    date: 'November 2026',
    highlights: [
      'Download All and Select All now respect the active Photos/Videos and Privacy filters',
      'Photo detail: video indicator, human-readable location, Date Posted, camera EXIF, and copy buttons on title and description',
      'Dates section in photo detail shows both Date Taken and Date Posted together',
      'Filter toolbar stays visible while scrolling; shows match count and a "Clear filters" link when a filter is active',
      'Auto-load searches multiple pages when a filter is active; "Keep searching" resumes after the 10-page cap',
      'Completed batch downloads stack in the queue bar — each stays with its own dismiss button',
      'Album list now has the S/M/L grid size toggle',
      'Settings: "Restore defaults" resets all preferences to factory values',
    ]
  },
  {
    version: '1.4',
    date: 'October–November 2026',
    highlights: [
      'New full-page photo detail view: large image panel alongside a metadata info panel',
      'Navigate photos with ← → keys or arrow buttons without leaving the view',
      'Size picker remembers your choice for the session',
      'Metadata panel with one-click copy buttons for GPS, URL, and photo ID',
      'Single-save dialog respects your naming settings and selected size',
    ]
  },
  {
    version: '1.2',
    date: 'October 2026',
    highlights: [
      'Metadata controls: toggle each field on/off individually (Title, Description, Tags, Date, Creator, GPS)',
      'Embed Creative Commons license, Flickr photo URL, and photo ID',
      'Option to strip GPS coordinates from private photos',
    ]
  },
  {
    version: '1.1',
    date: 'October 2026',
    highlights: [
      'Settings redesigned with three tabs: General, Downloads, and File Naming',
      'Profile banner shows your avatar and "Flickring since" year',
      'Choose download size: Original, X-Large, Large, Medium, Small, or Square',
      'Set what happens when a filename already exists: rename, skip, or overwrite',
      'Open Finder automatically when a batch completes',
      'Filename transforms: replace spaces with separator, force lowercase or UPPERCASE',
      'Add the download size as an optional filename part',
    ]
  },
  {
    version: '1.0',
    date: 'October 2026',
    milestone: 'FlickrFetch 1.0 — first complete release',
    highlights: []
  },
  {
    version: '0.17',
    date: 'October 2026',
    highlights: [
      'Rebuilt file naming settings: choose core format (title, ID, or combinations), separator, date prefix/suffix, sequence numbering, and custom text',
      'Live preview shows your exact filename format as you configure it',
    ]
  },
  {
    version: '0.16',
    date: 'October 2026',
    highlights: [
      'Privacy badges on non-public photos in all grids (friends-only, family, private)',
      'Privacy filter in album and photostream grids',
      'Dock icon shows download progress bar while a batch is running (toggle in Settings)',
      'Desktop notification when a batch download completes (toggle in Settings)',
      'Press Escape to close any modal',
    ]
  },
  {
    version: '0.15',
    date: 'October 2026',
    highlights: [
      'Collection cards now show a stack icon instead of broken covers',
      'Settings and Sign Out buttons updated with clearer icons',
      'About FlickrFetch dialog with version history',
    ]
  },
  {
    version: '0.13',
    date: 'October 2026',
    highlights: [
      'Video thumbnails now show a play icon in all grids',
      'Filter photos/videos/all in photostream and album grids',
      'Sort photostream and album photos by date posted or date taken',
      'Grid size toggle (S/M/L) in all photo grids',
      'Downloading the same album twice now prompts for confirmation',
    ]
  },
  {
    version: '0.12',
    date: 'October 2026',
    highlights: [
      'Queue bar overhaul: live progress with filename ticker and a toast notification when batches are added',
      'Skip current batch, Cancel All, or remove individual albums from the queue with ✕',
      '"Open in Finder" button appears in the queue bar when a download finishes',
      'Fixed: downloads now time out after 30 seconds if Flickr API is slow, instead of hanging indefinitely',
    ]
  },
  {
    version: '0.11',
    date: 'October 2026',
    highlights: [
      'Multi-select in album grids and photostream',
      'Shift-click to select a range of photos',
      'Select All in album detail view',
      'Download selected photos as a batch',
    ]
  },
  {
    version: '0.10',
    date: 'September 2026',
    highlights: [
      'Batch download entire albums with one click',
      'Downloads queue automatically — start a second album while the first is running',
      'Progress bar and live count in the bottom queue bar',
      'Photos save to a subfolder named after each album',
      'Default download folder: ~/Pictures/FlickrFetch (configurable in Settings)',
    ]
  },
  {
    version: '0.9',
    date: 'September 2026',
    highlights: [
      'Browse Flickr Collections',
      'Navigate into sub-collections and their albums',
    ]
  },
  {
    version: '0.8',
    date: 'August 2026',
    highlights: [
      'Browse and download photos from your Albums',
      'Album covers and photo counts in the grid',
    ]
  },
  {
    version: '0.7',
    date: 'August 2026',
    highlights: [
      'App icon, splash screen, and wordmark',
      'Consistent FlickrFetch branding throughout',
    ]
  },
  {
    version: '0.6',
    date: 'July 2026',
    highlights: [
      'File naming options: by title, date + title, ID + title, or ID only',
      'Configurable in Settings',
    ]
  },
  {
    version: '0.5',
    date: 'July 2026',
    highlights: [
      'Metadata embedding via ExifTool',
      'Embeds title, description, tags, date taken, GPS coordinates, and owner name',
    ]
  },
  {
    version: '0.4',
    date: 'June 2026',
    highlights: [
      'Download photos to your Mac',
      'Choose download location with a folder picker',
      'Downloads the original full-resolution file',
    ]
  },
  {
    version: '0.3',
    date: 'June 2026',
    highlights: [
      'Browse your Flickr photostream',
      'Tap any photo to see full details and download',
    ]
  },
  {
    version: '0.2',
    date: 'May 2026',
    highlights: [
      'Sign in with your Flickr account via OAuth',
      'Credentials stored securely on your Mac — never shared',
    ]
  },
  {
    version: '0.1',
    date: 'May 2026',
    highlights: [
      'Initial release — FlickrFetch is born',
    ]
  }
]

export default changelog
