// SPDX-License-Identifier: AGPL-3.0-or-later
// Llaquetian Get Single File, 2026-12-01.
/* global document, URL */

const TIMELINE = "[data-app-action-timeline-scroll]";
const UNITS = [
	"[data-content-search-unit-key]", "[data-chatgpt-search-unit-key]", "[data-chatgpt-search-message-ids]",
	"[data-testid^='conversation-turn-']", "[data-turn-id][data-turn]", "li[data-message-role]", "[data-message-author-role]",
	"[data-user-message-bubble]", "[data-response-body]", "[data-assistant-markdown]"
].join(",");
const STREAMING = [
	"[data-testid='stop-button']", "[data-testid='stop-generating-button']", "[data-talvt-turn-state='streaming']",
	"[data-message-streaming='true']", "[data-is-streaming='true']"
].join(",");
const MEDIA = "img[src],img[srcset],picture,video,audio,math,svg,canvas";
const EDGE_WAIT = 8500; // Older history can arrive in batches several seconds apart, without a loading marker.
const READY_WAIT = 15000;
const MAX_DURATION = 60 * 60 * 1000;

export function isChatGPTConversation(value, doc) {
	try {
		const url = new URL(value);
		if (url.protocol != "https:" || !["chatgpt.com", "chat.openai.com"].includes(url.hostname)) {
			return false;
		}
		if (/^\/(?:(?:uc|c|share)\/[^/]+|g\/[^/]+\/c\/[^/]+)\/?$/.test(url.pathname)) {
			return true;
		}
		if (doc && /^\/(?:g\/[^/]+\/?)?$/.test(url.pathname)) {
			const root = conversationRoot(doc);
			return root != doc.body && getNodes(root).some(node => node.matches(UNITS) && isDisplayed(node) && describe(node).key);
		}
		return false;
	} catch {
		return false;
	}
}

function isDisplayed(element) {
	return !element.closest("[hidden],[inert],[aria-hidden='true']") && element.getClientRects().length > 0 &&
		element.ownerDocument.defaultView.getComputedStyle(element).visibility == "visible";
}

function conversationRoot(doc) {
	const mains = Array.from(doc.querySelectorAll("main,[role='main']")).filter(isDisplayed);
	const main = mains.find(node => node.matches("[data-slot='conversation']")) || mains[0] || doc.body;
	const timelines = Array.from(main.querySelectorAll(TIMELINE)).filter(isDisplayed);
	return timelines.find(node => node.getAttribute("role") == "region") || timelines[0] ||
		Array.from(main.querySelectorAll("ol[data-conversation-transcript]")).find(isDisplayed) || main;
}

function getNodes(root) {
	if (root.matches("ol[data-conversation-transcript]")) {
		return Array.from(root.children).filter(node => node.matches("li[data-message-role]"));
	}
	const units = Array.from(root.querySelectorAll(UNITS)).filter(node =>
		!node.parentElement.closest(UNITS) && !node.closest("aside,nav,form,dialog,[role='navigation'],[role='dialog']"));
	// A virtualizer can reserve a turn before it inserts the prompt or answer units.
	for (const shell of root.querySelectorAll("[data-turn-key]")) {
		if (!shell.querySelector(UNITS)) {
			units.push(shell);
		}
	}
	return units;
}

function describe(node) {
	const attr = name => node.getAttribute(name);
	const nested = name => attr(name) || node.querySelector("[" + name + "]")?.getAttribute(name);
	const unitKey = attr("data-content-search-unit-key") || attr("data-chatgpt-search-unit-key");
	const turnKey = node.closest("[data-turn-key]")?.getAttribute("data-turn-key");
	const role = attr("data-turn") || attr("data-message-role") || nested("data-message-author-role") ||
		unitKey?.split(":").pop() || nested("data-conversation-role") || (node.matches("[data-user-message-bubble]") ? "user" : undefined) ||
		(node.matches("[data-response-body],[data-assistant-markdown]") || node.querySelector("[data-testid='generated-image-gallery']") ? "assistant" : "message");
	const match = /^conversation-turn-(\d+)$/.exec(attr("data-testid"));
	const ordinal = match ? Number(match[1]) : undefined;
	const ids = nested("data-chatgpt-search-message-ids");
	const messageId = attr("data-turn-id") || nested("data-message-id") || ids?.split(/[\s,;"[\]]+/).find(Boolean) ||
		nested("data-chatgpt-selection-message-id") ||
		(node.matches("li[data-message-role]") && node.id);
	const identities = [messageId, role == "user" && turnKey, unitKey].filter(id => id && !id.startsWith("fallback-turn-"));
	const aliases = identities.map(id => role + ":" + id);
	if (ordinal !== undefined) {
		aliases.unshift("turn:" + ordinal);
	}
	return { node, role, aliases, key: aliases[0], ordinal, identity: identities[0], testId: match?.[0] };
}

function getScroller(doc, root, first) {
	let fallback;
	for (let node = first.parentElement; node; node = node.parentElement) {
		const overflow = doc.defaultView.getComputedStyle(node).overflowY;
		if (node.clientHeight && (node.matches(TIMELINE) || /^(auto|scroll|overlay)$/.test(overflow))) {
			fallback ||= node;
			if (node.scrollHeight > node.clientHeight + 1) {
				return node;
			}
		}
	}
	const page = doc.scrollingElement;
	return page.scrollHeight > page.clientHeight + 1 ? page : fallback || (root.matches(TIMELINE) ? root : page);
}

function scrollView(doc, element) {
	const reversed = doc.defaultView.getComputedStyle(element).flexDirection == "column-reverse" || element.scrollTop < 0;
	return {
		get size() { return element.clientHeight; },
		get max() { return Math.max(0, element.scrollHeight - element.clientHeight); },
		get position() { return Math.max(0, Math.min(this.max, element.scrollTop + (reversed ? this.max : 0))); },
		get top() { return element == doc.scrollingElement ? 0 : element.getBoundingClientRect().top + element.clientTop; },
		move(position) {
			element.scrollTo({ top: position - (reversed ? this.max : 0), behavior: "instant" });
		}
	};
}

function visibleEntries(root, view, knownKeys) {
	const top = view.top, size = view.size, margin = size / 4;
	const entries = [];
	for (const node of getNodes(root)) {
		if (!isDisplayed(node)) {
			continue;
		}
		const rect = node.getBoundingClientRect();
		const offset = rect.top - top;
		if (rect.bottom >= top - margin && offset <= size + margin) {
			const entry = describe(node);
			// A user bubble and its enclosing search unit can be two projections of the same message.
			const known = new Set(entry.aliases.map(alias => knownKeys.get(alias)).filter(Boolean));
			if (known.size > 1) {
				throw new Error("ChatGPT changed message identities during capture. The archive was stopped.");
			}
			entry.key = known.values().next().value || entry.key;
			entry.aliases.forEach(alias => knownKeys.set(alias, entry.key));
			entries.push({ ...entry, offset, onScreen: rect.bottom > top && offset < size });
		}
	}
	return entries.sort((a, b) => a.offset - b.offset);
}

const DISCARD = [
	"script", "style", "link", "meta", "base", "template", "noscript", "object", "embed", "iframe", "frame",
	"input", "select", "textarea", "animate", "set", "animateMotion", "animateTransform", "[hidden]", "[inert]", "[role='toolbar']", "[role='progressbar']",
	"[data-message-content-controls]", "[data-message-attribution]", ":is(h1,h2,h3,h4,h5,h6)[data-conversation-role]", ".sr-only",
	"button[data-testid$='turn-action-button']", "button[aria-label^='Copy ' i]", "button[aria-label='Copy' i]",
	"button[aria-label^='Regenerate' i]", "button[aria-label^='Edit message' i]", "button[aria-label^='Share prompt' i]",
	"button[aria-label^='Good response' i]", "button[aria-label^='Bad response' i]", "button[aria-label^='Read aloud' i]"
].join(",");

function allowedLink(value, base, isImage) {
	try {
		const protocol = new URL(value, base).protocol;
		return ["https:", "http:", "mailto:", "tel:", "ftp:"].includes(protocol) ||
			(isImage && (protocol == "blob:" || (protocol == "data:" && /^data:image\//i.test(value.trim()))));
	} catch {
		return false;
	}
}

async function inlineBlob(url, doc, image, signal) {
	try {
		const response = await doc.defaultView.fetch(url, { signal });
		if (!response.ok) {
			throw new Error("Image is unavailable");
		}
		const blob = await response.blob();
		return await new Promise((resolve, reject) => {
			const reader = new doc.defaultView.FileReader();
			reader.onload = () => resolve(reader.result);
			reader.onerror = () => reject(reader.error);
			reader.readAsDataURL(blob);
		});
	} catch {
		signal?.throwIfAborted();
		// In Firefox a content script can sometimes draw a same-origin image even when it cannot read its blob.
		const canvas = doc.createElement("canvas");
		canvas.width = image.naturalWidth;
		canvas.height = image.naturalHeight;
		if (canvas.width && canvas.height) {
			try {
				canvas.getContext("2d").drawImage(image, 0, 0);
				return canvas.toDataURL();
			} catch { /* SingleFile can still try to resolve the original URL. */ }
		}
		return url;
	}
}

async function snapshot(entry, archive, blobs, signal) {
	const node = entry.node;
	const clone = archive.importNode(node, true);
	const liveImages = node.querySelectorAll("img");
	await Promise.all(Array.from(clone.querySelectorAll("img"), async (image, i) => {
		const live = liveImages[i];
		const url = live.currentSrc || live.getAttribute("data-src") || live.src;
		if (url) {
			if (url.startsWith("blob:")) {
				if (!blobs.has(url)) {
					blobs.set(url, inlineBlob(url, node.ownerDocument, live, signal));
				}
				image.setAttribute("src", await blobs.get(url));
			} else {
				image.setAttribute("src", url);
			}
			image.removeAttribute("srcset");
			image.closest("picture")?.querySelectorAll("source").forEach(source => source.remove());
			image.removeAttribute("loading");
		}
	}));
	const canvases = node.querySelectorAll("canvas");
	Array.from(clone.querySelectorAll("canvas")).forEach((canvas, i) => {
		try {
			const image = archive.createElement("img");
			image.src = canvases[i].toDataURL();
			image.alt = canvas.getAttribute("aria-label") || "Canvas";
			canvas.replaceWith(image);
		} catch { /* Preserve any fallback content supplied by the page. */ }
	});
	clone.querySelectorAll(DISCARD).forEach(element => element.remove());
	for (const katex of clone.querySelectorAll(".katex")) {
		if (katex.querySelector("math")) {
			katex.querySelector(".katex-html")?.remove();
		}
	}
	for (const hidden of clone.querySelectorAll("[aria-hidden='true']")) {
		const content = "math,img,canvas,video,audio,svg[aria-label],svg[role='img']";
		if (!hidden.matches(content) && !hidden.querySelector(content) && !hidden.closest(".katex")) {
			hidden.remove();
		}
	}
	for (const element of clone.querySelectorAll("*")) {
		for (const attribute of Array.from(element.attributes)) {
			const name = attribute.name.toLowerCase();
			if (name.startsWith("on") || ["autofocus", "autoplay", "contenteditable", "formaction", "srcdoc"].includes(name) ||
				((name == "href" || name == "xlink:href") && !allowedLink(attribute.value, node.ownerDocument.baseURI, element.localName == "image"))) {
				element.removeAttribute(attribute.name);
			}
		}
	}
	for (const interactive of clone.querySelectorAll("button,[role='button'],form")) {
		if (interactive.textContent.trim() || interactive.querySelector("img,math,video,audio,canvas,svg[role='img']")) {
			interactive.replaceWith(...interactive.childNodes);
		} else {
			interactive.remove();
		}
	}
	const textLength = clone.textContent.trim().length, mediaCount = clone.querySelectorAll(MEDIA).length;
	if (!textLength && !mediaCount) {
		return;
	}
	const article = archive.createElement("article");
	article.setAttribute("data-message-author-role", entry.role);
	if (entry.testId) {
		article.setAttribute("data-testid", entry.testId);
	}
	if (entry.identity) {
		article.setAttribute("data-message-id", entry.identity);
	}
	const heading = archive.createElement("h2");
	heading.textContent = { user: "You", assistant: "ChatGPT" }[entry.role] || entry.role;
	const body = archive.createElement("div");
	body.className = "message-body";
	body.append(...clone.childNodes);
	article.append(heading, body);
	return { article, textLength, mediaCount };
}

function newArchive(doc) {
	const archive = doc.implementation.createHTMLDocument(doc.title || "ChatGPT conversation");
	archive.documentElement.lang = doc.documentElement.lang || "en";
	const base = archive.createElement("base");
	base.href = doc.baseURI;
	const charset = archive.createElement("meta");
	charset.setAttribute("charset", "utf-8");
	const style = archive.createElement("style");
	style.textContent = `
		:root { color-scheme: light dark; font: 16px/1.55 system-ui, sans-serif }
		body { max-width: 54rem; margin: 0 auto; padding: 1.5rem; overflow-wrap: anywhere }
		h1 { font-size: 1.6rem } article { padding: 1rem 0; border-top: 1px solid GrayText }
		article > h2 { font-size: 1rem; margin: 0 0 .6rem }
		article[data-message-author-role="user"] .message-body, .whitespace-pre-wrap { white-space: pre-wrap }
		img, video, svg { max-width: 100%; height: auto } pre { padding: .8rem; overflow: auto; white-space: pre }
		pre, code { font-family: ui-monospace, monospace } table { border-collapse: collapse }
		th, td { padding: .3rem .6rem; border: 1px solid GrayText }
		blockquote { margin-inline: 0; padding-inline-start: 1rem; border-inline-start: .2rem solid GrayText }
	`;
	archive.head.prepend(charset, base);
	archive.head.append(style);
	const heading = archive.createElement("h1");
	heading.textContent = archive.title;
	archive.body.append(heading);
	return archive;
}

// Each pair of neighboring messages seen together supplies an ordering constraint.
// Pinned distant rows may appear before the scroll reaches the intermediate rows.
function orderedMessages(records) {
	const numbered = Array.from(records.values()).filter(record => record.ordinal !== undefined).sort((a, b) => a.ordinal - b.ordinal);
	for (let i = 0; i < numbered.length; i++) {
		if (i ? numbered[i].ordinal != numbered[i - 1].ordinal + 1 : numbered[i].ordinal > 1) {
			throw new Error("ChatGPT did not render all numbered conversation turns. The archive was stopped.");
		}
		if (i) {
			numbered[i - 1].next.add(numbered[i].key);
		}
	}
	const incoming = new Map(Array.from(records.keys(), key => [key, 0]));
	for (const { next } of records.values()) {
		for (const key of next) {
			incoming.set(key, incoming.get(key) + 1);
		}
	}
	const ready = Array.from(records.keys()).filter(key => !incoming.get(key));
	const ordered = [];
	while (ready.length == 1) {
		const record = records.get(ready.pop());
		ordered.push(record.article);
		for (const key of record.next) {
			const count = incoming.get(key) - 1;
			incoming.set(key, count);
			if (!count) {
				ready.push(key);
			}
		}
	}
	if (!ordered.length || ordered.length != records.size) {
		throw new Error("ChatGPT did not show enough overlapping messages to verify their order. The archive was stopped.");
	}
	return ordered;
}

export async function collectChatGPTConversation({ doc = document, signal, onProgress } = {}) {
	const url = new URL(doc.location.href), win = doc.defaultView, started = Date.now();
	const wait = ms => new Promise(resolve => win.setTimeout(resolve, ms));
	let root, view, conversationId, lastMutation = 0;
	function activeConversationId() {
		const owner = root.closest("[data-conversation-id]") || root.querySelector("[data-web-mobile-conversation][data-conversation-id]");
		return owner?.getAttribute("data-conversation-id");
	}
	function sameConversation() {
		return doc.location.pathname == url.pathname && doc.location.origin == url.origin && doc.location.search == url.search &&
			(!root || (root.isConnected && (!conversationId || activeConversationId() == conversationId)));
	}
	function check() {
		signal?.throwIfAborted();
		if (doc.hidden) {
			throw new Error("ChatGPT needs a visible tab to render its messages. Keep the conversation in the foreground while saving.");
		}
		if (!sameConversation()) {
			throw new Error("The ChatGPT conversation changed during capture. The archive was stopped.");
		}
		if (Date.now() - started > MAX_DURATION) {
			throw new Error("ChatGPT did not finish loading the conversation within one hour. The archive was stopped.");
		}
		if (Array.from(doc.querySelectorAll(STREAMING)).some(isDisplayed)) {
			throw new Error("ChatGPT is still responding. Save the conversation after the response finishes.");
		}
	}
	onProgress?.(0);
	let first;
	while (!first) {
		check();
		root = conversationRoot(doc);
		first = getNodes(root).find(isDisplayed);
		if (!first) {
			if (Date.now() - started > READY_WAIT) {
				throw new Error("No recognized ChatGPT messages appeared. Open a conversation and wait for its messages to load.");
			}
			await wait(200);
		}
	}
	const scroller = getScroller(doc, root, first);
	conversationId = activeConversationId();
	view = scrollView(doc, scroller);
	const originalRaw = scroller.scrollTop, originallyAtEnd = view.max - view.position <= 2;
	const knownKeys = new Map();
	const readWindow = () => visibleEntries(root, view, knownKeys);
	const initialEntries = readWindow().filter(entry => entry.onScreen);
	const origin = initialEntries.find(entry => entry.key);
	const records = new Map(), blobs = new Map(), scanned = new WeakMap();
	const archive = newArchive(doc);
	const observer = new win.MutationObserver(changes => {
		lastMutation = Date.now();
		for (const change of changes) {
			let node = change.target.nodeType == 1 ? change.target : change.target.parentElement;
			while (node && node != root) {
				scanned.delete(node);
				node = node.parentElement;
			}
		}
	});
	observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true,
		attributeFilter: ["src", "srcset", "aria-busy", "data-testid", "data-message-id", "data-content-search-unit-key", "data-chatgpt-search-message-ids", "data-talvt-turn-state"] });

	async function settle() {
		const start = Date.now();
		do {
			await wait(65);
			check();
		} while (Date.now() - start < 130 || (Date.now() - lastMutation < 100 && Date.now() - start < 1200));
	}

	async function capture() {
		const start = Date.now();
		const oldCount = records.size;
		while (true) {
			check();
			const entries = readWindow();
			const sequence = [];
			let waiting = !entries.some(entry => entry.onScreen);
			for (const entry of entries) {
				const { node, key, identity, ordinal } = entry;
				if (!key || node.matches("[data-turn-key]") && !node.matches(UNITS) ||
					node.matches("[aria-busy='true']") || node.querySelector("[aria-busy='true'],[role='progressbar']")) {
					waiting ||= entry.onScreen;
					continue;
				}
				let record = records.get(key);
				if (record && ordinal !== undefined && record.identity && identity && record.identity != identity) {
					throw new Error("A numbered ChatGPT turn changed identity during capture. The archive was stopped.");
				}
				if (scanned.get(node) != key) {
					const copy = await snapshot(entry, archive, blobs, signal);
					if (copy) {
						scanned.set(node, key);
						if (!record) {
							record = { key, ordinal, identity, next: new Set(), ...copy };
							records.set(key, record);
						} else if (copy.textLength >= record.textLength && copy.mediaCount >= record.mediaCount) {
							Object.assign(record, copy);
						}
					}
				}
				if (record) {
					record.position = view.position + entry.offset;
					if (!sequence.includes(key)) {
						sequence.push(key);
					}
				} else {
					waiting ||= entry.onScreen;
				}
			}
			for (let i = 1; i < sequence.length; i++) {
				records.get(sequence[i - 1]).next.add(sequence[i]);
			}
			if (!waiting) {
				if (records.size != oldCount) {
					onProgress?.(records.size);
				}
				return sequence;
			}
			if (Date.now() - start >= READY_WAIT) {
				throw new Error("A visible ChatGPT message stayed empty, busy, or unidentified. The archive was stopped.");
			}
			await wait(160);
		}
	}

	async function findStart() {
		let lastSignature, unchangedSince = Date.now(), lastProgress = Date.now();
		while (true) {
			check();
			if (view.position > 1) {
				view.move(0);
				unchangedSince = Date.now();
			}
			await settle();
			const entries = readWindow();
			const first = entries.find(entry => entry.key);
			const signature = view.max + "/" + (first?.key || "");
			if (signature != lastSignature) {
				unchangedSince = Date.now();
				lastProgress = unchangedSince;
				lastSignature = signature;
			}
			const numberedStart = first?.ordinal === 0 || first?.ordinal === 1;
			if (view.position <= 1 && first && Date.now() - unchangedSince >= (numberedStart ? 400 : EDGE_WAIT)) {
				return first.key;
			}
			if ((!first || view.position > 1) && Date.now() - lastProgress > READY_WAIT) {
				throw new Error("The beginning of the ChatGPT conversation did not load. The archive was stopped.");
			}
			await wait(140);
		}
	}

	async function sweepToEnd() {
		let atEndSince, lastEnd, lastPosition = -1, progressTime = Date.now(), lastCount = records.size;
		while (true) {
			const sequence = await capture();
			if (view.max - view.position <= 2) {
				const end = view.max + "/" + (sequence.at(-1) || "");
				if (end != lastEnd) {
					atEndSince = Date.now();
				}
				lastEnd = end;
				if (Date.now() - atEndSince >= (originallyAtEnd || !view.max ? 1000 : EDGE_WAIT)) {
					return;
				}
			} else {
				lastEnd = undefined;
				if (view.position > lastPosition + 1 || records.size > lastCount) {
					progressTime = Date.now();
				}
				if (Date.now() - progressTime > READY_WAIT) {
					throw new Error("The ChatGPT conversation stopped scrolling before its end. The archive was stopped.");
				}
				lastPosition = view.position;
				lastCount = records.size;
				view.move(Math.min(view.max, view.position + Math.max(1, Math.floor(view.size * 0.55))));
			}
			await settle();
		}
	}

	try {
		let start = await findStart();
		while (true) {
			const initialHeight = view.max;
			await sweepToEnd();
			if (view.max == initialHeight || records.get(start)?.ordinal <= 1) {
				break;
			}
			// Prepending older history during the sweep shifts the original start away from the top.
			const newStart = await findStart();
			if (newStart == start) {
				break;
			}
			start = newStart;
		}
		check();
		if (initialEntries.some(entry => entry.key && !records.has(entry.key))) {
			throw new Error("Some messages visible before scrolling could not be collected. The archive was stopped.");
		}
		const articles = orderedMessages(records);
		for (const article of articles) {
			archive.body.append(article);
		}
		return { content: "<!DOCTYPE html>\n" + archive.documentElement.outerHTML, url: url.href, turnCount: articles.length };
	} finally {
		observer.disconnect();
		if (sameConversation()) {
			const anchor = origin && records.get(origin.key);
			if (originallyAtEnd) {
				view.move(view.max);
			} else if (anchor) {
				view.move(anchor.position - origin.offset);
			} else {
				scroller.scrollTo({ top: originalRaw, behavior: "instant" });
			}
		}
	}
}
