"use strict";

// Reserve two rows for Previous/Next on middle pages; WhatsApp list messages
// support at most ten rows in a section.
const PAGE_SIZE = 8;
const MAX_ROWS = 10;

function makeRow(title, description, rowId) {
    return {
        title: String(title).slice(0, 24),
        description: String(description || "").slice(0, 72),
        rowId: String(rowId).slice(0, 200)
    };
}

function pageNumber(value) {
    const parsed = Number.parseInt(value, 10);
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : 0;
}

function categoryPage({ order, groups, page = 0, prefix = ".", icons = {} }) {
    const safePage = pageNumber(page);
    const pageCount = Math.max(1, Math.ceil(order.length / PAGE_SIZE));
    const current = Math.min(safePage, pageCount - 1);
    const items = order.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);
    const rows = items.map(section => makeRow(
        `${icons[section] || "📁"} ${section}`,
        `${(groups.get(section) || []).length} commands`,
        `${prefix}menupick ${section} 0`
    ));

    if (current > 0) {
        rows.unshift(makeRow("⬅ Previous", "Previous category page", `${prefix}menupick _categories ${current - 1}`));
    }
    if (current + 1 < pageCount) {
        rows.push(makeRow("➡ More categories", "Open the next category page", `${prefix}menupick _categories ${current + 1}`));
    }

    return {
        title: `Menu categories (${current + 1}/${pageCount})`,
        text: "Choose a category to view its commands. Commands needing a value will show their usage after selection.",
        buttonText: "Choose category",
        sections: [{ title: "Categories", rows: rows.slice(0, MAX_ROWS) }]
    };
}

function commandPage({ section, commands, page = 0, prefix = "." }) {
    const safePage = pageNumber(page);
    const pageCount = Math.max(1, Math.ceil(commands.length / PAGE_SIZE));
    const current = Math.min(safePage, pageCount - 1);
    const items = commands.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);
    const rows = items.map(command => makeRow(
        `${prefix}${command.name}`,
        command.description || `Run ${command.name}`,
        `${prefix}${command.name}`
    ));

    if (current > 0) {
        rows.unshift(makeRow("⬅ Previous", "Previous command page", `${prefix}menupick ${section} ${current - 1}`));
    }
    if (current + 1 < pageCount) {
        rows.push(makeRow("➡ More commands", "Open the next command page", `${prefix}menupick ${section} ${current + 1}`));
    }

    return {
        title: `${section} commands (${current + 1}/${pageCount})`,
        text: "Tap a command. If it needs an argument, send it again with the required text or link.",
        buttonText: "Choose command",
        sections: [{ title: section, rows: rows.slice(0, MAX_ROWS) }]
    };
}

async function sendPicker(sock, jid, payload, quoted) {
    return sock.sendMessage(jid, payload, quoted ? { quoted } : undefined);
}

module.exports = {
    PAGE_SIZE,
    MAX_ROWS,
    categoryPage,
    commandPage,
    sendPicker
};
