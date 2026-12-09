// SPDX-License-Identifier: AGPL-3.0-or-later
/* global browser, Blob, URL */

// A tab with no working content script cannot display the normal pause panel.
// Preserve what Firefox still lets us read before focusing the fallback report.
export async function showDebugStartupError(tab, error, automaticCopy) {
	const details = { time: new Date().toISOString(), extensionVersion: browser.runtime.getManifest().version,
		browser: globalThis.navigator.userAgent, page: tab.url, stage: "Starting or contacting the capture in Firefox",
		message: error.message || String(error), stack: error.stack, automaticCopy };
	let html;
	try {
		[html] = await browser.tabs.executeScript(tab.id, { frameId: 0, code:
			"if (location.href === " + JSON.stringify(tab.url) + ") { (document.doctype ? new XMLSerializer().serializeToString(document.doctype) + '\\n' : '') + document.documentElement.outerHTML }" });
	} catch (readError) {
		details.pageAccess = String(readError);
	}
	const report = "Llaquetian Get Single File — debug report\n\n" + JSON.stringify(details, null, 2) +
		"\n\nFull live page HTML at the stop\n\n" + (html || "Firefox could not read the conversation tab.");
	const url = URL.createObjectURL(new Blob([JSON.stringify({ report, automaticCopy })], { type: "application/json" }));
	try {
		const reportTab = await browser.tabs.create({ url: browser.runtime.getURL("src/ui/pages/chatgpt-debug-start.html") + "#" + encodeURIComponent(url) });
		const closed = id => {
			if (id == reportTab.id) {
				URL.revokeObjectURL(url);
				browser.tabs.onRemoved.removeListener(closed);
			}
		};
		browser.tabs.onRemoved.addListener(closed);
	} catch (openError) {
		URL.revokeObjectURL(url);
		throw openError;
	}
}
