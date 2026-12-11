// SPDX-License-Identifier: AGPL-3.0-or-later
import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { createConversationDebug } from "../src/core/content/chatgpt-debug.js";

function startCapture(showStop) {
	const doc = {
		defaultView: { navigator: { userAgent: "Test browser" } },
		documentElement: { outerHTML: "<html>First state</html>" },
		querySelectorAll: () => []
	};
	const controller = new globalThis.AbortController();
	const debug = createConversationDebug({ doc, version: "test", showStop, signal: controller.signal });
	return { debug, doc, controller };
}

test("Two concurrent failures preserve separate snapshots and wait for separate decisions", async () => {
	const stops = [];
	const { debug, doc } = startCapture(stop => new Promise(resolve => stops.push({ ...stop, resolve })));
	const first = debug.stop("picture", "Picture unavailable");
	doc.documentElement.outerHTML = "<html>Second state</html>";
	const second = debug.stop("picture", "Another picture unavailable");
	doc.documentElement.outerHTML = "<html>Later change</html>";
	await setImmediate();
	assert.equal(stops.length, 1);
	assert.match(stops[0].report(), /<html>First state<\/html>/);
	stops[0].resolve();
	await first;
	await setImmediate();
	assert.deepEqual(stops.map(stop => stop.number), [1, 2]);
	assert.match(stops[1].report(), /<html>Second state<\/html>/);
	stops[1].resolve();
	await second;
});

test("The same picture stops capture again only after it recovered and failed again", async () => {
	const stops = [];
	const { debug } = startCapture(stop => stops.push(stop.number));
	const entry = { key: "reply", node: { hasAttribute: () => false, querySelector: () => null, closest: () => null } };
	for (const missing of [true, true, false, true]) {
		debug.beginMessage(entry.key);
		if (missing) {
			await debug.stop("picture", "Picture unavailable", { entry, occurrence: "picture:reply/1" });
		}
		debug.endMessage(entry.key);
	}
	assert.deepEqual(stops, [1, 2]);
});

test("Cancel discards waiting reports before they can replace the clipboard", async () => {
	const stops = [];
	const { debug, controller } = startCapture(stop => {
		stops.push(stop.number);
		controller.abort();
	});
	const results = await Promise.allSettled([debug.stop("picture", "First"), debug.stop("picture", "Second")]);
	assert.deepEqual(results.map(result => result.reason.name), ["AbortError", "AbortError"]);
	assert.deepEqual(stops, [1]);
});
