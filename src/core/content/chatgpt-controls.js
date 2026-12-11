// SPDX-License-Identifier: AGPL-3.0-or-later
// ChatGPT uses the same HTML controls for the contents of a prompt and for
// actions on a reply. Keep their visible contents without carrying over actions.

export const TURN = "[data-turn-key],[data-content-search-turn-key],[data-talvt-turn-state]";
const ACTIONS = "[data-message-content-controls],[role='toolbar'],.turn-action-controls,[data-testid$='turn-action-button']";
const REFERENCE = "[data-prompt-link-label],[data-prompt-link-href]";
export const CONTROL = [
	REFERENCE, "button", "input", "select", "textarea", "summary", "label", "[role='button']", "[role='checkbox']",
	"[role='switch']", "[role='radio']", "[role='tab']", "[role='combobox']", "[role='textbox']",
	"[role='slider']", "[role='menuitem']", "[role='option']", "[aria-haspopup]", "[aria-expanded]", "[popovertarget]"
].join(",");
const GROUP = "form,details,nav,dialog,[role='navigation'],[role='menu'],[role='listbox'],[role='tablist']," + ACTIONS;
const ADJACENT = CONTROL + "," + ACTIONS;
const OUTSIDE_MESSAGE = "aside,nav,form,dialog,[role='navigation'],[role='dialog'],[contenteditable='true'],textarea,#prompt-textarea";

// A prompt reference is part of the message even if ChatGPT wraps it in
// controls that it omits from its own Copy command.
export function isActionArea(source) {
	if (source.matches(ACTIONS) || source.matches("[data-markdown-copy='exclude']") && source.querySelector(CONTROL)) {
		return !source.matches(REFERENCE) && !source.querySelector(REFERENCE);
	}
	return false;
}

// Some timelines put the disclosure between the prompt and answer and the
// action bar after the answer. Neither belongs to the page header or composer.
// Assign each such block once, even when both messages share the same turn.
export function adjacentControls(node, unitSelector) {
	const turn = node.closest(TURN);
	const before = [], after = [];
	if (turn && turn != node) {
		let previous, waiting = [];
		visit(turn);
		if (previous == node) {
			after.push(...waiting);
		}
		function visit(container) {
			for (const child of container.children) {
				if (child.matches(OUTSIDE_MESSAGE)) {
					continue;
				}
				if (child.matches(unitSelector)) {
					if (child == node) {
						before.push(...waiting);
					}
					waiting = [];
					previous = child;
				} else if (child.querySelector(unitSelector) || !child.matches(ADJACENT) && child.querySelector(ADJACENT)) {
					// Collect only the controls. Their wrapper may also contain
					// unrelated text or an unsent draft.
					visit(child);
				} else if (child.matches(ADJACENT)) {
					if (child.matches(ACTIONS) && previous) {
						if (previous == node) {
							after.push(child);
						}
					} else {
						waiting.push(child);
					}
				}
			}
		}
	}
	return { before, after };
}

export function controlKind(source) {
	if (source.matches(CONTROL) || source.localName == "a" && source.querySelector(CONTROL)) {
		return "control";
	}
	if (source.matches(GROUP)) {
		return "group";
	}
}

// Use a fresh element rather than disabling the live one. Firefox styles
// disabled buttons differently and a cloned form can still be submitted.
export function staticControl(source, archive, group) {
	const name = source.localName;
	const nativeField = name == "input" && ["checkbox", "radio", "range", "color"].includes(source.type);
	const target = archive.createElement(nativeField ? "input" : group ? "div" : "span");
	for (const attribute of ["id", "lang", "dir", "title", "aria-label"]) {
		if (source.hasAttribute(attribute)) {
			target.setAttribute(attribute, source.getAttribute(attribute));
		}
	}
	if (nativeField) {
		// Let Firefox paint the indicator. SingleFile rebuilds the state from
		// its own capture attributes when processing a preassembled document.
		target.type = source.type;
		target.inert = true;
		if (source.type == "checkbox" || source.type == "radio") {
			target.toggleAttribute("checked", source.checked);
			target.setAttribute("data-single-file-input-checked", source.checked);
		} else {
			for (const attribute of ["min", "max", "step"]) {
				if (source.hasAttribute(attribute)) {
					target.setAttribute(attribute, source.getAttribute(attribute));
				}
			}
			target.setAttribute("value", source.value);
			target.setAttribute("data-single-file-input-value", source.value);
		}
	} else if (name == "input" || name == "textarea") {
		if (source.type == "password") {
			target.textContent = "•".repeat(Math.min(source.value.length, 12));
		} else if (source.type == "file") {
			target.textContent = source.getAttribute("aria-label") || "";
		} else if (source.type == "image") {
			const image = archive.createElement("img");
			if (/^(https?:|blob:|data:image\/)/i.test(source.src)) {
				image.src = source.src;
			}
			image.alt = source.alt;
			target.append(image);
		} else {
			target.textContent = source.value || source.placeholder;
		}
	} else if (name == "select") {
		target.textContent = Array.from(source.selectedOptions, option => option.label).join(", ");
	}
	return target;
}
