"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { categoryPage, commandPage, MAX_ROWS, PAGE_SIZE } = require("../utils/menuPicker");

test("category picker paginates and never exceeds WhatsApp row limits", () => {
    const order = Array.from({ length: 19 }, (_, index) => `SECTION_${index}`);
    const groups = new Map(order.map(section => [section, Array(3).fill("cmd")]));
    const first = categoryPage({ order, groups, prefix: "." });
    const middle = categoryPage({ order, groups, page: 1, prefix: "." });
    const last = categoryPage({ order, groups, page: 2, prefix: "." });

    assert.ok(first.sections[0].rows.length <= MAX_ROWS);
    assert.ok(middle.sections[0].rows.length <= MAX_ROWS);
    assert.ok(last.sections[0].rows.length <= MAX_ROWS);
    assert.ok(first.sections[0].rows.some(row => row.rowId === ".menupick _categories 1"));
    assert.ok(middle.sections[0].rows.some(row => row.rowId === ".menupick _categories 0"));
    assert.ok(middle.sections[0].rows.some(row => row.rowId === ".menupick _categories 2"));
    assert.ok(last.sections[0].rows.some(row => row.rowId === ".menupick _categories 1"));
});

test("command picker makes commands tappable and paginates navigation", () => {
    const commands = Array.from({ length: PAGE_SIZE * 3 }, (_, index) => ({
        name: `command${index}`,
        description: `Description ${index}`
    }));
    const middle = commandPage({ section: "TOOLS", commands, page: 1, prefix: "." });

    assert.ok(middle.sections[0].rows.length <= MAX_ROWS);
    assert.ok(middle.sections[0].rows.some(row => row.rowId === ".menupick TOOLS 0"));
    assert.ok(middle.sections[0].rows.some(row => row.rowId === ".menupick TOOLS 2"));
    assert.ok(middle.sections[0].rows.some(row => /^\.command\d+$/.test(row.rowId)));
});

test("invalid and out-of-range page numbers safely resolve to page zero or last page", () => {
    const order = ["MAIN", "TOOLS"];
    const groups = new Map([["MAIN", ["ping"]], ["TOOLS", ["alive"]]]);
    assert.match(categoryPage({ order, groups, page: "-2" }).title, /1\/1/);
    assert.match(commandPage({ section: "TOOLS", commands: [{ name: "alive" }], page: 999 }).title, /1\/1/);
});
