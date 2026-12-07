// SPDX-License-Identifier: AGPL-3.0-or-later
// A ChatGPT visualization can live in an opaque sandbox, or be painted into a
// canvas without a DOM mutation. Read its visible pixels before scrolling away.
const BLOCK = [
	"[data-visualization-frame-anchor]", "[data-wide-markdown-block-kind='visualization']", "[data-wide-markdown-block-kind='mermaid']",
	"[data-internal-render-app-block-state]", "[data-testid='inline-visualization']", "[data-testid='visualization']",
	"iframe", "canvas", "[role='status'][aria-label]", "[role='progressbar'][aria-label]"
].join(",");
const UI = "nav,aside,form,dialog,[hidden],[inert],[role='toolbar'],[data-message-content-controls],[data-message-attribution]";
const LOADING = "[aria-busy='true'],[data-internal-render-app-block-state='pending'],[data-state='loading']";
const VISUAL_LABEL = /visualiz|diagram|chart|gr[aá]fic|graphique/i;
const LOAD_WAIT = 15000;
const MARK = "data-capture-visualization";

function targets(node) {
	const list = [];
	for (const element of node.querySelectorAll(BLOCK)) {
		if (element.closest(UI) || list.at(-1)?.contains(element)) {
			continue;
		}
		if (element.matches("[role='status'],[role='progressbar']") && !VISUAL_LABEL.test(element.getAttribute("aria-label"))) {
			continue;
		}
		const box = element.getBoundingClientRect();
		if (box.width > 12 && box.height > 8) {
			list.push(element);
		}
	}
	return list;
}

// If a remounted reply no longer contains its widget anchor, keep the picture
// next to the same prose block in the most complete text copy of that reply.
const PROSE = "p,pre,h1,h2,h3,h4,h5,h6,blockquote";
function rememberNeighbors(slot, node, turn) {
	for (const block of turn.querySelectorAll(PROSE)) {
		if (node.contains(block) || block.contains(node)) {
			continue;
		}
		const text = block.textContent.trim();
		if (text) {
			if (node.compareDocumentPosition(block) & 4) {
				slot.after = text;
				break;
			}
			slot.before = text;
		}
	}
}

function displayLabel(node) {
	const frame = node.matches("iframe") ? node : node.querySelector("iframe");
	const label = frame?.title || node.getAttribute("aria-label") || node.querySelector("svg title")?.textContent;
	return label && !/^(?:loading|cargando)\b/i.test(label) ? label : undefined;
}

function visibleSlice(source, view, win) {
	const rect = source.getBoundingClientRect();
	const fullLeft = Math.round(rect.left), top = Math.round(rect.top), fullWidth = Math.round(rect.width), height = Math.round(rect.height);
	const left = Math.max(0, fullLeft), width = Math.min(win.innerWidth, fullLeft + fullWidth) - left;
	const first = Math.max(0, Math.ceil(view.top), top), last = Math.min(win.innerHeight, Math.floor(view.top + view.size), top + height);
	if (last <= first || width < 2 || height < 2) {
		return;
	}
	// A sticky header, composer or open menu can cover part of the chat. Sample
	// only a contiguous band whose left, center and right still belong to this graphic.
	const xs = [left + 1, left + Math.floor(width / 2), left + width - 2];
	const owner = source.closest("[data-overlay-owner]")?.getAttribute("data-overlay-owner");
	const belongs = y => xs.every(x => {
		const hit = source.ownerDocument.elementFromPoint(x, y);
		return hit && (source.contains(hit) || hit == source.parentElement ||
			owner && hit.closest("[data-overlay-owner]")?.getAttribute("data-overlay-owner") == owner);
	});
	let start, bestStart = first, bestEnd = first;
	for (let y = first; y < last; y += 8) {
		const end = Math.min(y + 8, last);
		if (belongs(y) && belongs(end - 1)) {
			start ??= y;
			if (end - start > bestEnd - bestStart) {
				bestStart = start;
				bestEnd = end;
			}
		} else {
			start = undefined;
		}
	}
	if (bestEnd > bestStart) {
		return { x: left + Math.round(win.scrollX), y: bestStart + Math.round(win.scrollY), width, height: bestEnd - bestStart,
			offset: bestStart - top, fullHeight: height, clipped: width != fullWidth };
	}
}

function sameRegion(a, b) {
	return a && b && ["x", "y", "width", "height", "offset", "fullHeight", "clipped"].every(key => a[key] == b[key]);
}

async function readPixels(node, view, slot, captureRegion, signal) {
	const doc = node.ownerDocument, win = doc.defaultView;
	// These top-layer panels belong to the extension. Restore their exact inline display after each exposure.
	const panels = Array.from(doc.querySelectorAll("singlefile-mask,singlefile-logs-window,singlefile-conversation-progress"),
		element => [element, element.style.getPropertyValue("display"), element.style.getPropertyPriority("display")]);
	try {
		for (const [element] of panels) {
			element.style.setProperty("display", "none", "important");
		}
		const region = visibleSlice(node, view, win);
		if (!region || region.width * region.fullHeight > 24 * 1024 * 1024 ||
			slot.rows?.length == region.fullHeight && slot.canvas.width == region.width &&
			slot.rows.subarray(region.offset, region.offset + region.height).every(Boolean)) {
			return;
		}
		const { x, y, width, height } = region;
		const expired = win.AbortSignal.timeout(3000);
		const stop = signal ? win.AbortSignal.any([signal, expired]) : expired;
		const data = await new Promise((resolve, reject) => {
			stop.throwIfAborted();
			const abort = () => reject(stop.reason);
			stop.addEventListener("abort", abort, { once: true });
			captureRegion({ x, y, width, height }).then(resolve, reject).finally(() => stop.removeEventListener("abort", abort));
		});
		if (node.isConnected && sameRegion(region, visibleSlice(node, view, win))) {
			return { region, data };
		}
	} finally {
		for (const [element, display, priority] of panels) {
			element.style.setProperty("display", display, priority);
		}
	}
}

function sample(image, doc) {
	const canvas = doc.createElement("canvas");
	canvas.width = 48;
	canvas.height = 36;
	const ctx = canvas.getContext("2d", { willReadFrequently: true });
	// Ignore a frame's outline. A flat blank canvas can be "complete" for seconds before it draws.
	const inset = Math.min(4, Math.floor(Math.min(image.width, image.height) / 8));
	ctx.drawImage(image, inset, inset, image.width - 2 * inset, image.height - 2 * inset, 0, 0, canvas.width, canvas.height);
	const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
	let ink = false, hash = 0;
	for (let i = 0; i < data.length; i += 4) {
		ink ||= Math.max(Math.abs(data[i] - data[0]), Math.abs(data[i + 1] - data[1]), Math.abs(data[i + 2] - data[2])) > 8;
		hash = (Math.imul(hash, 31) + (data[i] >> 2) * 4096 + (data[i + 1] >> 2) * 64 + (data[i + 2] >> 2)) | 0;
	}
	return { ink, hash };
}

function addSlice(slot, region, image, doc) {
	if (!region.clipped && region.offset == 0 && region.height == region.fullHeight) {
		slot.png = image.src;
		delete slot.canvas;
		delete slot.rows;
		return;
	}
	if (slot.canvas?.width != region.width || slot.canvas.height != region.fullHeight) {
		slot.canvas = doc.createElement("canvas");
		slot.canvas.width = region.width;
		slot.canvas.height = region.fullHeight;
		slot.rows = new Uint8Array(region.fullHeight);
	}
	slot.canvas.getContext("2d").drawImage(image, 0, region.offset, region.width, region.height);
	slot.rows.fill(1, region.offset, region.offset + region.height);
	if (!region.clipped && slot.rows.every(Boolean)) {
		slot.png = slot.canvas.toDataURL();
		delete slot.canvas;
		delete slot.rows;
	}
}

function loading(node) {
	if (node.matches(LOADING + ",[role='status'],[role='progressbar']")) {
		return true;
	}
	for (const marker of node.querySelectorAll(LOADING + ",[role='status'],[role='progressbar']")) {
		if (marker.closest(UI + ",button,[role='button'],.sr-only") || !marker.checkVisibility({ visibilityProperty: true, opacityProperty: true })) {
			continue;
		}
		const size = marker.getBoundingClientRect();
		const loadingLabel = /load|rendering|cargando|chargement|laden|caricamento|carregando/i.test(marker.getAttribute("aria-label") || marker.textContent);
		if (size.width > 1 && size.height > 1 && (!marker.matches("[role='status']") || loadingLabel || marker.matches(LOADING))) {
			return true;
		}
	}
	const frame = node.matches("iframe") ? node : node.querySelector("iframe");
	if (frame) {
		return !frame.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
			!(frame.getAttribute("src") || frame.hasAttribute("srcdoc") || frame.contentDocument?.body?.childElementCount);
	}
	return !node.matches("canvas") && !node.querySelector("canvas,svg,img") && !node.innerText?.trim() && !node.shadowRoot;
}

export function conversationVisualizations(doc, captureRegion, now, signal) {
	const messages = new Map(), win = doc.defaultView;
	async function read(entry, view, collecting) {
		const elements = targets(entry.node);
		const marks = new Map(), used = new Set();
		let waiting = false, unavailable = false;
		if (!elements.length) {
			return { marks, waiting, unavailable };
		}
		let slots = messages.get(entry.key);
		if (!slots) {
			slots = [];
			messages.set(entry.key, slots);
		}
		for (const [index, node] of elements.entries()) {
			const anchor = node.getAttribute("data-visualization-frame-anchor") || node.querySelector("[data-visualization-frame-anchor]")?.getAttribute("data-visualization-frame-anchor");
			let slot = anchor && slots.find(item => item.anchor == anchor && !used.has(item));
			const positional = slots[index];
			if (!slot && positional && !used.has(positional) && (!anchor || !positional.anchor || positional.anchor == anchor)) {
				slot = positional;
			}
			if (!slot) {
				slot = { index: slots.length };
				slots.push(slot);
			}
			used.add(slot);
			slot.anchor ||= anchor;
			slot.label = displayLabel(node) || slot.label || "Visualization";
			if (!slot.after && !slot.before) {
				rememberNeighbors(slot, node, entry.node);
			}
			marks.set(node, slot.index);
			const box = node.getBoundingClientRect();
			if (slot.png || !collecting || !entry.onScreen || box.bottom <= view.top || box.top >= view.top + view.size) {
				continue;
			}
			// A sliver at the incoming edge might never trigger the app's intersection observer.
			// Advance it into view before starting its deadline. The last viewport has nowhere further to go.
			const visible = Math.min(box.bottom, view.top + view.size) - Math.max(box.top, view.top);
			if (visible < Math.min(120, box.height / 2, view.size / 3) && view.max - view.position > 2 && !slot.rows) {
				continue;
			}
			slot.started ??= now();
			const elapsed = now() - slot.started;
			const mayWait = elapsed < LOAD_WAIT;
			if (!captureRegion || node.matches("[data-internal-render-app-block-state='failed']") || node.querySelector("[data-internal-render-app-block-state='failed']")) {
				unavailable = true;
				continue;
			}
			if (loading(node)) {
				waiting ||= mayWait;
				unavailable ||= !mayWait;
				continue;
			}
			// A newly inserted frame may already have loaded its HTML but still be painting.
			if (elapsed < 650) {
				waiting = true;
				continue;
			}
			try {
				const frames = node.querySelectorAll("iframe");
				const surface = frames.length == 1 ? frames[0] : node;
				const result = await readPixels(surface, view, slot, captureRegion, signal);
				if (!result) {
					continue;
				}
				const { region, data } = result;
				const image = new win.Image();
				image.src = data;
				await image.decode();
				const { ink, hash } = sample(image, doc);
				const sameBand = sameRegion(slot.probe?.region, region);
				if (!sameBand) {
					slot.probe = { region, since: now() };
				}
				const stable = sameBand && slot.probe.hash == hash && now() - slot.probe.at >= 280;
				if (ink || slot.hasInk) {
					if (stable || now() - slot.probe.since >= 2000) {
						addSlice(slot, region, image, doc);
						slot.started = now();
						slot.hasInk ||= ink;
						slot.probe = undefined;
						continue;
					}
				} else if (region.height < Math.min(region.fullHeight, 48)) {
					continue; // A thin blank edge cannot establish whether the graphic is ready.
				}
				if (slot.probe.hash != hash) {
					slot.probe.hash = hash;
					slot.probe.at = now();
				}
				// For a new band, allow time to verify the pixels even on a later overlapping visit.
				waiting ||= mayWait || (ink || slot.hasInk) && now() - slot.probe.since < 2200;
				unavailable ||= !mayWait && !ink && !slot.hasInk;
			} catch {
				signal?.throwIfAborted();
				waiting ||= mayWait;
				unavailable ||= !mayWait;
			}
		}
		return { marks, waiting, unavailable };
	}

	function finish(record) {
		let missing = 0;
		for (const slot of messages.get(record.key) || []) {
			const article = record.article;
			const marker = article.querySelector("[" + MARK + "='" + slot.index + "']");
			const output = article.ownerDocument;
			let data = slot.png;
			if (!data && slot.canvas) {
				try { data = slot.canvas.toDataURL(); } catch { /* Keep the fallback below. */ }
			}
			let replacement;
			if (data && data != "data:,") {
				const image = output.createElement("img");
				image.alt = slot.label;
				image.src = data;
				image.style.cssText = "display:block;max-width:100%;height:auto";
				replacement = image;
				if (!slot.png) {
					const caption = output.createElement("figcaption");
					caption.textContent = slot.label + " (partially captured)";
					replacement = output.createElement("figure");
					replacement.append(image, caption);
				}
			} else if (marker?.firstElementChild) {
				replacement = marker.firstElementChild;
			} else {
				replacement = output.createElement("span");
				replacement.textContent = slot.label + " (unavailable)";
			}
			if (marker) {
				marker.replaceWith(replacement);
			} else {
				const blocks = Array.from(article.querySelectorAll(PROSE));
				const after = blocks.find(block => block.textContent.trim() == slot.after);
				const before = blocks.findLast(block => block.textContent.trim() == slot.before);
				if (after) {
					after.before(replacement);
				} else if (before) {
					before.after(replacement);
				} else {
					article.append(replacement);
				}
			}
			if (!slot.png) {
				missing++;
			}
		}
		return missing;
	}
	return { read, finish };
}

export function visualizationMarker(archive, index) {
	const mark = archive.createElement("span");
	mark.setAttribute(MARK, index);
	return mark;
}
