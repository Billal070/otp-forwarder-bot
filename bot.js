const { Telegraf } = require("telegraf");
const axios = require("axios");
const cheerio = require("cheerio");

// ─── CONFIG (set these in Railway environment variables) ────────────────────────
const BOT_TOKEN = process.env.BOT_TOKEN;
const GROUP_CHAT_ID = process.env.GROUP_CHAT_ID;
const CHECK_INTERVAL = 10000; // Check every 10 seconds

if (!BOT_TOKEN || !GROUP_CHAT_ID) {
  console.error("❌ BOT_TOKEN or GROUP_CHAT_ID is not set!");
  process.exit(1);
}

const COOKIES = process.env.IVAS_COOKIES;
if (!COOKIES) {
  console.error("❌ IVAS_COOKIES is not set!");
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);

// ─── TRACK SEEN MESSAGES ────────────────────────────────────────────────────────
const seenMessages = new Set();
let isFirstRun = true;

// ─── FETCH MESSAGES FROM IVASMS ─────────────────────────────────────────────────
async function fetchMessages() {
  try {
    const response = await axios.get("https://www.ivasms.com/portal/sms", {
      headers: {
        "Cookie": COOKIES,
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Referer": "https://www.ivasms.com/portal",
      },
      timeout: 15000,
    });

    const $ = cheerio.load(response.data);
    const messages = [];

    // Try table layout first
    $("table tbody tr").each((i, row) => {
      const cols = $(row).find("td");
      if (cols.length >= 3) {
        const number = $(cols[0]).text().trim();
        const sender = $(cols[1]).text().trim();
        const message = $(cols[2]).text().trim();
        const time = cols.length >= 4 ? $(cols[3]).text().trim() : "";
        if (number && message) {
          messages.push({ number, sender, message, time });
        }
      }
    });

    // Fallback: card/div layout
    if (messages.length === 0) {
      $("[class*='sms'],[class*='message'],[class*='inbox']").each((i, el) => {
        const text = $(el).text().trim().replace(/\s+/g, " ");
        if (text.length > 5) {
          messages.push({ number: "N/A", sender: "N/A", message: text, time: "" });
        }
      });
    }

    return messages;
  } catch (err) {
    console.error("❌ Failed to fetch:", err.message);
    return null;
  }
}

function messageId(msg) {
  return `${msg.number}|${msg.message}`;
}

function formatMessage(msg) {
  return (
    `📩 *New OTP Received!*\n\n` +
    `📱 *Number:* \`${msg.number}\`\n` +
    `👤 *From:* ${msg.sender || "Unknown"}\n` +
    `💬 *Message:* \`${msg.message}\`` +
    (msg.time ? `\n🕐 *Time:* ${msg.time}` : "")
  );
}

// ─── POLLING LOOP ────────────────────────────────────────────────────────────────
async function checkForNewMessages() {
  console.log("🔍 Checking for new messages...");
  const messages = await fetchMessages();

  if (!messages) return;
  if (messages.length === 0) { console.log("📭 No messages."); return; }

  if (isFirstRun) {
    messages.forEach((msg) => seenMessages.add(messageId(msg)));
    console.log(`✅ First run: ${messages.length} existing message(s) marked as seen.`);
    isFirstRun = false;
    return;
  }

  for (const msg of messages) {
    const id = messageId(msg);
    if (!seenMessages.has(id)) {
      seenMessages.add(id);
      try {
        await bot.telegram.sendMessage(GROUP_CHAT_ID, formatMessage(msg), { parse_mode: "Markdown" });
        console.log(`✅ Forwarded: ${msg.number}`);
      } catch (err) {
        console.error("❌ Telegram send failed:", err.message);
      }
    }
  }
}

// ─── START ───────────────────────────────────────────────────────────────────────
(async () => {
  console.log("🤖 OTP Forwarder Bot started!");
  try {
    await bot.telegram.sendMessage(
      GROUP_CHAT_ID,
      "🟢 *OTP Forwarder Bot is now online!*\nI'll forward new OTPs from ivasms.com here automatically.",
      { parse_mode: "Markdown" }
    );
  } catch (err) {
    console.error("❌ Startup message failed. Check GROUP_CHAT_ID:", err.message);
  }

  await checkForNewMessages();
  setInterval(checkForNewMessages, CHECK_INTERVAL);
})();

process.once("SIGINT", () => process.exit(0));
process.once("SIGTERM", () => process.exit(0));
