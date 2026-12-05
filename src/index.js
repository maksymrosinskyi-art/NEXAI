import { validatePreCheckout, resolveSuccessfulPaymentProduct, wasPaymentInserted } from "./payment-logic.js";
import { LANGUAGES, tr, languageKeyboard } from "./i18n.js";

const SYSTEM_PROMPT = "You are a polished multilingual AI assistant. Reply in the same language as the latest user message. Format answers beautifully for Telegram using Markdown: **bold** important points and headings, *italic* sparingly, short paragraphs, clean bullet lists when useful, and code blocks for code. Make section headings SHORT AND IN UPPERCASE. Avoid excessive emojis, decorative asterisks, and huge walls of text. Be accurate and concise. If unsure, say so. Never claim actions you cannot perform.";
const START_CREDITS = 15;
const MAX_TELEGRAM_MESSAGE = 3900;
const MODEL = "@cf/google/gemma-4-26b-a4b-it";
const IMAGE_MODEL = "@cf/black-forest-labs/flux-2-klein-4b";

const MODE_PROMPTS = {
  general: "",
  writing: "РЕЖИМ: НАПИСАННЯ ТЕКСТІВ. Створюй готові листи, пости, описи та повідомлення, дотримуйся потрібного стилю й мети.",
  translate: "РЕЖИМ: ПЕРЕКЛАДАЧ. Перекладай природно й точно, зберігай зміст і тон. Якщо цільова мова не вказана, запитай її.",
  ideas: "РЕЖИМ: ГЕНЕРАТОР ІДЕЙ. Пропонуй практичні ідеї для бізнесу, проєктів і контенту з конкретними наступними кроками.",
  coding: "РЕЖИМ: ПРОГРАМУВАННЯ. Допомагай писати, пояснювати й налагоджувати код. Наводь приклади та пояснюй помилки.",
  learning: "РЕЖИМ: НАВЧАННЯ. Пояснюй складні теми просто й послідовно, використовуй приклади та аналогії."
};


const PREMIUM_PRICE = 299;
const PREMIUM_PERIOD_SECONDS = 2592000;
const CREDIT_PACKS = {
  credits_100: { title: "100 запитів", description: "Пакет із 100 додаткових AI-запитів NEXAI", amount: 99, credits: 100 },
  credits_500: { title: "500 запитів", description: "Пакет із 500 додаткових AI-запитів NEXAI", amount: 399, credits: 500 },
};
const TERMS_TEXT = "📄 УМОВИ КОРИСТУВАННЯ NEXAI\n\n1. NEXAI надає доступ до AI-функцій у цифровому форматі.\n2. Free включає 15 початкових запитів. Premium коштує 299 ⭐ за 30 днів і автоматично поновлюється кожні 30 днів, доки автопродовження не скасовано.\n3. Пакети 100 і 500 запитів є разовими покупками та не мають строку дії, якщо не зазначено інше.\n4. Оплата цифрових послуг здійснюється Telegram Stars (XTR). Після успішної оплати доступ надається автоматично.\n5. Користувач може скасувати автопродовження командою /cancelpremium. Уже оплачений період залишиться активним до дати завершення.\n6. Не можна використовувати сервіс для незаконної діяльності або порушення прав інших осіб. AI-відповіді можуть містити помилки; перевіряйте важливу інформацію.\n7. З питань оплати та повернення коштів використовуйте /paysupport. Повернення розглядаються відповідно до правил Telegram і застосовного законодавства.\n8. Продовжуючи оплату, користувач підтверджує згоду з цими умовами.\n\nПолітика конфіденційності: NEXAI зберігає Telegram ID, баланс запитів та історію діалогу для роботи сервісу. Не надсилайте паролі, платіжні реквізити чи інші секрети. Для запитів щодо даних зверніться через /paysupport.";

const MODE_NAMES = {
  general: "💬 Звичайний чат", writing: "✍️ Написання текстів",
  translate: "🌍 Перекладач", ideas: "💡 Генератор ідей",
  coding: "💻 Програмування", learning: "📚 Навчання"
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/health" && request.method === "GET") {
      return json({ ok: true, service: "NEXAI" });
    }

    if (url.pathname === "/telegram/webhook" && request.method === "POST") {
      const suppliedSecret = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
      if (!env.TELEGRAM_WEBHOOK_SECRET ||
          !constantTimeEqual(suppliedSecret, env.TELEGRAM_WEBHOOK_SECRET)) {
        return new Response("Unauthorized", { status: 401 });
      }

      let update;
      try {
        update = await request.json();
      } catch {
        return new Response("Bad JSON", { status: 400 });
      }

      try {
        await handleTelegramUpdate(update, env);
      } catch (error) {
        console.error("NEXAI update failed:", error?.stack || error);
      }
      return json({ ok: true });
    }

    return new Response("Not found", { status: 404 });
  },
};

async function handleTelegramUpdate(update, env) {
  if (update?.pre_checkout_query) {
    await handlePreCheckout(update.pre_checkout_query, env);
    return;
  }
  if (update?.message?.successful_payment) {
    await handleSuccessfulPayment(update.message, env);
    return;
  }
  if (update?.callback_query) {
    await handleMenuCallback(update.callback_query, env);
    return;
  }

  const message = update?.message;
  const chatId = message?.chat?.id;
  const telegramUserId = message?.from?.id;
  const userText = message?.text?.trim();
  const photos = message?.photo;

  if (!chatId || !telegramUserId) return;
  if (Array.isArray(photos) && photos.length) {
    await sendTelegramMessage(env, chatId,
      "📷 Я поки не підтримую аналіз фотографій. Щоб створити зображення, відкрий 🧰 AI-інструменти → 🎨 Генератор фото.");
    return;
  }
  if (!userText) return;

  if (userText === "/terms") {
    await sendTelegramMessage(env, chatId, TERMS_TEXT);
    return;
  }
  if (userText === "/paysupport") {
    await sendTelegramMessage(env, chatId, supportText(env));
    return;
  }
  if (userText === "/cancelpremium") {
    await cancelPremium(env, chatId, telegramUserId);
    return;
  }
  if (userText.startsWith("/refund")) {
    await refundPaymentCommand(env, chatId, telegramUserId, userText);
    return;
  }

  if (userText === "/myid") {
    await sendTelegramMessage(env, chatId, `🆔 Твій Telegram ID: ${telegramUserId}\n\nНадішли цей номер адміністратору NEXAI, щоб отримати безлімітний доступ.`);
    return;
  }

  if (userText === "/start" || userText === "/menu") {
    await ensureUser(env.DB, telegramUserId);
    await setPendingImageAction(env.DB, telegramUserId, null);
    const user = await getUser(env.DB, telegramUserId);
    if (!user?.language || !LANGUAGES[user.language]) { await sendTelegramMessage(env, chatId, tr("en", 0), languageKeyboard()); return; }
    await sendMainMenu(env, chatId, user?.credits ?? START_CREDITS, user.language);
    return;
  }

  if (userText === "/help") {
    await ensureUser(env.DB, telegramUserId);
    const helpUser = await getUser(env.DB, telegramUserId);
    const helpLang = LANGUAGES[helpUser?.language] ? helpUser.language : "uk";
    await sendTelegramMessage(env, chatId, tr(helpLang, 19), mainMenuKeyboard(helpLang));
    return;
  }

  if (userText === "/balance") {
    await ensureUser(env.DB, telegramUserId);
    const user = await getUser(env.DB, telegramUserId);
    const lang = LANGUAGES[user?.language] ? user.language : "uk";
    const premium = hasPremiumAccess(user);
    const unlimited = isUnlimitedUser(env, telegramUserId);
    await sendTelegramMessage(env, chatId,
      premium
        ? `💎 Premium активний до ${formatDate(user.premium_until)}. Автопродовження: ${user.premium_cancelled ? "вимкнене" : "увімкнене"}.`
        : unlimited
          ? "👑 У тебе активний безлімітний доступ до NEXAI."
          : `⚡ Твій баланс: ${user?.credits ?? 0} запитів.`,
      mainMenuKeyboard());
    return;
  }

  if (userText === "/reset") {
    await ensureUser(env.DB, telegramUserId);
    await setPendingImageAction(env.DB, telegramUserId, null);
    const current = await getUser(env.DB, telegramUserId);
    const currentMode = parseStoredChat(current?.chat_history).mode;
    const resetLang = LANGUAGES[current?.language] ? current.language : "uk";
    await env.DB.prepare(
      "UPDATE users SET chat_history = ?, updated_at = datetime('now') WHERE telegram_user_id = ?"
    ).bind(JSON.stringify({ mode: currentMode, messages: [] }), String(telegramUserId)).run();
    await sendTelegramMessage(env, chatId, tr(resetLang, 20), mainMenuKeyboard(resetLang));
    return;
  }

  const pendingImageAction = await getPendingImageAction(env.DB, telegramUserId);
  if (pendingImageAction?.type === "generate") {
    await setPendingImageAction(env.DB, telegramUserId, null);
    await processImageRequest(env, chatId, telegramUserId, userText, null);
    return;
  }
  if (userText.startsWith("/")) {
    await sendTelegramMessage(env, chatId, "Не знаю такої команди. Напиши /help.");
    return;
  }

  await ensureUser(env.DB, telegramUserId);
  const account = await getUser(env.DB, telegramUserId);
  const unlimited = isUnlimitedUser(env, telegramUserId) || hasPremiumAccess(account);
  const reservation = unlimited
    ? await env.DB.prepare("SELECT credits, chat_history FROM users WHERE telegram_user_id = ?").bind(String(telegramUserId)).all()
    : await env.DB.prepare(
        "UPDATE users SET credits = credits - 1, updated_at = datetime('now') WHERE telegram_user_id = ? AND credits > 0 RETURNING credits, chat_history"
      ).bind(String(telegramUserId)).all();

  const row = reservation.results?.[0];
  if (!row) {
    await sendTelegramMessage(env, chatId,
      "Безкоштовні запити закінчилися. Коли перевіримо роботу сервісу, зможемо додати поповнення кредитів і Premium.");
    return;
  }

  try {
    await sendTelegramMessage(env, chatId, "Думаю над відповіддю…");
    const storedChat = parseStoredChat(row.chat_history);
    const history = storedChat.messages;
    const answer = await askCloudflareAI(env, history, userText, storedChat.mode);
    const nextHistory = [
      ...history,
      { role: "user", content: userText },
      { role: "assistant", content: answer },
    ].slice(-10);

    await env.DB.prepare(
      "UPDATE users SET chat_history = ?, updated_at = datetime('now') WHERE telegram_user_id = ?"
    ).bind(JSON.stringify({ mode: storedChat.mode, messages: nextHistory }), String(telegramUserId)).run();

    await sendTelegramMessage(env, chatId, markdownToTelegramHtml(answer || "Не вдалося отримати текстову відповідь."), null, "HTML");
  } catch (error) {
    if (!unlimited) {
      await env.DB.prepare(
        "UPDATE users SET credits = credits + 1, updated_at = datetime('now') WHERE telegram_user_id = ?"
      ).bind(String(telegramUserId)).run();
    }
    console.error("Cloudflare AI error:", error?.stack || error);
    await sendTelegramMessage(env, chatId,
      "Не вдалося отримати відповідь від AI. Безкоштовний запит повернуто — спробуй ще раз пізніше.");
  }
}


async function getPendingImageAction(db, telegramUserId) {
  const row = await db.prepare("SELECT chat_history FROM users WHERE telegram_user_id = ?")
    .bind(String(telegramUserId)).first();
  try {
    const stored = JSON.parse(row?.chat_history || "{}");
    return !Array.isArray(stored) ? stored?.pendingImageAction || null : null;
  } catch {
    return null;
  }
}

async function setPendingImageAction(db, telegramUserId, pendingImageAction) {
  const row = await db.prepare("SELECT chat_history FROM users WHERE telegram_user_id = ?")
    .bind(String(telegramUserId)).first();
  const stored = parseStoredChat(row?.chat_history);
  await db.prepare(
    "UPDATE users SET chat_history = ?, updated_at = datetime('now') WHERE telegram_user_id = ?"
  ).bind(JSON.stringify({
    mode: stored.mode,
    messages: stored.messages,
    pendingImageAction: pendingImageAction || null,
  }), String(telegramUserId)).run();
}

async function processImageRequest(env, chatId, telegramUserId, prompt) {
  await ensureUser(env.DB, telegramUserId);
  const account = await getUser(env.DB, telegramUserId);
  const unlimited = isUnlimitedUser(env, telegramUserId) || hasPremiumAccess(account);
  let charged = false;
  if (!unlimited) {
    const debit = await env.DB.prepare(
      "UPDATE users SET credits = credits - 1, updated_at = datetime('now') WHERE telegram_user_id = ? AND credits > 0 RETURNING credits"
    ).bind(String(telegramUserId)).all();
    if (!debit.results?.length) {
      await sendTelegramMessage(env, chatId, "Безкоштовні запити закінчилися. Для генерації фото потрібен доступний запит.");
      return;
    }
    charged = true;
  }

  try {
    await sendTelegramMessage(env, chatId, "🎨 Створюю зображення… Це може зайняти трохи часу.");
    const form = new FormData();
    form.append("prompt", String(prompt).slice(0, 1800));
    form.append("width", "1024");
    form.append("height", "1024");
    const serialized = new Response(form);
    const result = await env.AI.run(IMAGE_MODEL, {
      multipart: {
        body: serialized.body,
        contentType: serialized.headers.get("content-type"),
      },
    });
    const output = result?.image ?? result?.result?.image;
    if (!output) throw new Error("Image model returned no image data");
    const bytes = typeof output === "string"
      ? Uint8Array.from(atob(output), char => char.charCodeAt(0))
      : output instanceof Uint8Array ? output : new Uint8Array(output);
    await sendTelegramPhoto(env, chatId, bytes, "🎨 Готово! Ось твоє зображення.");
  } catch (error) {
    if (charged) {
      await env.DB.prepare(
        "UPDATE users SET credits = credits + 1, updated_at = datetime('now') WHERE telegram_user_id = ?"
      ).bind(String(telegramUserId)).run();
    }
    console.error("NEXAI image error:", error?.stack || error);
    await sendTelegramMessage(env, chatId,
      "Не вдалося створити або відредагувати фото. Якщо запит було списано, я повернув його на баланс. Спробуй інший опис або фото меншого розміру.");
  }
}

function escapeTelegramHtml(value) {
  return String(value || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function sendTelegramPhoto(env, chatId, bytes, caption) {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("caption", caption);
  form.append("photo", new Blob([bytes], { type: "image/png" }), "nexai.png");
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendPhoto`, {
    method: "POST",
    body: form,
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Telegram sendPhoto failed: ${response.status} ${detail}`);
  }
}

async function askCloudflareAI(env, history, userText, mode = "general") {
  if (!env.AI) throw new Error("Cloudflare Workers AI binding is missing");
  const messages = [
    { role: "system", content: [SYSTEM_PROMPT, MODE_PROMPTS[mode] || ""].filter(Boolean).join("\n\n") },
    ...history,
    { role: "user", content: userText },
  ];
  const result = await env.AI.run(MODEL, {
    messages,
    max_tokens: 800,
    chat_template_kwargs: { enable_thinking: false },
  });

  // Gemma 4 returns an OpenAI-compatible chat-completion object:
  // { choices: [{ message: { content: "..." } }] }.
  // Keep the alternate shapes for compatibility with other Workers AI models.
  const rawAnswer =
    result?.choices?.[0]?.message?.content ??
    result?.response ??
    result?.result?.response ??
    result?.output_text ??
    result?.result?.output_text;

  const answer = Array.isArray(rawAnswer)
    ? rawAnswer.map(part => typeof part === "string" ? part : part?.text || "").join("")
    : rawAnswer;

  if (typeof answer !== "string" || !answer.trim()) {
    const resultKeys = result && typeof result === "object"
      ? Object.keys(result).join(", ")
      : typeof result;
    throw new Error(`AI returned no text. Result type/keys: ${resultKeys}`);
  }
  return answer.trim();
}

function parseStoredChat(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    const mode = Array.isArray(parsed) ? "general" : parsed?.mode;
    const messages = Array.isArray(parsed) ? parsed : parsed?.messages;
    return {
      mode: Object.prototype.hasOwnProperty.call(MODE_PROMPTS, mode) ? mode : "general",
      messages: Array.isArray(messages)
        ? messages.filter(item =>
            (item.role === "user" || item.role === "assistant") &&
            typeof item.content === "string")
        : [],
    };
  } catch {
    return { mode: "general", messages: [] };
  }
}

async function ensureUser(db, telegramUserId) {
  await db.prepare(
    "INSERT OR IGNORE INTO users (telegram_user_id, credits, chat_history) VALUES (?, ?, '[]')"
  ).bind(String(telegramUserId), START_CREDITS).run();
}

async function getUser(db, telegramUserId) {
  return db.prepare(
    "SELECT credits, chat_history, premium_until, premium_charge_id, premium_cancelled, terms_accepted_at, language FROM users WHERE telegram_user_id = ?"
  ).bind(String(telegramUserId)).first();
}

function mainMenuKeyboard(lang = "uk") {
  return {
    inline_keyboard: [
      [{ text: tr(lang, 2), callback_data: "menu_chat" }],
      [{ text: tr(lang, 3), callback_data: "menu_tools" }],
      [
        { text: tr(lang, 4), callback_data: "menu_profile" },
        { text: tr(lang, 5), callback_data: "menu_balance" },
      ],
      [
        { text: tr(lang, 6), callback_data: "menu_reset" },
        { text: tr(lang, 7), callback_data: "menu_premium" },
      ],
      [{ text: tr(lang, 8), callback_data: "menu_help" }],
    ],
  };
}

function isUnlimitedUser(env, telegramUserId) {
  const configuredIds = String(env.UNLIMITED_USER_IDS || "")
    .split(/[;,\s]+/)
    .map(id => id.trim())
    .filter(Boolean);
  return configuredIds.includes(String(telegramUserId));
}

function usageBar(remaining, total) {
  const filled = Math.max(0, Math.min(10, Math.round((remaining / total) * 10)));
  return "▰".repeat(filled) + "▱".repeat(10 - filled);
}

function profileKeyboard(lang = "uk") {
  return {
    inline_keyboard: [
      [
        { text: tr(lang, 3), callback_data: "menu_tools" },
        { text: tr(lang, 5), callback_data: "menu_balance" },
      ],
      [{ text: tr(lang, 16), callback_data: "menu_home" }],
    ],
  };
}

function toolsMenuKeyboard(lang = "uk") {
  return {
    inline_keyboard: [
      [{ text: tr(lang, 10), callback_data: "mode_writing" }],
      [{ text: tr(lang, 11), callback_data: "mode_translate" }],
      [{ text: tr(lang, 12), callback_data: "mode_ideas" }],
      [{ text: tr(lang, 13), callback_data: "mode_coding" }],
      [{ text: tr(lang, 14), callback_data: "mode_learning" }],
      [{ text: tr(lang, 15), callback_data: "image_generate" }],
      [{ text: tr(lang, 2), callback_data: "mode_general" }],
      [{ text: tr(lang, 16), callback_data: "menu_home" }],
    ],
  };
}

function mainMenuText(credits, lang = "uk") { return tr(lang, 1, { n: credits }); }

async function sendMainMenu(env, chatId, credits, lang = "uk") {
  await sendTelegramMessage(env, chatId, mainMenuText(credits, lang), mainMenuKeyboard(lang));
}

async function handleMenuCallback(callback, env) {
  const chatId = callback.message?.chat?.id;
  const userId = callback.from?.id;
  const messageId = callback.message?.message_id;
  const action = callback.data;

  await answerCallbackQuery(env, callback.id);
  if (!chatId || !userId) return;

  await ensureUser(env.DB, userId);
  const user = await getUser(env.DB, userId);
  const credits = user?.credits ?? 0;
  const lang = LANGUAGES[user?.language] ? user.language : "uk";

  if (action.startsWith("language_")) {
    const selected = action.slice(9);
    if (!LANGUAGES[selected]) return;
    await env.DB.prepare("UPDATE users SET language = ?, updated_at = datetime('now') WHERE telegram_user_id = ?").bind(selected, String(userId)).run();
    await editTelegramMessage(env, chatId, messageId, tr(selected, 21) + "\n\n" + tr(selected, 1, { n: credits }), mainMenuKeyboard(selected));
    return;
  }
  if (action === "menu_language") {
    await editTelegramMessage(env, chatId, messageId, tr(lang, 0), languageKeyboard());
    return;
  }

  if (action === "menu_terms") {
    await editTelegramMessage(env, chatId, messageId, TERMS_TEXT,
      { inline_keyboard: [[{ text: "↩️ До тарифів", callback_data: "menu_premium" }]] });
    return;
  }

  if (action === "menu_tools") {
    await editTelegramMessage(env, chatId, messageId,
      tr(lang, 17),
      toolsMenuKeyboard(lang));
    return;
  }

  if (action.startsWith("mode_")) {
    const mode = action.slice(5);
    if (!Object.prototype.hasOwnProperty.call(MODE_PROMPTS, mode)) return;
    const stored = parseStoredChat(user?.chat_history);
    await env.DB.prepare(
      "UPDATE users SET chat_history = ?, updated_at = datetime('now') WHERE telegram_user_id = ?"
    ).bind(JSON.stringify({ mode, messages: stored.messages }), String(userId)).run();
    const confirmation = mode === "general"
      ? "💬 Увімкнено звичайний режим NEXAI."
      : MODE_NAMES[mode] + " увімкнено! Тепер просто надішли своє завдання.";
    await editTelegramMessage(env, chatId, messageId, confirmation);
    return;
  }

  if (action === "image_generate") {
    await setPendingImageAction(env.DB, userId, { type: "generate" });
    await editTelegramMessage(env, chatId, messageId,
      "🎨 ГЕНЕРАТОР ФОТО\\n\\nОпиши зображення, яке хочеш створити.\\n\\nНаприклад: «Фотореалістичний захід сонця над горами, кінематографічне освітлення».\\n\\nЩоб скасувати, напиши /menu.");
    return;
  }


  if (action === "menu_home") {
    await editTelegramMessage(env, chatId, messageId, mainMenuText(credits, lang), mainMenuKeyboard(lang));
    return;
  }

  if (action === "menu_chat") {
    await editTelegramMessage(env, chatId, messageId, tr(lang, 18));
    return;
  }

  if (action === "menu_profile") {
    const activeMode = parseStoredChat(user?.chat_history).mode;
    const premium = hasPremiumAccess(user);
    const unlimited = isUnlimitedUser(env, userId) || premium;
    const used = Math.max(0, START_CREDITS - credits);
    const progress = usageBar(credits, START_CREDITS);
    const profileText =
      "👤 ПРОФІЛЬ NEXAI\n" +
      "━━━━━━━━━━━━━━━━━━\n\n" +
      `💎 Тариф: ${isUnlimitedUser(env, userId) ? "Unlimited 👑" : premium ? "Premium 💎" : "Free"}\n` +
      `🧰 Активний режим: ${MODE_NAMES[activeMode]}\n` +
      ("🌍 " + tr(lang, 9) + ": " + (LANGUAGES[lang] || LANGUAGES.uk) + "\n\n") +
      (unlimited
        ? "⚡ ЛІМІТ ЗАПИТІВ\nБезлімітний доступ активний 👑\n\n"
        : "⚡ ЛІМІТ ЗАПИТІВ\n" +
          `${progress} ${credits}/${START_CREDITS}\n` +
          `Використано: ${used} із ${START_CREDITS}\n\n`) +
      "Твій AI-простір завжди під рукою ✨";
    await editTelegramMessage(env, chatId, messageId, profileText, { inline_keyboard: [[{ text: tr(lang, 9), callback_data: "menu_language" }], ...profileKeyboard(lang).inline_keyboard] });
    return;
  }

  if (action === "menu_balance") {
    const premium = hasPremiumAccess(user);
    const unlimited = isUnlimitedUser(env, userId) || premium;
    await editTelegramMessage(env, chatId, messageId, unlimited
      ? (premium ? `💎 Premium активний до ${formatDate(user.premium_until)}.\nАвтопродовження: ${user.premium_cancelled ? "вимкнене" : "увімкнене"}.` : "👑 У тебе активний безлімітний доступ до NEXAI!")
      : `⚡ На твоєму балансі ${credits} запитів.`);
    return;
  }

  if (action === "menu_reset") {
    const current = parseStoredChat(user?.chat_history);
    await env.DB.prepare(
      "UPDATE users SET chat_history = ?, updated_at = datetime('now') WHERE telegram_user_id = ?"
    ).bind(JSON.stringify({ mode: current.mode, messages: [] }), String(userId)).run();
    await editTelegramMessage(env, chatId, messageId, tr(lang, 20));
    return;
  }

  if (action === "menu_premium") {
    await showPricing(env, chatId, messageId, user);
    return;
  }

  if (action === "terms_accept") {
    await env.DB.prepare("UPDATE users SET terms_accepted_at = datetime('now'), updated_at = datetime('now') WHERE telegram_user_id = ?")
      .bind(String(userId)).run();
    const refreshed = await getUser(env.DB, userId);
    await showPricing(env, chatId, messageId, refreshed);
    return;
  }

  if (action === "buy_premium" || action === "buy_credits_100" || action === "buy_credits_500") {
    await createPurchase(env, chatId, userId, action);
    return;
  }

  if (action === "menu_help") {
    await editTelegramMessage(env, chatId, messageId,
      tr(lang, 19));
    return;
  }

  if (messageId) {
    await editTelegramMessage(env, chatId, messageId, tr(lang, 16), mainMenuKeyboard(lang));
  }
}


function hasPremiumAccess(user) {
  return Boolean(user?.premium_until && Date.parse(user.premium_until.replace(" ", "T") + (user.premium_until.includes("Z") ? "" : "Z")) > Date.now());
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value.includes("Z") ? value : value.replace(" ", "T") + "Z");
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("uk-UA", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC";
}

function supportText(env) {
  const contact = String(env.SUPPORT_USERNAME || "").replace(/^@/, "");
  return "🛟 ПІДТРИМКА NEXAI\n\nЯкщо виникла проблема з оплатою, надішли повідомлення з описом покупки та приблизним часом транзакції." +
    (contact ? `\n\nКонтакт підтримки: @${contact}` : "\n\nКонтакт підтримки буде додано найближчим часом.");
}

async function showPricing(env, chatId, messageId, user) {
  if (!user?.terms_accepted_at) {
    await editTelegramMessage(env, chatId, messageId,
      TERMS_TEXT + "\n\nНатискаючи кнопку нижче, ти підтверджуєш згоду з умовами.",
      { inline_keyboard: [[{ text: "✅ Приймаю умови", callback_data: "terms_accept" }]] });
    return;
  }
  const premiumLine = hasPremiumAccess(user)
    ? `\n\n💎 Premium активний до ${formatDate(user.premium_until)}.`
    : "";
  await editTelegramMessage(env, chatId, messageId,
    "💎 NEXAI — ТАРИФИ\n\n👑 Premium — 299 ⭐ / 30 днів\nБезлімітний доступ до AI-чату та генератора фото. Автоматичне поновлення кожні 30 днів.\n\n⚡ 100 запитів — 99 ⭐\n⚡ 500 запитів — 399 ⭐\n\nПакети запитів — разова покупка." + premiumLine,
    { inline_keyboard: [
      [{ text: "👑 Premium — 299 ⭐ / 30 днів", callback_data: "buy_premium" }],
      [{ text: "⚡ 100 запитів — 99 ⭐", callback_data: "buy_credits_100" }],
      [{ text: "⚡ 500 запитів — 399 ⭐", callback_data: "buy_credits_500" }],
      [{ text: "📄 Умови", callback_data: "menu_terms" }],
      [{ text: "↩️ Головне меню", callback_data: "menu_home" }],
    ] });
}

async function createPurchase(env, chatId, userId, action) {
  const user = await getUser(env.DB, userId);
  if (!user?.terms_accepted_at) {
    await sendTelegramMessage(env, chatId, "Спочатку переглянь та прийми умови через меню 💎 Premium.");
    return;
  }
  const product = action === "buy_premium" ? "premium" : action.slice(4);
  const pack = CREDIT_PACKS[product];
  const title = product === "premium" ? "NEXAI Premium" : pack.title;
  const description = product === "premium"
    ? "Безлімітний доступ до NEXAI на 30 днів з автоматичним поновленням"
    : pack.description;
  const amount = product === "premium" ? PREMIUM_PRICE : pack.amount;
  const payload = "nexai_" + crypto.randomUUID().replace(/-/g, "");
  await env.DB.prepare(
    "INSERT INTO payment_orders (payload, user_id, product, amount, status, created_at) VALUES (?, ?, ?, ?, 'pending', datetime('now'))"
  ).bind(payload, String(userId), product, amount).run();

  const invoice = {
    title,
    description,
    payload,
    provider_token: "",
    currency: "XTR",
    prices: [{ label: title, amount }],
  };
  if (product === "premium") invoice.subscription_period = PREMIUM_PERIOD_SECONDS;

  try {
    const link = await telegramApi(env, "createInvoiceLink", invoice);
    await sendTelegramMessage(env, chatId,
      `🧾 Замовлення: ${title}\n💫 Вартість: ${amount} ⭐\n\nНатисни кнопку нижче, щоб перейти до оплати в Telegram.`,
      { inline_keyboard: [[{ text: `Оплатити ${amount} ⭐`, url: link }], [{ text: "↩️ До тарифів", callback_data: "menu_premium" }]] });
  } catch (error) {
    await env.DB.prepare("UPDATE payment_orders SET status = 'failed' WHERE payload = ?").bind(payload).run();
    console.error("NEXAI invoice creation failed:", error?.stack || error);
    await sendTelegramMessage(env, chatId, "Не вдалося створити рахунок. Спробуй ще раз пізніше або звернися до /paysupport.");
  }
}

async function handlePreCheckout(query, env) {
  let ok = false;
  let errorMessage = "Замовлення не знайдено або воно вже недійсне. Створи нове замовлення в меню Premium.";
  const order = await env.DB.prepare(
    "SELECT user_id, product, amount, status FROM payment_orders WHERE payload = ?"
  ).bind(String(query.invoice_payload || "")).first();
  if (validatePreCheckout(order, query)) {
    ok = true;
    errorMessage = undefined;
  }
  await telegramApi(env, "answerPreCheckoutQuery", {
    pre_checkout_query_id: query.id,
    ok,
    ...(errorMessage ? { error_message: errorMessage } : {}),
  });
}

async function handleSuccessfulPayment(message, env) {
  const payment = message.successful_payment;
  const userId = message.from?.id;
  const payload = String(payment.invoice_payload || "");
  if (!userId || payment.currency !== "XTR" || !payment.telegram_payment_charge_id) return;
  await ensureUser(env.DB, userId);
  const order = await env.DB.prepare(
    "SELECT user_id, product, amount FROM payment_orders WHERE payload = ?"
  ).bind(payload).first();

  let prior = null;
  if (!order && payment.is_recurring) {
    prior = await env.DB.prepare(
      "SELECT product, amount FROM payment_ledger WHERE payload = ? AND user_id = ? ORDER BY created_at ASC LIMIT 1"
    ).bind(payload, String(userId)).first();
  }
  const product = resolveSuccessfulPaymentProduct(order, prior, payment, userId);
  if (!product) {
    console.error("NEXAI payment rejected: unknown or mismatched invoice", { userId, payload });
    await sendTelegramMessage(env, message.chat.id, "Не вдалося автоматично підтвердити замовлення. Звернися до /paysupport та вкажи час оплати.");
    return;
  }

  const chargeId = payment.telegram_payment_charge_id;
  const credits = product === "credits_100" ? 100 : product === "credits_500" ? 500 : 0;
  const expiresAt = payment.subscription_expiration_date
    ? new Date(payment.subscription_expiration_date * 1000).toISOString().replace("T", " ").replace(".000Z", "")
    : null;
  try {
    const batchResults = await env.DB.batch([
      env.DB.prepare(
        "INSERT OR IGNORE INTO payment_ledger (charge_id, payload, user_id, product, amount, credits, expiration_at, applied, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, datetime('now'))"
      ).bind(chargeId, payload, String(userId), product, Number(payment.total_amount), credits, expiresAt),
      env.DB.prepare(
        "UPDATE users SET credits = credits + ?, premium_until = CASE WHEN ? = 'premium' THEN COALESCE(?, datetime('now', '+30 days')) ELSE premium_until END, premium_charge_id = CASE WHEN ? = 'premium' AND ? = 1 THEN ? ELSE premium_charge_id END, premium_cancelled = CASE WHEN ? = 'premium' THEN 0 ELSE premium_cancelled END, updated_at = datetime('now') WHERE telegram_user_id = ? AND EXISTS (SELECT 1 FROM payment_ledger WHERE charge_id = ? AND applied = 0)"
      ).bind(credits, product, expiresAt, product, payment.is_first_recurring ? 1 : 0, chargeId, product, String(userId), chargeId),
      env.DB.prepare(
        "UPDATE payment_ledger SET applied = 1 WHERE charge_id = ? AND applied = 0"
      ).bind(chargeId),
      env.DB.prepare(
        "UPDATE payment_orders SET status = 'paid', charge_id = ?, paid_at = datetime('now') WHERE payload = ? AND status = 'pending'"
      ).bind(chargeId, payload),
    ]);
    if (!wasPaymentInserted(batchResults)) {
      console.log("NEXAI duplicate payment update ignored:", chargeId);
      return;
    }
    await sendTelegramMessage(env, message.chat.id,
      product === "premium"
        ? `🎉 Оплату Premium отримано!\nБезлімітний доступ активовано до ${formatDate(expiresAt || new Date(Date.now() + 30 * 86400000).toISOString())}.\n\nСкасувати автопродовження можна командою /cancelpremium.`
        : `🎉 Оплату отримано! На твій баланс додано ${credits} запитів.\n\nПеревір баланс командою /balance.`);
  } catch (error) {
    console.error("NEXAI payment fulfillment failed:", error?.stack || error);
    await sendTelegramMessage(env, message.chat.id, "Оплату отримано, але виникла затримка із зарахуванням. Не сплачуй повторно — звернися до /paysupport.");
    throw error;
  }
}

async function cancelPremium(env, chatId, userId) {
  const user = await getUser(env.DB, userId);
  if (!user?.premium_charge_id || !hasPremiumAccess(user)) {
    await sendTelegramMessage(env, chatId, "У тебе немає активної Premium-підписки для скасування.");
    return;
  }
  if (user.premium_cancelled) {
    await sendTelegramMessage(env, chatId, `Автопродовження вже вимкнене. Premium залишиться активним до ${formatDate(user.premium_until)}.`);
    return;
  }
  try {
    await telegramApi(env, "editUserStarSubscription", {
      user_id: Number(userId),
      telegram_payment_charge_id: user.premium_charge_id,
      is_canceled: true,
    });
    await env.DB.prepare("UPDATE users SET premium_cancelled = 1, updated_at = datetime('now') WHERE telegram_user_id = ?")
      .bind(String(userId)).run();
    await sendTelegramMessage(env, chatId, `Автопродовження скасовано. Premium залишиться активним до ${formatDate(user.premium_until)}.`);
  } catch (error) {
    console.error("NEXAI subscription cancellation failed:", error?.stack || error);
    await sendTelegramMessage(env, chatId, "Не вдалося скасувати автопродовження автоматично. Звернися до /paysupport.");
  }
}

async function refundPaymentCommand(env, chatId, userId, command) {
  const admins = String(env.ADMIN_USER_IDS || "").split(/[;,\s]+/).filter(Boolean);
  if (!admins.includes(String(userId))) {
    await sendTelegramMessage(env, chatId, "Команда недоступна.");
    return;
  }
  const chargeId = command.split(/\s+/)[1];
  if (!chargeId) {
    await sendTelegramMessage(env, chatId, "Формат: /refund TELEGRAM_PAYMENT_CHARGE_ID");
    return;
  }
  const payment = await env.DB.prepare(
    "SELECT user_id, product, credits, expiration_at, refunded FROM payment_ledger WHERE charge_id = ?"
  ).bind(chargeId).first();
  if (!payment || payment.refunded) {
    await sendTelegramMessage(env, chatId, "Платіж не знайдено або його вже повернуто.");
    return;
  }
  try {
    await telegramApi(env, "refundStarPayment", {
      user_id: Number(payment.user_id),
      telegram_payment_charge_id: chargeId,
    });
    await env.DB.batch([
      env.DB.prepare("UPDATE payment_ledger SET refunded = 1 WHERE charge_id = ? AND refunded = 0").bind(chargeId),
      env.DB.prepare("UPDATE users SET credits = MAX(0, credits - ?), premium_until = CASE WHEN ? = 'premium' AND premium_until <= ? THEN datetime('now') ELSE premium_until END, updated_at = datetime('now') WHERE telegram_user_id = ?")
        .bind(payment.credits || 0, payment.product, payment.expiration_at || "0000-00-00 00:00:00", String(payment.user_id)),
    ]);
    await sendTelegramMessage(env, chatId, "Повернення платежу виконано.");
  } catch (error) {
    console.error("NEXAI refund failed:", error?.stack || error);
    await sendTelegramMessage(env, chatId, "Не вдалося повернути платіж. Перевір charge ID та баланс Stars бота.");
  }
}

async function telegramApi(env, method, body) {
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(`Telegram ${method} failed: ${result.description || response.status}`);
  return result.result;
}

async function editTelegramMessage(env, chatId, messageId, text, replyMarkup = null) {
  if (!messageId) {
    await sendTelegramMessage(env, chatId, text, replyMarkup);
    return;
  }
  const payload = {
    chat_id: chatId,
    message_id: messageId,
    text: String(text || "").slice(0, MAX_TELEGRAM_MESSAGE),
    reply_markup: replyMarkup || { inline_keyboard: [] },
  };
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/editMessageText`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const detail = await response.text();
    // Telegram reports "message is not modified" when the same view is selected again.
    if (!detail.includes("message is not modified")) {
      throw new Error(`Telegram editMessageText failed: ${response.status} ${detail}`);
    }
  }
}

async function answerCallbackQuery(env, callbackQueryId) {
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/answerCallbackQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callback_query_id: callbackQueryId }),
  });
  if (!response.ok) throw new Error(`Telegram answerCallbackQuery failed: ${response.status}`);
}

async function sendTelegramMessage(env, chatId, text, replyMarkup = null, parseMode = null) {
  const safeText = String(text || "").slice(0, MAX_TELEGRAM_MESSAGE);
  const payload = { chat_id: chatId, text: safeText };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  if (parseMode) payload.parse_mode = parseMode;
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Telegram sendMessage failed: ${response.status} ${detail}`);
  }
}

function markdownToTelegramHtml(input) {
  let text = String(input || "");
  const saved = [];
  const protect = value => {
    const token = "NEXAI_PROTECTED_" + saved.length + "_END";
    saved.push(value);
    return token;
  };
  text = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  text = text.replace(/```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g, (_, language, code) => protect("<pre><code>" + code.trim() + "</code></pre>"));
  text = text.replace(/`([^\n`]+)`/g, (_, code) => protect("<code>" + code + "</code>"));
  text = text.replace(/^\s{0,3}#{1,3}\s+(.+)$/gm, (_, heading) => "<b>" + heading.toLocaleUpperCase() + "</b>");
  text = text.replace(/\*\*(.+?)\*\*/gs, "<b>$1</b>");
  text = text.replace(/\*(?!\s)([^*\n]+?)\*/g, "<i>$1</i>");
  text = text.replace(/^\s*[-•]\s+/gm, "• ");
  for (let i = 0; i < saved.length; i++) text = text.replace("NEXAI_PROTECTED_" + i + "_END", saved[i]);
  return text;
}
function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}
