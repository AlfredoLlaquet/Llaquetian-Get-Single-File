// SPDX-License-Identifier: AGPL-3.0-or-later
// A ChatGPT visualization can live in an opaque sandbox, or be painted into a
// canvas without a DOM mutation. Read its visible pixels before scrolling away.
const ANCHOR = "[data-visualization-frame-anchor]";
const CHART = "[data-w-component='chart'],[data-d-component='chart'],[data-w-component='pie-chart'],[data-d-component='pie-chart']";
const HOST = [
	ANCHOR, CHART, "[data-wide-markdown-block-kind='visualization']", "[data-wide-markdown-block-kind='mermaid']",
	"[data-internal-render-app-block-state]", "[data-app-block-preview]", "[data-chart-content-reference]", "[data-mcp-app-origin-generated]",
	"[data-testid='inline-visualization']", "[data-testid='visualization']"
].join(",");
const STATUS = "[role='status'],[role='progressbar']";
const RESERVED = "div:empty,section:empty,figure:empty";
const GROUP = "[role='group'][aria-busy]";
const SKELETON = ".loading-shimmer-mask,.animate-pulse,[class*='skeleton' i]";
const BLOCK = [HOST, GROUP, SKELETON, "iframe", "canvas", STATUS, "[role='img'][aria-label]", "figure", RESERVED].join(",");
const UI = "nav,aside,form,dialog,[hidden],[inert],[role='toolbar'],[data-message-content-controls],[data-message-attribution]";
const AUTHORED = "[data-assistant-markdown],[data-response-body],[data-markdown-text-style],.markdown";
const IMAGE_TILE = "[data-testid='generated-image-gallery'],[data-generated-image],[data-generated-image-thumbnail],[data-testid*='imagegen' i]";
const SPINNER = "[aria-busy='true'],[data-internal-render-app-block-state='pending'],[data-state='loading'],.animate-spin,.animate-pulse,.loading-shimmer-mask,[data-d-component='loading-block'],[class*='skeleton' i]";
const FAILED = "[data-internal-render-app-block-state='failed'],[data-app-block-ready-timeout='true'],[data-dil-render-failed]";
const VISUAL_LABEL = /visualiz|diagram|chart|gr[aá]fic|graphique/i;
const LOADING_TEXT = /^(?:loading|rendering|preparing|cargando|generando|chargement|laden|caricamento|carregando)(?:[. …]*$|\s+(?:the |your |an? |el |la )?(?:visual|diagram|chart|gr[aá]fic|widget|preview|content))/i;
const LOAD_WAIT = 15000;
const RETAINED_WAIT = 45000; // ChatGPT's sandbox allows 30 seconds for startup before it can report a ready frame.
const MARK = "data-capture-visualization";

function layoutNode(node) {
	if (node.getClientRects().length) {
		return node;
	}
	// The native chart reference is display:contents. Only its children have client boxes.
	return node.querySelector(CHART + ",iframe,canvas,svg,[data-d-component='loading-block']") || node.firstElementChild || node;
}

function positionOf(node) {
	const box = layoutNode(node).getBoundingClientRect();
	if (box.width || box.height || box.top || !node.matches("iframe[partition][sandbox]," + HOST)) {
		return box;
	}
	// A known sandbox can start at display:none. Use its in-flow container to hold
	// the viewport until a real frame appears; only the live surface supplies pixels.
	for (let parent = node.parentElement; parent; parent = parent.parentElement) {
		const rect = parent.getBoundingClientRect();
		if (rect.height && rect.width) {
			return rect;
		}
	}
	return box;
}

function targets(turn, slots) {
	const elements = new Set(turn.querySelectorAll(BLOCK)), tracked = new Set();
	// A reserved empty block can become ordinary HTML and reappear fully painted
	// in a fresh subtree without acquiring any widget attribute.
	for (const slot of slots) {
		const old = slot.node?.deref();
		const node = old && turn.contains(old) ? old : matchingNative(turn, slot);
		if (node) {
			elements.add(node);
			tracked.add(node);
		}
	}
	const list = [];
	for (const node of Array.from(elements).sort((a, b) => a == b ? 0 : a.compareDocumentPosition(b) & 4 ? -1 : 1)) {
		const startupFrame = node.matches("iframe[partition][sandbox]") && !node.parentElement.closest(UI + "," + IMAGE_TILE);
		if (list.at(-1)?.contains(node) || !startupFrame && node.closest(UI + "," + IMAGE_TILE)) {
			continue;
		}
		const known = tracked.has(node);
		if (!node.matches(ANCHOR) && node.querySelector(ANCHOR)) {
			continue; // Keep prose and multiple anchors inside a single surrounding layout block independent.
		}
		const box = positionOf(node);
		if (startupFrame || node.matches(HOST)) {
			if (startupFrame || node.getClientRects().length || node.ownerDocument.defaultView.getComputedStyle(node).display == "contents") {
				list.push(node); // A named anchor can have zero height until its first layout.
			}
		} else if (box.width > 12 && box.height > 8) {
			const label = node.getAttribute("aria-label") || node.textContent.trim();
			const reserved = node.matches(RESERVED + "," + SKELETON) && node.closest(AUTHORED) && box.width >= 96 && box.height >= 36;
			if (known || node.matches("iframe,canvas") || reserved || node.matches(GROUP) && node.querySelector("iframe,[data-visualization-content-bounds]") || node.matches(STATUS) && VISUAL_LABEL.test(label) ||
				node.matches("[role='img'],figure") && (VISUAL_LABEL.test(label) || node.hasAttribute("aria-label") && box.width >= 96 && box.height >= 36) && !node.querySelector("img[src]")) {
				list.push(node);
			}
		}
	}
	return list;
}

// Match widgets whose DOM nodes are replaced while the app hydrates or virtualizes the reply.
// Two available widgets in one answer must keep their own position even if they appear out of order.
const PROSE = "p,pre,h1,h2,h3,h4,h5,h6,blockquote";
function neighbors(node, turn) {
	let before, after;
	for (const block of turn.querySelectorAll(PROSE)) {
		if (node.contains(block) || block.contains(node)) {
			continue;
		}
		const text = block.textContent.trim();
		if (text) {
			if (node.compareDocumentPosition(block) & 4) {
				after = text;
				break;
			}
			before = text;
		}
	}
	return { before, after };
}

function textOf(node) {
	return node.textContent.trim().replace(/\s+/g, " ");
}

function matchingNative(turn, slot) {
	if (!slot.nativeText || !slot.before && !slot.after) {
		return;
	}
	let match;
	// Only replace a layout block with the same complete text in the same gap.
	// Matching a value alone could remove an unrelated paragraph or repeated card.
	for (const block of turn.querySelectorAll("div,section,figure,svg,[role='img']")) {
		if (match?.contains(block) || textOf(block) != slot.nativeText) {
			continue;
		}
		const { before, after } = neighbors(block, turn);
		if (before == slot.before && after == slot.after) {
			if (match) {
				return; // Two independent candidates are ambiguous.
			}
			match = block;
		}
	}
	return match;
}

function displayLabel(node) {
	const frame = node.matches("iframe") ? node : node.querySelector("iframe");
	const nativeText = node.innerText?.trim();
	const label = frame?.title || node.getAttribute("aria-label") || node.querySelector("canvas[aria-label],figure[aria-label],[role='img'][aria-label]")?.getAttribute("aria-label") ||
		node.querySelector("svg title")?.textContent || (nativeText && nativeText.length <= 200 ? nativeText : undefined);
	return label && !LOADING_TEXT.test(label) ? label : undefined;
}

function visible(element) {
	return !element.closest("[hidden],[inert],[aria-hidden='true']") && element.checkVisibility({ visibilityProperty: true, opacityProperty: true });
}

// Some renderers leave an empty layout anchor in the answer. The retained sandbox can
// paint above it elsewhere in the DOM. Match by its current footprint, never by frame order
// or by overlay owner alone (several visualizations can share an owner).
function aligned(frame, anchor) {
	const box = frame.getBoundingClientRect(), target = anchor.getBoundingClientRect();
	const tolerance = Math.max(16, Math.min(48, Math.min(target.width, target.height) * .12));
	return target.width > 0 && target.height > 0 && Math.abs(box.left - target.left) <= tolerance &&
		Math.abs(box.right - target.right) <= tolerance && Math.abs(box.top - target.top) <= tolerance &&
		Math.abs(box.bottom - target.bottom) <= tolerance;
}

function paintSurface(node, doc) {
	const local = node.matches("iframe") ? [node] : Array.from(node.querySelectorAll("iframe"));
	if (local.length) {
		const frame = local.find(visible) || local[0];
		return { frame, host: node, surface: local.length == 1 ? frame : node };
	}
	const anchor = node.matches(ANCHOR) ? node : node.querySelector(ANCHOR);
	if (anchor && !anchor.querySelector("canvas,iframe,img,svg")) {
		const owner = anchor.getAttribute("data-overlay-owner");
		const box = anchor.getBoundingClientRect();
		const y = Math.max(0, Math.min(doc.defaultView.innerHeight - 1, box.top + box.height / 2));
		const hit = doc.elementsFromPoint(box.left + box.width / 2, y)[0];
		let pending;
		for (const frame of doc.querySelectorAll("iframe")) {
			const frameOwner = frame.closest("[data-overlay-owner]")?.getAttribute("data-overlay-owner");
			if (node.contains(frame) || frameOwner && owner && frameOwner != owner || !aligned(frame, anchor)) {
				continue;
			}
			// An overlay owner can cover an entire conversation. A second hit/geometry
			// check keeps a cached sandbox or the next chart out of this reply.
			const host = frame.closest("[data-internal-render-app-block-state]") || frame.closest(GROUP) || frame.parentElement;
			if (frameOwner && frameOwner == owner || hit && host.contains(hit) || frame.matches("[partition][sandbox]") && !frame.closest(AUTHORED)) {
				const binding = { frame, host, surface: frame, anchor };
				if (visible(frame) && (!pending || !visible(pending.frame)) && (host.contains(hit) || anchor.contains(hit))) {
					return binding;
				}
				if (!pending || visible(frame) && !visible(pending.frame)) {
					pending = binding;
				}
			}
		}
		if (pending) {
			return pending;
		}
		return { host: anchor, surface: anchor };
	}
	return { host: node, surface: layoutNode(node) };
}

function visibleSlice(source, view, win, anchor) {
	const rect = (anchor || source).getBoundingClientRect();
	const fullLeft = Math.round(rect.left), top = Math.round(rect.top), fullWidth = Math.round(rect.width), height = Math.round(rect.height);
	const left = Math.max(0, fullLeft), width = Math.min(win.innerWidth, fullLeft + fullWidth) - left;
	const first = Math.max(0, Math.ceil(view.top), top), last = Math.min(win.innerHeight, Math.floor(view.top + view.size), top + height);
	if (last <= first || width < 2 || height < 2) {
		return;
	}
	// A sticky header, composer or open menu can cover part of the chat. Sample
	// only a contiguous band whose left, center and right still belong to this graphic.
	const inset = Math.min(12, Math.floor(width / 8));
	const xs = [left + inset, left + Math.floor(width / 2), left + width - inset - 1];
	const belongs = y => xs.every(x => {
		// Firefox's elementFromPoint can prefer a nearby text target on the last row
		// of a graphic. The top of the actual hit stack agrees with the painted pixel.
		const hit = source.ownerDocument.elementsFromPoint(x + .5, y + .5)[0];
		return hit && (source.contains(hit) || hit == source.parentElement || anchor?.contains(hit));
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

async function readPixels(node, view, slot, captureRegion, signal, anchor) {
	const doc = node.ownerDocument, win = doc.defaultView;
	// These top-layer panels belong to the extension. Restore their exact inline display after each exposure.
	const panels = Array.from(doc.querySelectorAll("singlefile-mask,singlefile-logs-window,singlefile-conversation-progress"),
		element => [element, element.style.getPropertyValue("display"), element.style.getPropertyPriority("display")]);
	try {
		for (const [element] of panels) {
			element.style.setProperty("display", "none", "important");
		}
		const region = visibleSlice(node, view, win, anchor);
		if (!region || region.width * region.fullHeight > 24 * 1024 * 1024) {
			return;
		}
		if (slot.rows?.length == region.fullHeight && slot.canvas.width == region.width &&
			slot.rows.subarray(region.offset, region.offset + region.height).every(Boolean)) {
			return { covered: true };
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
		if (node.isConnected && (!anchor || anchor.isConnected && aligned(node, anchor)) && sameRegion(region, visibleSlice(node, view, win, anchor))) {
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

function loading(host, frame) {
	if (host.matches(SPINNER + "," + STATUS)) {
		return true;
	}
	for (const marker of host.querySelectorAll(SPINNER + "," + STATUS)) {
		if (marker.closest(UI + ",button,[role='button'],.sr-only") || !visible(marker)) {
			continue;
		}
		if (!marker.matches("[role='status']") || marker.matches(SPINNER) || LOADING_TEXT.test(marker.getAttribute("aria-label") || marker.textContent.trim())) {
			return true;
		}
	}
	if (frame) {
		if (!visible(frame)) {
			return true;
		}
		const page = frame.contentDocument;
		return !(frame.getAttribute("src") || frame.getAttribute("srcdoc")?.trim() || page?.body?.childElementCount) ||
			!!page && page.readyState == "loading";
	}
	const label = host.innerText?.trim() || host.getAttribute("aria-label") || "";
	if (LOADING_TEXT.test(label)) {
		return true;
	}
	return !host.matches("canvas,svg,[data-internal-render-app-block-state='ready']") &&
		!host.querySelector("canvas,svg:not([aria-hidden='true']),img") && !host.innerText?.trim() && !host.shadowRoot;
}

// Only native HTML or vector content with something readable/paintable can be a complete
// fallback. A canvas, an external frame, a skeleton or an empty marker needs verified pixels.
export function nativeVisualization(node) {
	if (node.matches("iframe,canvas") || node.querySelector("iframe,canvas") || node.matches(FAILED) || node.querySelector(FAILED) || loading(node)) {
		return false;
	}
	return !!node.innerText?.trim() || node.matches("svg") || !!node.querySelector("svg:not([aria-hidden='true'])") ||
		Array.from(node.querySelectorAll("img")).some(image => image.complete && image.naturalWidth);
}

function identity(node) {
	const anchor = node.matches(ANCHOR) ? node : node.querySelector(ANCHOR);
	const chart = node.matches("[data-chart-content-reference]") ? node : node.querySelector("[data-chart-content-reference]");
	return anchor?.getAttribute("data-visualization-frame-anchor") || (chart && "chart:" + chart.getAttribute("data-chart-content-reference"));
}

function findSlot(node, turn, slots, candidates, used) {
	const id = identity(node), offset = positionOf(node).top - turn.getBoundingClientRect().top;
	const available = slots.filter(slot => !used.has(slot) && (!id || !slot.id || slot.id == id));
	let slot = id && available.find(item => item.id == id) || available.find(item => item.node?.deref() == node);
	slot ||= available.find(item => {
		const previous = item.node?.deref();
		return previous && !candidates.has(previous) && (node.contains(previous) || previous.contains(node));
	});
	if (!slot) {
		const { before, after } = neighbors(node, turn);
		// Reserve already-mounted siblings for themselves. Inserting a missing first chart
		// must never assign the previously saved second chart's ID to its new neighbor.
		const matches = available.filter(item => !candidates.has(item.node?.deref()) &&
			item.before == before && item.after == after);
		slot = matches.sort((a, b) => Math.abs(a.offset - offset) - Math.abs(b.offset - offset))[0];
		if (!slot) {
			slot = { index: slots.length, before, after };
			slots.push(slot);
		}
	}
	if (slot.node?.deref() != node) {
		slot.node = new WeakRef(node);
	}
	slot.id ||= id;
	slot.offset = offset;
	used.add(slot);
	return slot;
}

export function conversationVisualizations(doc, captureRegion, now, signal) {
	const messages = new Map(), win = doc.defaultView;
	let detected = 0, captured = 0;
	async function read(entry, view, collecting) {
		const slots = messages.get(entry.key) || [];
		const elements = targets(entry.node, slots), candidates = new Set(elements);
		const marks = new Map(), used = new Set();
		let waiting = false, unavailable = false, nextOffset;
		const top = Math.max(0, view.top), bottom = Math.min(win.innerHeight, view.top + view.size);
		function approach(delta) {
			if (delta > 2 && view.position + 2 < view.max) {
				nextOffset = Math.min(nextOffset ?? Infinity, Math.ceil(delta));
				return true;
			}
		}
		for (const node of elements) {
			const slot = findSlot(node, entry.node, slots, candidates, used);
			if (!slot.known && (node.matches(HOST + ",iframe,canvas," + STATUS + ",[role='img'],figure[aria-label]") ||
				node.querySelector(HOST + ",iframe,canvas") || nativeVisualization(node))) {
				slot.known = true;
				detected++;
			}
			messages.set(entry.key, slots);
			slot.label = displayLabel(node) || slot.label || "Visualization";
			if (slot.known) {
				marks.set(node, slot.index);
			}
			const box = positionOf(node);
			if (slot.png || !collecting || box.bottom < top || box.top > bottom + view.size / 4) {
				continue;
			}
			const exposure = Math.min(box.bottom, bottom) - Math.max(box.top, top);
			const span = Math.min(box.height, bottom - top);
			const center = box.top - top - ((bottom - top) - span) / 2;
			if (exposure < span * .93 && approach(center)) {
				continue; // A sliver can never trigger the app's viewport threshold.
			}
			if (!entry.onScreen || box.top >= bottom || box.bottom <= top) {
				continue;
			}
			const binding = paintSurface(node, doc);
			const { frame, host, surface, anchor } = binding;
			slot.label = displayLabel(frame || host) || slot.label;
			slot.started ??= now();
			const retained = !!anchor || node.matches("[data-visualization-frame-anchor][data-overlay-owner]") || frame?.hasAttribute("partition");
			const mayWait = now() - slot.started < (!slot.known ? 7500 : slot.retry ? LOAD_WAIT : retained ? RETAINED_WAIT : LOAD_WAIT);
			if (host.matches(FAILED) || host.querySelector(FAILED)) {
				unavailable ||= !!slot.known;
				continue;
			}
			if (loading(host, frame)) {
				slot.readySince = undefined;
				waiting ||= mayWait;
				unavailable ||= !!slot.known && !mayWait;
				continue;
			}
			if (!frame && !node.matches("canvas") && !node.querySelector("canvas")) {
				slot.nativeText = textOf(node);
			}
			if (!captureRegion) {
				unavailable ||= !!slot.known && !nativeVisualization(node);
				continue;
			}
			if (slot.surface?.deref() != surface || slot.readySince === undefined) {
				slot.surface = new WeakRef(surface);
				slot.readySince = now();
				slot.probe = undefined;
			}
			const confirmed = host.matches("[data-internal-render-app-block-state='ready']") ||
				frame?.hasAttribute("partition") && !!frame.closest("[role='group'][aria-busy='false']");
			// An ordinary opaque frame exposes no document-ready signal for its painted
			// chart. Give it a paint interval after it actually appeared, not after its anchor.
			if (now() - slot.readySince < (frame && !confirmed ? 1400 : 450)) {
				waiting ||= mayWait;
				continue;
			}
			try {
				const result = await readPixels(surface, view, slot, captureRegion, signal, anchor);
				if (result?.covered) {
					approach(box.top - top + slot.rows.indexOf(0) - (bottom - top) * .35);
					continue;
				}
				if (!result) {
					if (Math.abs(center) > 2 && approach(center)) {
						continue;
					}
					waiting ||= mayWait;
					unavailable ||= !mayWait;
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
				const stable = sameBand && slot.probe.hash == hash && now() - slot.probe.at >= 350;
				// A ready sandbox can still show a flat blank while its chart paints. A blank
				// band is usable after some of a tall graphic has demonstrably rendered.
				const painted = ink || slot.hasInk;
				if (painted) {
					if (stable || now() - slot.probe.since >= 2000) {
						addSlice(slot, region, image, doc);
						if (slot.png) {
							captured++;
						}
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
				waiting ||= mayWait || painted && now() - slot.probe.since < 2200;
				unavailable ||= !mayWait && !painted;
			} catch {
				signal?.throwIfAborted();
				waiting ||= mayWait;
				unavailable ||= !mayWait;
			}
		}
		return { marks, waiting, unavailable, nextOffset };
	}

	function finish(record) {
		let missing = 0;
		for (const slot of messages.get(record.key) || []) {
			if (!slot.known) {
				continue; // A blank layout reservation alone is not evidence of a missing graphic.
			}
			const article = record.article;
			const marker = article.querySelector("[" + MARK + "='" + slot.index + "']");
			const native = marker ? marker.hasAttribute("data-native-visualization") && marker.firstElementChild : matchingNative(article, slot);
			if (!slot.png && native) {
				// A full static copy with its original text is preferable to an incomplete still.
				if (marker) {
					marker.replaceWith(native);
				}
				if (!slot.savedNative) {
					slot.savedNative = true;
					captured++;
				}
				continue;
			}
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
			const target = marker || native;
			if (target) {
				target.replaceWith(replacement);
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
			if (!slot.png && !slot.savedNative) {
				missing++;
			}
		}
		return missing;
	}
	function pendingKeys() {
		return new Set(Array.from(messages).filter(([, slots]) => slots.some(slot => slot.known && !slot.png && !slot.savedNative)).map(([key]) => key));
	}
	function retry() {
		for (const slots of messages.values()) {
			for (const slot of slots) {
				slot.started = slot.readySince = slot.probe = undefined;
				slot.retry = true;
			}
		}
	}
	return { read, finish, pendingKeys, retry, counts: () => ({ captured, detected }) };
}

export function visualizationMarker(archive, index) {
	const mark = archive.createElement("span");
	mark.setAttribute(MARK, index);
	return mark;
}
