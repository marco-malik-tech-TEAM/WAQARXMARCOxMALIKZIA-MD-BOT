"use strict";

const fs = require("fs");
const axios = require("axios");
const config = require("../config/config");

const REPO_URL = `https://github.com/${config.GITHUB_USER}/${config.GITHUB_REPO}`;
const FORK_URL = `${REPO_URL}/fork`;

// Paste your host's "deploy" link here (or set DEPLOY_URL in your host's variables).
// While it is empty, the Deploy button is left out.
const DEPLOY_URL = process.env.DEPLOY_URL || "";

// The page where people get their session ID.
const PAIR_SITE_URL = config.SITE_URL;

const FOOTER_TEXT = "⚜️ 3X LEGENDS ⚜️";

function urlButton(label, url) {
    return {
        name: "cta_url",
        buttonParamsJson: JSON.stringify({
            display_text: label,
            url
        })
    };
}

function buildCard({ stars, forks, size }) {
    const accessText = config.GITHUB_REPO_PUBLIC
        ? "Public — fork is available"
        : "Private — GitHub access required";
    return [
        "┌─〔 3X LEGENDS REPO 〕",
        "│",
        `│ ✧ *Name* : ${config.GITHUB_REPO}`,
        `│ ✧ *Owner* : ${config.GITHUB_USER}`,
        `│ ✧ *Access* : ${accessText}`,
        `│ ✧ *Stars* : ${stars} ⭐`,
        `│ ✧ *Forks* : ${forks} 🍴`,
        `│ ✧ *Size* : ${size}`,
        config.GITHUB_REPO_PUBLIC
            ? "│ _Don't forget to star the repo!_ ⭐"
            : "│ Ask the owner for GitHub access.",
        "└────"
    ].join("\n");
}

module.exports = {
    name: "repo",
    aliases: ["repository", "script", "source"],

    async execute(sock, from, args, msg) {
        let stars = "-";
        let forks = "-";
        let size = "-";

        if (config.GITHUB_REPO_PUBLIC) {
            try {
                // Live numbers from GitHub. If GitHub is slow the card still sends.
                const res = await axios.get(
                    `https://api.github.com/repos/${config.GITHUB_USER}/${config.GITHUB_REPO}`,
                    { timeout: 1800 }
                );

                stars = res.data.stargazers_count;
                forks = res.data.forks_count;
                size = `${res.data.size} KB`;
            } catch (error) {
                console.log("GitHub API error:", error.message);
            }
        }

        const card = buildCard({ stars, forks, size });
        const hasImage = fs.existsSync(config.REPO_IMAGE);

        const buttons = [];

        if (DEPLOY_URL) buttons.push(urlButton("Deploy Free", DEPLOY_URL));

        if (config.GITHUB_REPO_PUBLIC) {
            buttons.push(urlButton("Fork Repo", FORK_URL));
        } else {
            buttons.push(urlButton("Open Repository", REPO_URL));
        }
        if (PAIR_SITE_URL) buttons.push(urlButton("Pair Site", PAIR_SITE_URL));

        // Picture + card + buttons.
        try {
            const { sendButtons } = require("gifted-btns");

            await sendButtons(sock, from, {
                title: "",
                text: card,
                footer: FOOTER_TEXT,
                ...(hasImage ? { image: { url: config.REPO_IMAGE } } : {}),
                buttons
            }, { quoted: msg });

            return;
        } catch (error) {
            console.log("Repo buttons failed, sending plain card:", error.message);
        }

        // Plain version if the buttons cannot be sent.
        const links = [`🔗 *Repository:* ${REPO_URL}`];
        links.push(config.GITHUB_REPO_PUBLIC
            ? `🍴 *Fork:* ${FORK_URL}`
            : "ℹ️ Repository is private; GitHub access must be granted by its owner.");
        links.push(PAIR_SITE_URL
            ? `🔐 *Pair site:* ${PAIR_SITE_URL}`
            : "⚠️ Pairing site URL is not configured. Set PAIR_SITE_URL or enable the Railway public domain.");
        const caption = `${card}\n\n${links.join("\n")}`;

        if (hasImage) {
            try {
                return await sock.sendMessage(
                    from,
                    { image: fs.readFileSync(config.REPO_IMAGE), caption },
                    { quoted: msg }
                );
            } catch (error) {
                console.log("Repo image failed:", error.message);
            }
        }

        await sock.sendMessage(from, { text: caption }, { quoted: msg });
    }
};
