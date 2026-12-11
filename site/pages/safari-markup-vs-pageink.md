# Safari Markup compared with PageInk

Safari's built in Markup lets you annotate a web page and save the result as a PDF file. PageInk writes on the live page, and your notes come back the next time you open it. They do different jobs, and you can use both. The Markup steps below are from [Apple's iPad guide](https://support.apple.com/guide/ipad/annotate-and-save-a-webpage-as-a-pdf-ipad1696a4e7/ipados), checked on 7 December 2026. PageInk is not made by Apple.

## What does Safari Markup do?

Apple's guide for current iPadOS describes these steps:

- In Safari, go to the page and tap the Share button.
- Tap **View More**, then tap **Markup**.
- Use the tools to annotate the page.
- Tap the done button, then tap **Save File To**.
- Enter a name for the file and tap **Save**.

Apple's guide for iPadOS 17 has **Markup** right after the Share button, with no **View More** step.

You end up with a PDF file of the page with your marks. It is good for a copy you want to keep, send, hand in or print, and it needs nothing to install.

## What does PageInk do?

PageInk adds a pen to Safari itself. You write on the page you are reading, and nothing is exported first. When you open the page again, your ink is back on the same words. Each note is tied to the text, block or picture under it. If a passage is gone, its note waits in a **Moved notes** tray on that page. [Why notes stay on the page after a reload](/notes-stay-after-reload/) explains how.

## Side by side

|                                                     | Safari Markup                                      | PageInk                                                           |
| --------------------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------- |
| Cost                                                | Built into Safari, no separate app                 | Free, with no paid plan                                           |
| Account needed                                      | No                                                 | No                                                                |
| Where notes are kept                                | In the PDF file you save                           | On your device, with an optional copy in your own cloud or folder |
| Handwriting with a pen                              | Yes, with the Markup tools, on a copy of the page  | Yes, on the live page. Apple Pencil writes with no switch         |
| Highlights on text                                  | You draw over the copy with the Markup tools       | Yes. A straight line over text becomes a highlight on those words |
| Notes back on the same words after the page changes | The file stays as it was. You open the saved file  | Yes, or the note waits in a tray with its words                   |
| PDFs                                                | It makes a PDF of the page                         | Yes, written on in its own PDF viewer                             |
| Browsers and devices                                | Safari on iPad, as Apple's iPad guide describes it | Chrome, Edge, Firefox, and Safari on iPad and Mac                 |
| Open source and licence                             | No, it is part of Safari                           | Yes, AGPL-3.0                                                     |
| Steps before writing                                | Share, then Markup                                 | None with Apple Pencil once set up                                |
| A file to send                                      | Yes, a PDF                                         | An image or Markdown, or Print                                    |

## Which one should I use?

- Use Markup when you want one file of the whole page to send, hand in or print.
- Use PageInk when you read the same page more than once and want your notes waiting there.
- Use both when you want a live page to read and a copy to share.

## How do I set up PageInk?

Install the free app from the [App Store](https://apps.apple.com/app/id6837846057), then turn on its extension and allow it on every website. The full steps, for iPadOS 17 and later, are in [how to write on a website with Apple Pencil](/apple-pencil-safari/).

## What PageInk cannot do

- It does not have a Save as PDF button. Use **Save as image** or **Save notes as Markdown** from the **More** menu, or **Print**, or use Markup. Printing from PageInk on an iPad has not been checked on a real device.
- It does not turn handwriting into text.
- It writes on a PDF only in its own PDF viewer, not in Safari's. Since version 0.2.3, a PDF you open in Safari goes to that viewer by itself, in the same tab. This has been checked on the iPad simulator, not yet on a real iPad.

## Where are PageInk notes kept?

On your iPad, in the app's own storage, and **Notes** in the app lists every page. There is no account. The app talks to no one until you connect a cloud. [The Apple Pencil guide](/apple-pencil-safari/) says how to keep a copy.

To annotate pages on iPad step by step, read [how to annotate a web page on iPad](/annotate-web-pages-ipad/). The [comparison page](/compare/) puts PageInk next to other tools too, and [screenshot or live page](/screenshot-vs-live-page/) compares a marked up screenshot.
