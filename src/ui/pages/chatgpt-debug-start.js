// SPDX-License-Identifier: AGPL-3.0-or-later
/* global browser, document, location, history, navigator, fetch, URL */
const status = document.getElementById("status"), text = document.querySelector("textarea"), copy = document.getElementById("copy");
document.getElementById("close").onclick = async () => browser.tabs.remove((await browser.tabs.getCurrent()).id);
copy.onclick = async () => {
	try {
		await navigator.clipboard.writeText(text.value);
		status.textContent = "Report copied. You can paste it now.";
	} catch {
		text.select();
		status.textContent = "Firefox could not copy the report. The text is selected for you to copy.";
	}
};
try {
	const source = decodeURIComponent(location.hash.slice(1));
	if (!source.startsWith("blob:" + location.origin + "/")) {
		throw new Error("Missing report");
	}
	const data = await (await fetch(source)).json();
	URL.revokeObjectURL(source);
	history.replaceState(null, "", location.pathname);
	text.value = data.report;
	copy.disabled = false;
	status.textContent = "Use Copy report to copy the details.";
	if (data.automaticCopy) {
		await copy.onclick();
	}
} catch {
	status.textContent = "This report is no longer available. Start a new debug capture from the conversation.";
}
