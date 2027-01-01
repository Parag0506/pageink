# Do you need an account to annotate a web page?

Not with PageInk. It is a free, open source (AGPL-3.0) browser extension. You install it, write on a page, and your notes stay on your device. There is no account with PageInk and no server of ours.

## Is it really free?

Yes. The code is released under the GNU Affero General Public License version 3 (AGPL-3.0), an open source licence. It lets anyone use, copy and change the code. Anyone who shares a copy, changed or not, or runs a changed copy for other people over a network, must make its source available under the same licence. The [LICENSE](LICENSE) file has the text, and the [NOTICE](NOTICE) file lists the third party code inside PageInk.

## Where are my notes kept?

In the browser's storage for the extension, on your device. Clearing a site's data does not clear them. The Safari app keeps its notes in its own storage on your device.

Anyone who opens the same browser profile can see them. On a shared computer, use your own browser profile.

## What leaves my device?

If you connect your own cloud, the extension talks only to that provider, and only to its sign-in and file addresses. There are no analytics and no crash reports.

When PageInk opens a PDF link in its viewer, it reads the PDF once more from the same address.

Some things leave only when you ask. **Copy for chat** in the **More** menu puts the text of the part of the page in view and a picture of it with your ink on your clipboard, and you choose where to paste it. Version 0.2.0 and later also have **Copy for agent**, which copies a picture of the page and a description of your marks the same way. In Chrome, Edge and Firefox, the **Rate PageInk** link in the popup opens the store's page in a new tab, like any link. To ask you only once, the extension keeps when it first saw ink and your answer in its own storage on your device, and sends them nowhere.

## What does the optional backup do?

You can keep a copy in a folder on your device, your Google Drive or your OneDrive, depending on the browser. Each page becomes one small file there. Connect the same place on another device and the notes meet there. For Safari, choose the folder or cloud in the app. Firefox on a computer offers the two clouds and an archive. Firefox for Android offers the archive. The cloud options have been tested against local stand-ins. Some behaviour still needs checking with the real services.

- On Google Drive, PageInk can reach only the files it made itself, in one folder you can see.
- On OneDrive, it can reach only its own app folder.
- An optional password lock scrambles each file on your device before it leaves. Without the lock, your cloud provider can read the files, including page addresses and the words your notes sit on.

Disconnect any time. For Google Drive or OneDrive it asks whether to keep or delete the files. A folder's files always stay. The [home page](/) says why PageInk asks for Drive or OneDrive access.

## How do I check these claims?

You do not have to trust a sentence on a web page. The [privacy file](PRIVACY.md) lists each fact and the test or file that proves it. For example, a test parses every built file and fails on any network call or web address that is not on its list.

The permissions are `storage`, `unlimitedStorage` and `scripting`, plus access to all sites so your notes can come back by themselves. Chrome and Edge ask for `identity` when you connect a cloud. Firefox lists it up front. Safari uses `nativeMessaging` to reach its app, which handles cloud sign-in.

The code is on [GitHub](https://github.com/Parag0506/pageink), and its README has the build steps. To report a bug, use [the issue tracker](https://github.com/Parag0506/pageink/issues). The [privacy policy](/privacy/) on this site has every detail.

## Is this a tool for sharing notes with a team?

No. PageInk is for your own notes. It does not do shared comments or shared highlights. You can export a page as an image or your notes as Markdown and send that.

To see how notes find their words again, read [why notes stay on the page after a reload](/notes-stay-after-reload/).

For shared notes with a group, see [Hypothesis compared](/hypothesis-vs-pageink/).
