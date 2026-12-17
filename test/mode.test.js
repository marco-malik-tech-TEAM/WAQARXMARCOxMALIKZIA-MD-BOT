"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const modeCommand = require("../commands/mode");

test("mode all is normalized to public", () => {
    assert.equal(modeCommand.normalizeMode("all"), "public");
    assert.equal(modeCommand.normalizeMode(" ALL "), "public");
});

test("existing access modes remain unchanged", () => {
    assert.equal(modeCommand.normalizeMode("public"), "public");
    assert.equal(modeCommand.normalizeMode("private"), "private");
    assert.equal(modeCommand.normalizeMode("group"), "group");
    assert.equal(modeCommand.normalizeMode("unknown"), "unknown");
});
