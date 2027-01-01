# PageInk questions and answers

PageInk is a free, open source browser extension for writing, drawing and highlighting on web pages. Find quick answers about setup, PDFs, saved notes and privacy.

## How do I write on a web page with Apple Pencil in Safari?

Install the free PageInk app from the [App Store](https://apps.apple.com/app/id6837846057) on your iPad, turn on its Safari extension once, and allow it on every website. Then open any web page in Safari and touch it with Apple Pencil. The Pencil writes, and a finger still scrolls and taps links. The app needs iPadOS 17 or later. [How to write on a website with Apple Pencil](/apple-pencil-safari/) has each step.

## How do I turn on the extension in Safari on iPad?

On iPadOS 17 or later: in Safari, tap the page menu button in the address bar, tap **Manage Extensions**, and turn on **PageInk**. Then open the page menu again, tap **PageInk**, and choose **Always Allow** and **Always Allow on Every Website**.

On iPadOS 18 or later you can also open **Settings**, then **Apps**, **Safari**, **Extensions**, tap **PageInk**, turn on **Allow Extension**, and set **All Websites** to **Allow**. Safari's wording can differ a little between iPadOS versions. The app shows these steps under **Set Up Safari**.

## Can I use PageInk in Chrome on an iPad?

No. Chrome on iPad cannot run browser extensions, and neither can Edge or Firefox on iPad. On an iPad, use Safari with the PageInk app. Your notes then live in the app on that iPad.

## How do I draw or highlight on any website in Chrome, Edge or Firefox?

Add PageInk from the [Chrome Web Store](https://chromewebstore.google.com/detail/pageink/okegfngejejaddeaobgpamojcdddlmgf), [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/pageink/nocfjhikfelnnjakadlpchhppdihamdo) or [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/pageink/). To use a mouse or trackpad, click the PageInk button, then **Draw on this page**, or press Alt+Shift+D. A pen writes on contact by default. To write with a finger, turn on Draw and tap the finger button. Press Esc to stop drawing.

Pick the highlighter and draw a straight line over the words to highlight them. The pen has eight colours and the highlighter has six. Each has five sizes. The eraser can take a whole stroke or part of one. Press the active tool again to open its options. The pointer leaves a short trail that fades, and the lasso selects ink so you can move it. The guides for [writing](/write-on-web-pages/), [drawing](/draw-on-web-pages/) and [highlighting](/highlight-web-pages/) have more.

## Do my notes stay after I reload or close the page?

Yes. Each note is tied to the words, block or picture under it. When you open the page again, the ink loads with it and sits on the same words, also when the window has another width. If the words are gone because the page changed, the note waits in the **Moved notes** tray on that page, with its words, so you can place it again. On the project's public test set, 99.4% of notes on document pages land in the right place and 0.3% in the wrong place. [Why notes stay after a reload](/notes-stay-after-reload/) explains the method and where it fails.

## What about notes on clocks, prices, ads and videos?

A note on a clock, counter, price or score stays on those words as they change and comes back after a reload. A note on a pinned bar stays with it as the page scrolls. When the iPad turns or a window changes width, notes on or beside ads and videos keep their place at the new size. A note on an ad left out at the new width waits hidden until it comes back.

When PageInk can run in a web app's frame, a note follows the app's content as it scrolls. It passes under the app's sticky bars and shows only with the view it was written on, even after a reload. A note waiting for that view stays hidden. If PageInk cannot run in the frame, ink drawn over it stays with the outer page.

## Can I annotate a PDF in the browser?

Yes, in PageInk's own PDF viewer. You can write, draw and highlight on the PDF. The notes come back when you open the same file again. Chrome, Edge and Safari open PDF links in PageInk's viewer by default. Safari does this in the same tab. This has been checked on the iPad simulator. It still needs checking on a real iPad and in Safari on Mac. In Firefox, open the PageInk settings, choose **Open a PDF** and pick the file. [How to write on a PDF in the browser](/write-on-pdf-in-browser/) has each step.

## Is PageInk free?

Yes. It is free in every store, with no paid plan and no ads. The code is open source under the GNU Affero General Public License version 3 (AGPL-3.0), on [GitHub](https://github.com/Parag0506/pageink).

## Do I need an account?

No. There is no PageInk account and no PageInk server. Install it and write. See [how to annotate web pages without an account](/no-account-web-annotation/) for where your notes are stored and how to keep a copy.

## Where are my notes stored?

On your device, in the browser's storage for the extension. On an iPad or a Mac with Safari, they are in the PageInk app's own storage. Clearing a site's data does not clear them. Removing the extension or deleting the app does, so keep a copy if they matter. Chrome and Edge offer a folder, Google Drive or OneDrive, and archive export. In Safari, open **Sync** in the app to pick a folder or cloud. Firefox on a computer offers cloud sync and archive export. Firefox for Android offers archive export. Some cloud behaviour still needs checking with the real services.

## What leaves my device?

If you connect your own cloud, the extension talks only to that provider's sign-in and file addresses. When PageInk opens a PDF link in its viewer, it reads the PDF once more from the same address. There are no analytics and no crash reports. The [privacy policy](/privacy/) lists each fact and how to check it.

## Can a chat assistant or a coding agent see my ink?

Only when you give it to one. **Copy for chat** in the **More** menu puts the text of the part of the page in view and a picture of it with your ink on your clipboard, and you choose where to paste it. **Copy for agent** copies a picture of the page and a description of your marks the same way. The agent link, where a coding agent reads your marks on your own web page, is in no store build. [Draw for your coding agent](/draw-for-coding-agents/) explains it.

## Does it work on iPad, Mac, Windows and Chromebook?

- iPad: yes, in Safari, through the PageInk app. iPadOS 17 or later.
- Mac: yes, in Chrome, Edge and Firefox, and in Safari through the same app. Safari needs macOS 14 or later.
- Windows and Linux: yes, in Chrome, Edge and Firefox. A pen on a Windows touch screen writes like Apple Pencil.
- Chromebook: PageInk is a Chrome extension, so it runs in Chrome on ChromeOS as on other computers. Touch screens and pens other than Apple Pencil have been tested with synthetic input only. [Writing with a pen on Windows or a Chromebook](/pen-on-windows-chromebook/) has the steps.
- Android: Firefox for Android 142 or later can run it.

Chrome and Edge 119 or later, and Firefox 140 or later, are needed.

## Can I write with a finger or a mouse?

Yes. With a mouse or a trackpad, turn on Draw and write. With a finger, turn on Draw, then tap the finger on the bar, a hand with one finger up. One finger then writes and two fingers scroll. For a quick mark with the mouse, hold Alt and drag.

## Can I get my notes out?

Yes. The **More** menu on the bar has **Save as image**, **Save notes as Markdown**, **Copy for chat** and **Print**. The Library in the settings lists every page you wrote on and exports an archive of everything.

## What does PageInk not do?

- It does not turn handwriting into typed text.
- It does not type text onto the page.
- It does not share notes or comments with other people. Your ink shows only in your own browser.
- It does not have a Save as PDF button. Use Save as image, Save notes as Markdown or Print.
- It does not run in Chrome, Edge or Firefox on an iPad or an iPhone, since those cannot run extensions.
- It does not work inside other apps, such as Apple's Pages, Notes or Books. It works on web pages in a browser.
- Ink written in a private window is not saved unless you allow it in the settings.

## How does PageInk compare with other tools?

The [comparison page](/compare/) has a table of PageInk and other tools for marking up pages. It also links to individual comparisons with Page Marker, Web Highlights, Weava, Readwise Reader, Hypothesis, Kami and Safari's own Markup.
