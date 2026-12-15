---
title: Web Embed
description: Put a website on the canvas or connect HTML screens into a clickable prototype.
---

Open the drawing menu and choose **Web Embed**. Choose **Website** to show
a live page or **HTML** to build a screen in the drawing.

Click the center of an embed to interact with it. Click outside to return
to the canvas. To change the content, select the embed near its edge and
choose **Edit embed** at the bottom of the canvas.

You can also [ask an AI client to create a clickable prototype](/docs/mcp/#connect-html-screens).
Describe the screens and what each button should do. The client can write
the HTML and connect the screens in one call.

## Connect two screens

1. In **HTML**, paste the following and click **Insert embed**.

   ```html
   <h1>Packing list</h1>
   <label><input type="checkbox"> Water bottle</label>
   ```

2. Open **Web Embed** again and make a second HTML screen.

   ```html
   <h1>Weekend trip</h1>
   <button id="pack">Start packing</button>
   ```

3. Under **Button destinations**, choose **Packing list** next to **Start
   packing**. You can also use **Pick on canvas** and click the destination.
4. Insert the screen, click its center, then click **Start packing**.
   The canvas moves to the checklist. Guests with a view link can try it too.

Use a short heading on each screen to make it easy to find. Give each
button a unique HTML `id` so you can change its text without losing the
destination. If buttons share a label and lack unique IDs, editing the
HTML clears their links. Each screen can have up to 100 links to other HTML screens in
the same drawing. If you delete a destination or turn it into a website,
edit the source screen to choose a new destination or **No destination**.

HTML screens accept up to 64,000 characters, including CSS in a `style`
tag or attribute. Excaliself filters the markup and blocks user scripts,
remote resources, external navigation and form submissions. A checkbox
or text field keeps its state only while that screen stays loaded in your
browser. Other viewers have their own state.

**Anyone who can open the drawing can read the original HTML.** Leave
passwords, tokens and other secrets out of the source.

## Embed a website

Enter an HTTPS address and choose **Load preview** to try it before you
insert it. Once inserted, the page loads from the website in each viewer's
browser. For sites added by an administrator, use the final URL. Redirects
to another origin are blocked. The sandbox blocks form submissions and
limits access to browser storage. If you need to sign in, open the site
in its own tab. Your session may be unavailable in the embed, depending
on the site and your browser’s cookie settings.

Excaliself supports Excalidraw's built-in providers and the HTTPS sites
`excaliself.com` and `www.excaliself.com`. If the editor says a site
isn't enabled, ask your administrator to add its origin to
[`EMBED_ORIGINS`](/docs/environment/#website-embeds).

Some sites refuse to load inside another page even when enabled here.
In that case, add a regular link to the drawing. Buttons in a live
website cannot be assigned canvas destinations.
