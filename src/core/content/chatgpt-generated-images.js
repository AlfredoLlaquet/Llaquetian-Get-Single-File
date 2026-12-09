// SPDX-License-Identifier: AGPL-3.0-or-later
// A deleted image is a finished part of the transcript. Preserve the site's
// label without asking SingleFile to download an image that no longer exists.
// ChatGPT puts the actual reply picture and its temporary loading cover in separate children.
export const REPLY_IMAGE_COMPONENT = "[data-d-component='image']";
export const REPLY_IMAGE_COVER = REPLY_IMAGE_COMPONENT + " > [data-d-image-loading]";
const GALLERY = "[data-testid='generated-image-gallery'],[data-generated-image],[data-generated-image-thumbnail],[data-testid*='imagegen' i]";
const REMOVED = "[data-image-status='deleted'],[data-image-status='unavailable'],[data-state='deleted'],[data-testid='deleted-image'],[data-testid='image-deleted'],[data-testid='image-unavailable'],[data-image-deleted='true']";
const STATUS = "img,[role='img'],[role='status'],[role='alert'],button[disabled],[aria-disabled='true']";
const TERMINAL_LABEL = /^(?:(?:this |the |generated )?images? (?:was |were |has been |have been |is |are )?(?:deleted|removed|unavailable|no longer available)(?: from (?:your |the )?(?:space|library))?|(?:deleted|removed|unavailable) images?|(?:esta |la )?imagen (?:eliminada|borrada|no disponible)|(?:aquesta |la )?imatge (?:eliminada|esborrada|no disponible))[.!]?$/i;

export function generatedImageTile(source) {
	return source.closest(GALLERY);
}

export function generatedImageStatus(source) {
	const gallery = generatedImageTile(source);
	const terminal = source.matches(REMOVED);
	if (source.localName == "img" && source.naturalWidth) {
		return;
	}
	if (!terminal && !source.matches(STATUS) && !(gallery && !source.childElementCount)) {
		return;
	}
	const label = (source.getAttribute("aria-label") || source.getAttribute("alt") || source.getAttribute("title") || source.textContent).trim();
	const finalTile = gallery && source.matches("[role='img'],button[disabled]") && label &&
		!source.matches("[aria-busy='true'],[data-markdown-media-loading='true']") &&
		!source.querySelector("img,canvas,iframe,[role='progressbar'],[aria-busy='true'],.animate-spin") && !/^(?:loading|generating|cargando|generando)\b/i.test(label);
	if (terminal || TERMINAL_LABEL.test(label) || finalTile || gallery && source.matches("img[src],img[srcset]") && source.complete && !source.naturalWidth) {
		// Containers can hold a deleted tile, live siblings, and the answer itself. Replace only a leaf or its status control.
		if (!source.matches("img") && source.querySelector("p,pre,table,iframe,canvas,img[src],img[srcset]") ||
			source.matches("[data-message-author-role],[data-message-role],[data-turn]")) {
			return;
		}
		return !label ? "Image unavailable" : source.localName == "img" && !TERMINAL_LABEL.test(label) ? label + " (image unavailable)" : label;
	}
}

export function replyMediaLoading(node, top, bottom, loadingPictures) {
	let visible, pictureIndex = 0;
	for (const element of node.querySelectorAll(REPLY_IMAGE_COMPONENT + ",img,[data-markdown-media-loading='true']," + REMOVED + ",[role='img'],[role='status']")) {
		const picture = element.matches(REPLY_IMAGE_COMPONENT);
		if (!picture && !generatedImageTile(element) && !element.hasAttribute("data-markdown-media-loading") && !element.matches(REMOVED)) {
			continue;
		}
		const index = pictureIndex++;
		const rect = element.getBoundingClientRect();
		if (!rect.height || rect.bottom <= top || rect.top >= bottom) {
			continue;
		}
		visible = true;
		let pending = false;
		if (picture) {
			const image = element.querySelector(":scope > img");
			if (!image?.naturalWidth && !(image && generatedImageStatus(image))) {
				pending = true;
			}
		} else if ((element.hasAttribute("data-markdown-media-loading") || element.localName == "img" &&
			(!element.complete || !element.currentSrc && !element.getAttribute("src"))) && !generatedImageStatus(element)) {
			pending = true;
		}
		if (pending) {
			if (!loadingPictures) {
				return true;
			}
			loadingPictures.push({ element, index });
		}
	}
	return loadingPictures?.length ? true : visible ? false : undefined;
}
