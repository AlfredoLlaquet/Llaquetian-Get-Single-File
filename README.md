# Llaquetian Get Single File

Created and directed by **Alfredo Llaquet-Alsina**. Implemented by **ChatGPT**.

Save the ChatGPT conversation you have open in Firefox as **one HTML file you can read and search offline**. In a long chat, Firefox may have only a handful of messages on the page at once. This extension scrolls back to the beginning for you and copies each message as it comes into view.

Alfredo Llaquet-Alsina's Firefox extension is a fork of Gildas Lormeau's SingleFile. [Visit the parent project](https://github.com/gildas-lormeau/SingleFile).

## Install in Firefox

1. **Download the extension.** [Download the project ZIP](https://github.com/AlfredoLlaquet/Llaquetian-Get-Single-File/archive/refs/heads/main.zip) and extract it to a folder you can find again.
2. **Open Firefox's add-on loader.** Type `about:debugging#/runtime/this-firefox` in the address bar and press Enter.
3. **Click “Load Temporary Add-on.”** Open the extracted folder and select the file named `manifest.json`. If you already have the packaged **Firefox test ZIP**, choose that ZIP directly and skip extraction.
4. **Find the button.** Open Firefox's **Extensions** menu and look for **Llaquetian Get Single File**. To keep it on the toolbar, open the menu next to its name and choose **Pin to Toolbar**. If you also use SingleFile, hovering over the fork's button shows **Save page with Llaquetian Get Single File** in English.

This is a temporary installation. After restarting Firefox, repeat steps 2 and 3. Your saved HTML files stay on your computer. You can install the fork and the original SingleFile in either order. Each has its own settings, and the original keeps its keyboard shortcuts.

## Save a conversation

1. Open a ChatGPT conversation in desktop Firefox. Give the latest reply time to finish.
2. Click **Llaquetian Get Single File**. Keep the conversation tab in front and let the extension scroll. A pause at the top gives earlier messages time to load. With the default settings, a small panel shows the number of messages collected. A chat with hundreds of messages can take a few minutes.
3. Wait for Firefox to finish downloading the HTML file. Open it from **Downloads**, even after disconnecting from the internet. Use **Ctrl+F** to search the entire file, or **Command+F** on a Mac.

You can start from the middle or the end of the chat. The extension restores your reading position when it finishes. To cancel while it is scrolling, press **Esc** or click the extension button again.

## What goes into the file

The file contains the conversation title and the displayed exchange in reading order. Your messages and ChatGPT's replies have speaker headings. Code blocks, lists, tables, links, and available inline images retain their place in the exchange.

The archive follows the reply branch you have open. A different regenerated reply can be saved by selecting that branch and saving again. The conversation sidebar and unsent drafts are excluded. Linked downloads, unopened attachments, and interactive tools may still need the original website. An image preview and its underlying attachment are separate things.

If Firefox shows a capture error, keep the conversation open, let the messages finish loading, and start the save again. When the extension detects missing messages or cannot establish their order, it stops before writing a partial conversation.

## Nerd Section

### Scope and capture commands

The conversation collector runs on desktop Firefox. The toolbar button and a manual full-page save invoke it on eligible ChatGPT pages. A shortcut that saves a selection will use the collector when there is no selection. Explicit selection, frame, CSS-selector, and raw-page captures keep their SingleFile meanings. Automatic saves have their own upstream capture path. Whole-page saves on ordinary websites continue to use SingleFile.

The fork's commands are available without preassigned shortcuts. To give one a shortcut, open `about:addons`, use the gear menu, and choose **Manage Extension Shortcuts**. In the two-installation-order Firefox test, the original kept **Ctrl+Alt+S** and **Ctrl+Shift+U** on Linux. In either order, clicking the original, the fork, and the original again saved 5, 24, and 5 messages respectively from the same tab, preserving its position after each save. Each add-on retained its own settings profile.

| Address on `chatgpt.com` or the legacy `chat.openai.com` host | Recognition |
| --- | --- |
| `/c/<id>` | Saved conversation |
| `/uc/<id>` | Signed-out conversation |
| `/g/<id>/c/<id>` | Conversation inside a project or custom GPT |
| `/share/<id>` | Shared conversation as displayed to the viewer |
| `/` or `/g/<id>` | Only when the page contains visible conversation messages, including a temporary chat at the home address |

Recognition requires HTTPS. Query parameters and fragments can accompany these paths. A particular page must still render a recognized conversation layout.

### How the scroll capture works

1. The content script finds the active conversation and its scrollable container. It recognizes the current ordered transcript list, paired prompt-and-reply units in the ChatGPT timeline, and older numbered conversation turns. Firefox can report negative scroll positions in a reverse-direction timeline.
2. The collector records the original position, scrolls to the oldest rendered history, and gives older batches time to appear. It then advances by about 55% of the viewport per step. Overlap lets the collector recognize a message again before its neighbor disappears.
3. It copies a message into a separate document while the live elements still exist. A mutation observer detects text and media arriving later. Stable message identifiers, an available turn number, and observed neighbors establish identity and reading order. Repeated prompts with identical text remain separate messages.
4. It checks numbered continuity, the ordering constraints, and the messages visible before scrolling. A changed conversation, an active reply, an empty or busy message that fails to load, ambiguous ordering, a hidden tab, or a stalled sweep can stop the capture. The collector disconnects its observer and restores the reading position on completion or cancellation.
5. The assembled document goes through SingleFile's normal resource embedding, filename, and download pipeline. The default output is plain HTML with local reading styles. The extension displays the title and speaker headings independently of ChatGPT's interface.

A stable unnumbered starting edge is observed for 8.5 seconds to allow history to arrive. Readiness and stalled-scroll checks generally allow 15 seconds. The collector has a one-hour overall limit. ChatGPT does not always publish a total message count or an explicit end-of-history marker. A batch that arrives after the edge has appeared stable can therefore escape detection.

### Formatting, media, and privacy

The collector reads the rendered conversation locally. It uses no private conversation API, session tokens, or separate API key. It does not submit prompts, edit messages, or read other conversations. The downloaded file can contain everything you and ChatGPT displayed in the active branch.

Images selected by Firefox are captured from their current source. Temporary blob images are copied while their URLs are valid when the browser permits it. The collector also attempts to preserve readable canvases and rendered math. SingleFile embeds ordinary accessible resources according to the active profile. Media that never renders, expired or inaccessible downloads, playable applications, and hidden reply branches cannot be reconstructed from their preview alone. Links to external pages keep their destinations.

The default destination is a local download. Existing SingleFile profiles can select compression, the page editor, or an external destination such as Google Drive or WebDAV. The fork uses the selected profile. It adds no new Firefox permissions for ChatGPT capture. [Upstream privacy policy](https://github.com/gildas-lormeau/SingleFile/blob/main/privacy.md) · [SingleFile documentation](https://github.com/gildas-lormeau/SingleFile#readme).

### Build, verification, and maintenance

The first fork build is **1.43.0.1**, based on SingleFile **1.43.0** at revision **3b7679f** and the locked **single-file-core 1.21.0**. It uses Firefox Manifest V2 and the independent add-on ID `llaquetian-get-single-file@extensions.thecrumbs.org`. Firefox loads the checked-in runtime from `lib/`. An ordinary installation from this repository needs no compiler, Node.js, or terminal.

This distribution is unsigned. A persistent installation in standard Firefox requires a Mozilla-signed build of this fork. [Mozilla's installation guide](https://extensionworkshop.com/documentation/develop/temporary-installation-in-firefox/).

For a development build, use Node.js 26 with npm, Bash, and the `zip` command. Run the following in the repository root.

```sh
./build-extension.sh --keyless
npm test
npx eslint .
```

The build uses the dependency lockfile and Rollup. It produces `singlefile-extension-firefox.zip` for the Firefox loader and `singlefile-extension-source.zip` with corresponding source, build inputs, tests, and notices. The keyless build needs no publisher credentials. [Full build instructions](README-BUILD.md).

The end-to-end harness drives Firefox's actual toolbar and opens the downloaded HTML. It requires Python, Selenium, OpenSSL, Firefox, and geckodriver. It serves a synthetic conversation on the loopback interface in a disposable profile. [Firefox test harness](test/firefox-chatgpt.py) · [Virtualized conversation fixture](test/fixtures/chatgpt-scroll.html).

```sh
python3 test/firefox-chatgpt.py singlefile-extension-firefox.zip
```

The following checks used desktop Firefox 161.0 on December 1, 2026. [Verification record and complete file map](BETTER_AGENTS.md#verification).

| What was tested | What Firefox saved |
| --- | --- |
| Live, signed-out ChatGPT conversation | All four messages with the correct speakers when reopened offline. A second live check retained all 40 numbered lines of a reply's code block and its final line marker. |
| Controlled conversation with 24 messages that disappeared as the page scrolled | Upstream SingleFile saved messages 9–13. The fork saved all 24 in order, including two identically worded prompts. |
| Delayed text, empty shells, a reverse-scrolling timeline that added two older batches, and an ordered transcript list | All 24 messages from each layout, including code, a table, a resolved link, and embedded HTTPS and temporary blob images |
| Longer controlled conversations | All 120 messages in the first stress test. A 240-message chat with 1,701 paragraphs and 12 multi-screen replies took 68 seconds and returned to the exact position inside message 138. |
| 500 messages, scrolling forward | 500/500 in order in 85 seconds, with at most six mounted at once |
| 500 messages, reverse-scrolling timeline | 500/500 in order in 122 seconds, with at most eight mounted at once. Nine batches of 50 earlier messages arrived during capture. |
| Missing numbered turn, reply still streaming, canceled save, and navigation to another conversation | Each stopped before writing a partial HTML file |
| Route recognition | A guest conversation at `/uc/<id>` retained all 24 test messages. An empty ChatGPT homepage saved as an ordinary page. |
| Standard SingleFile commands | The ordinary page retained its nested frame and embedded image. The selection and frame commands each saved the requested content. |

Both 500-message downloads preserved seven 60-paragraph replies and four identically worded prompts in their correct positions. The tests compared every message and paragraph after reopening the HTML and verified that the tab returned to its original position. Times are observations on those fixtures. Actual duration depends on reply length, window size, and how quickly ChatGPT reveals earlier history.

| Source | Responsibility |
| --- | --- |
| [Conversation collector](src/core/content/chatgpt-conversation.js) | Site recognition, scrolling, message identity, media snapshots, order checks, and static HTML |
| [Content save path](src/core/content/content.js) | Selects the capture mode and passes the result to SingleFile |
| [Progress display](src/ui/content/content-ui.js) | Displays the collected-message count in the existing save panel |
| [Extension manifest](manifest.json) | Declares the Firefox identity, permissions, browser actions, and entry points |
| [Maintenance guide](BETTER_AGENTS.md) | Documents architecture, file ownership by function, decisions, directives, and test evidence |

This is an independent fork. All commits and pull requests stay in Alfredo Llaquet-Alsina's repository. **We never send commits upstream.** The parent remains the source of SingleFile and can be consulted or fetched for changes.

### License and credits

SingleFile and this fork use the GNU Affero General Public License, version 3 or later. This fork added Firefox ChatGPT conversation capture on December 1, 2026. Gildas Lormeau and the upstream contributors retain their credits. [Project license](LICENSE) · [Upstream contributors](contributors.md).

Bundled components retain their own terms, including MIT notices for parsing libraries, the BSD 3-Clause terms for zip.js, and Apache License 2.0 for Mozilla Readability. The upstream icon is by Kiranshastry via Flaticon and is licensed under Creative Commons Attribution 3.0. [Third-party notices](THIRD_PARTY_NOTICES.txt) · [Readability license](src/lib/readability/LICENSE-2.0.txt) · [Icon creator](https://www.flaticon.com/authors/kiranshastry) · [Icon license](https://creativecommons.org/licenses/by/3.0/).
