// SPDX-License-Identifier: AGPL-3.0-or-later
// Llaquetian Get Single File, 2026-12-02.
/* global URL */

const IMAGE_TILE = "[class~='group/message-image'],[data-testid='image-thumbnail-static-wrapper']";
const FILE_CARD = "[class~='group/file-tile'],[data-attachment-id],[data-file-id],[data-testid='attachment-card'],[data-testid='file-attachment']";
const FILE_TILE = IMAGE_TILE + "," + FILE_CARD + ",[data-testid*='attachment' i],[data-testid*='upload' i]";
const UI = "nav,aside,form,dialog,[hidden],[inert],[role='dialog'],[role='toolbar'],[role='menu'],[data-message-content-controls]," +
	"[data-message-attribution],[data-testid$='turn-action-button'],[data-testid*='avatar' i],[data-testid*='citation' i],[data-testid*='favicon' i]," +
	"[data-message-author-role]:not([data-message-author-role='user']),[data-message-role]:not([data-message-role='user']),[data-response-body],[data-assistant-markdown]";
const PROSE = "p,pre,code,.markdown,[data-markdown-text-style]";
const IMAGE_FILE = /\.(avif|bmp|gif|ico|jpe?g|jfif|png|svg|webp)(?=$|[\s?#])/i;
const FILE_EXTENSION = /\.[a-z][a-z0-9]{0,8}(?=$|[\s?#])/i;

export function imageURL(value, base) {
	try {
		const url = value && new URL(value, base);
		if (url && (["https:", "http:", "blob:"].includes(url.protocol) || /^data:image\//i.test(url.href))) {
			return url.href;
		}
	} catch { /* An empty or unusable source can still have a visible filename. */ }
}

function fileLabel(link) {
	return link.getAttribute("download") || link.textContent.trim() || link.getAttribute("aria-label") || "";
}

function imageLink(link) {
	return link && (/^image\//i.test(link.type || "") || IMAGE_FILE.test(fileLabel(link)) || IMAGE_FILE.test(link.pathname) ||
		/^data:image\//i.test(link.getAttribute("href") || ""));
}

function otherFile(card) {
	if (!card) {
		return false;
	}
	const type = card.getAttribute("data-mime-type") || card.getAttribute("type") || "";
	const name = card.getAttribute("download") || card.getAttribute("data-file-name") || card.textContent.trim();
	return (type.includes("/") && !type.toLowerCase().startsWith("image/")) ||
		(!imageLink(card) && (FILE_EXTENSION.test(name) || FILE_EXTENSION.test(card.pathname || "")));
}

// A linked image file can be exposed without an img. Pasted links in the prompt remain ordinary links.
function findUploads(turn) {
	const uploads = [];
	for (const source of turn.querySelectorAll("img,a[href]," + IMAGE_TILE)) {
		const style = source.ownerDocument.defaultView.getComputedStyle(source);
		if (source.closest(UI) || (!source.getClientRects().length && style.display != "contents") || style.visibility != "visible") {
			continue;
		}
		const tile = source.closest(FILE_TILE), link = source.closest("a[href]");
		if (source.matches(IMAGE_TILE) && source.localName != "img") {
			// A real upload has a tile even before its URL arrives. On failure ChatGPT replaces
			// the spinner with a labeled status image. Keep the distinction without reading English UI text.
			if (!source.querySelector("img," + IMAGE_TILE + ",a[href]")) {
				const status = source.querySelector("[role='img']");
				uploads.push({ source, original: imageLink(link) ? imageURL(link.href, source.baseURI) : undefined,
					label: status?.getAttribute("aria-label") || status?.getAttribute("title") || "Attached image unavailable", pending: !status && !link });
			}
			continue;
		}
		if (source.localName == "a") {
			if (!source.querySelector("img," + IMAGE_TILE) && (tile || source.hasAttribute("download") && !source.closest(PROSE)) && imageLink(source)) {
				uploads.push({ source, original: imageURL(source.getAttribute("href"), source.baseURI), label: fileLabel(source) });
			}
			continue;
		}
		// In older ChatGPT layouts the only upload marker is a picture button beside the prompt.
		// Explicit upload markup also occurs inside the prompt, sometimes without a button.
		const preview = imageURL(source.currentSrc || source.getAttribute("data-src") || source.getAttribute("src"), source.baseURI);
		const tagged = tile || /^(uploaded|attached) image\b/i.test(source.alt) ||
			preview && /\/backend-api\/(?:estuary\/content|files\/[^/]+\/download)(?:[/?#]|$)/.test(preview);
		const button = source.closest("button,[role='button']");
		if (!tagged) {
			const box = source.getBoundingClientRect();
			if (source.closest(PROSE) || !(IMAGE_FILE.test(source.alt) ||
				button && (button.getAttribute("aria-haspopup") == "dialog" || Math.max(box.width, box.height) >= 40))) {
				continue;
			}
		}
		if (otherFile(link) || otherFile(source.closest(FILE_CARD))) {
			continue;
		}
		const original = imageLink(link) ? imageURL(link.getAttribute("href"), source.baseURI) : undefined;
		uploads.push({ source, preview, original, label: source.alt || (link && fileLabel(link)) || "Attached image", pending: !preview && !original });
	}
	return uploads;
}

// Firefox's fetch sees the same attachment URLs the page exposes. Freeze each resource once per
// save, while the message is mounted. A stalled or expired original must leave time for its preview.
export function readImage(url, label, context) {
	const { doc, attachmentData } = context.state, win = doc.defaultView;
	if (!url || url.startsWith("data:")) {
		return url;
	}
	if (!attachmentData.has(url)) {
		const fetchImage = async cache => {
			const deadline = win.AbortSignal.timeout(8000);
			const signal = context.signal ? win.AbortSignal.any([context.signal, deadline]) : deadline;
			return readImageData(doc, url, label, { signal, cache, mediaError: context.mediaError });
		};
		const task = fetchImage("force-cache").catch(async error => {
			context.signal?.throwIfAborted();
			await context.mediaError?.("The first attempt to read a picture failed. The extension will retry.", url, error);
			await new Promise(resolve => win.setTimeout(resolve, 350));
			context.signal?.throwIfAborted();
			return fetchImage("reload");
		}).catch(async error => {
			context.signal?.throwIfAborted();
			await context.mediaError?.("Firefox could not read the picture on its second attempt.", url, error);
		});
		attachmentData.set(url, task);
	}
	return attachmentData.get(url);
}

// A message picture and a tab icon both need bytes that Firefox can display offline.
// The caller decides how long to wait, whether to retry and whether a failure affects the conversation.
export async function readImageData(doc, url, label, { signal, cache, mediaError, maximumBytes = Infinity }) {
	const win = doc.defaultView;
	const response = await win.fetch(url, { signal, cache });
	if (response.status >= 500 || response.status == 408 || response.status == 429) {
		throw new Error("The image server returned HTTP " + response.status);
	}
	if (!response.ok) {
		await mediaError?.("Firefox could not download a picture.", url, new Error("HTTP " + response.status));
		return;
	}
	if (Number(response.headers.get("Content-Length")) > maximumBytes) {
		return;
	}
	let blob = await response.blob();
	if (!blob.size || blob.size > maximumBytes) {
		return;
	}
	if (!/^image\//i.test(blob.type)) {
		const ext = IMAGE_FILE.exec(label)?.[1] || IMAGE_FILE.exec(new URL(url).pathname)?.[1];
		if (blob.type && !/^application\/octet-stream(?:;|$)/i.test(blob.type)) {
			return;
		}
		if (ext) {
			const type = { jpg: "jpeg", jfif: "jpeg", svg: "svg+xml", ico: "x-icon" }[ext.toLowerCase()] || ext.toLowerCase();
			blob = blob.slice(0, blob.size, "image/" + type);
		}
	}
	// Some signed file URLs return a login page or non-image bytes. Check the browser can
	// actually display the result before substituting it for an available preview.
	const probe = doc.createElement("img");
	const objectURL = win.URL.createObjectURL(blob);
	try {
		probe.src = objectURL;
		await probe.decode();
		if (!/^image\//i.test(blob.type)) {
			return mountedPixels(probe);
		}
		return await blobDataURL(blob, win);
	} catch (error) {
		await mediaError?.("Firefox could not decode a downloaded picture.", url, error);
	}
	finally { win.URL.revokeObjectURL(objectURL); }
}

export function blobDataURL(blob, win) {
	return new Promise((resolve, reject) => {
		const reader = new win.FileReader();
		reader.onload = () => resolve(reader.result);
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(blob);
	});
}

function mountedPixels(source) {
	if (source.naturalWidth && source.naturalHeight) {
		const canvas = source.ownerDocument.createElement("canvas");
		canvas.width = source.naturalWidth;
		canvas.height = source.naturalHeight;
		try {
			canvas.getContext("2d").drawImage(source, 0, 0);
			return canvas.toDataURL();
		} catch { /* The browser may allow display while restricting access to the pixels. */ }
	}
}

function omitPreview(source, turn, omitted) {
	const tile = source.closest(IMAGE_TILE);
	if (tile && !tile.textContent.trim() && tile.querySelectorAll("img").length <= 1) {
		source = tile;
	}
	omitted.add(source);
	// Remove empty thumbnail frames. Stop as soon as a caption, another file or the prompt shares
	// the wrapper, preserving their ordinary placement and the rest of the turn's layout.
	for (let parent = source.parentElement; parent && parent != turn && Array.from(parent.childNodes).every(node =>
		omitted.has(node) || node.nodeType == 8 || node.nodeType == 3 && !node.textContent.trim() ||
		parent.localName == "picture" && node.localName == "source"); parent = parent.parentElement) {
		omitted.add(parent);
	}
}

export function copyUserAttachments(turn, context, previous) {
	const uploads = findUploads(turn);
	const earlier = previous?.attachments;
	if (!uploads.length) {
		if (earlier) {
			// A virtualizer can remount the text before restoring its file strip.
			context.missingAttachments = previous.missingAttachments;
			context.pendingAttachments = previous.pendingAttachments;
			return { group: earlier.group.cloneNode(true), sources: earlier.sources };
		}
		return;
	}
	const { archive, omitted } = context;
	const group = archive.createElement("div");
	group.setAttribute("data-chatgpt-attachments", "");
	const sources = uploads.map(upload => upload.original || upload.preview);
	// Within the same identified message each tile has a position. A source-less placeholder
	// may reuse a previously saved picture only when the number and known order still agree.
	const sameSlots = earlier?.sources.length == sources.length &&
		sources.every((url, index) => !url || !earlier.sources[index] || url == earlier.sources[index]);
	for (const [index, { source, original, preview, label, pending }] of uploads.entries()) {
		const slot = archive.createElement("div");
		group.append(slot);
		omitPreview(source, turn, omitted);
		// Start both reads before the live row can disappear. Prefer an explicitly linked original.
		const originalData = readImage(original, label, context);
		const previewData = readImage(preview, label, context);
		const wasDisplayed = !!source.naturalWidth;
		context.images.push(Promise.all([originalData, previewData]).then(([full, thumb]) => {
			const stillMatches = preview && source.currentSrc == preview;
			const data = full || thumb || (stillMatches && mountedPixels(source));
			if (data || (preview && (wasDisplayed || stillMatches && source.naturalWidth))) {
				const image = archive.createElement("img");
				image.alt = label;
				// For a cross-origin preview that Firefox can display, SingleFile can still embed its URL.
				image.src = data || preview;
				slot.append(image);
			} else if (sameSlots && earlier.group.children[index].firstElementChild?.localName == "img") {
				slot.append(earlier.group.children[index].firstElementChild.cloneNode(true));
				sources[index] ||= earlier.sources[index];
			} else {
				const address = [original, preview].find(url => url && /^https?:/.test(url));
				const fallback = archive.createElement(address ? "a" : "span");
				if (address) {
					fallback.href = address;
				}
				fallback.textContent = label || "Attached image";
				slot.append(fallback);
				context.missingAttachments++;
				if (pending) {
					context.pendingAttachments++;
				}
			}
		}));
	}
	return { group, sources };
}
