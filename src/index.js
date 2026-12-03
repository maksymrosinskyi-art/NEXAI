const SYSTEM_PROMPT = "You are NEXAI, a helpful multilingual AI assistant. Reply in the same language as the user's latest message unless asked otherwise. Be clear, friendly, accurate, and concise. If unsure, say so. Do not claim to have performed actions you cannot perform.";
const START_CREDITS = 15;
const MAX_TELEGRAM_MESSAGE = 3900;
const MODEL = "@cf/google/gemma-4-26b-a4b-it";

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
  if (update?.callback_query) {
    await handleMenuCallback(update.callback_query, env);
    return;
  }

  const message = update?.message;
  const chatId = message?.chat?.id;
  const telegramUserId = message?.from?.id;
  const userText = message?.text?.trim();

  if (!chatId || !telegramUserId || !userText) return;

  if (userText === "/start" || userText === "/menu") {
    await ensureUser(env.DB, telegramUserId);
    const user = await getUser(env.DB, telegramUserId);
    await sendMainMenu(env, chatId, user?.credits ?? START_CREDITS);
    return;
  }

  if (userText === "/help") {
    await sendTelegramMessage(env, chatId,
      "🤖 Як користуватися NEXAI\n\nПросто надішли повідомлення — я відповім тією ж мовою.\n\n/start або /menu — головне меню\n/balance — залишок запитів\n/reset — очистити контекст діалогу\n/help — допомога",
      mainMenuKeyboard());
    return;
  }

  if (userText === "/balance") {
    await ensureUser(env.DB, telegramUserId);
    const user = await getUser(env.DB, telegramUserId);
    await sendTelegramMessage(env, chatId,
      `⚡ Твій баланс: ${user?.credits ?? 0} безкоштовних запитів.`,
      mainMenuKeyboard());
    return;
  }

  if (userText === "/reset") {
    await ensureUser(env.DB, telegramUserId);
    await env.DB.prepare(
      "UPDATE users SET chat_history = '[]', updated_at = datetime('now') WHERE telegram_user_id = ?"
    ).bind(String(telegramUserId)).run();
    await sendTelegramMessage(env, chatId, "🧹 Контекст очищено. Можемо почати нову розмову.", mainMenuKeyboard());
    return;
  }

  if (userText.startsWith("/")) {
    await sendTelegramMessage(env, chatId, "Не знаю такої команди. Напиши /help.");
    return;
  }

  await ensureUser(env.DB, telegramUserId);
  const reservation = await env.DB.prepare(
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
    const history = parseHistory(row.chat_history);
    const answer = await askCloudflareAI(env, history, userText);
    const nextHistory = [
      ...history,
      { role: "user", content: userText },
      { role: "assistant", content: answer },
    ].slice(-10);

    await env.DB.prepare(
      "UPDATE users SET chat_history = ?, updated_at = datetime('now') WHERE telegram_user_id = ?"
    ).bind(JSON.stringify(nextHistory), String(telegramUserId)).run();

    await sendTelegramMessage(env, chatId, answer || "Не вдалося отримати текстову відповідь.");
  } catch (error) {
    await env.DB.prepare(
      "UPDATE users SET credits = credits + 1, updated_at = datetime('now') WHERE telegram_user_id = ?"
    ).bind(String(telegramUserId)).run();
    console.error("Cloudflare AI error:", error?.stack || error);
    await sendTelegramMessage(env, chatId,
      "Не вдалося отримати відповідь від AI. Безкоштовний запит повернуто — спробуй ще раз пізніше.");
  }
}

async function askCloudflareAI(env, history, userText) {
  if (!env.AI) throw new Error("Cloudflare Workers AI binding is missing");
  const messages = [
    { role: "system", content: SYSTEM_PROMPT },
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

function parseHistory(value) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed)
      ? parsed.filter(item =>
          (item.role === "user" || item.role === "assistant") &&
          typeof item.content === "string")
      : [];
  } catch {
    return [];
  }
}

async function ensureUser(db, telegramUserId) {
  await db.prepare(
    "INSERT OR IGNORE INTO users (telegram_user_id, credits, chat_history) VALUES (?, ?, '[]')"
  ).bind(String(telegramUserId), START_CREDITS).run();
}

async function getUser(db, telegramUserId) {
  return db.prepare(
    "SELECT credits, chat_history FROM users WHERE telegram_user_id = ?"
  ).bind(String(telegramUserId)).first();
}

function mainMenuKeyboard() {
  return {
    inline_keyboard: [
      [{ text: "💬 Спілкуватися з AI", callback_data: "menu_chat" }],
      [
        { text: "👤 Мій профіль", callback_data: "menu_profile" },
        { text: "⚡ Мій баланс", callback_data: "menu_balance" },
      ],
      [
        { text: "🧹 Новий діалог", callback_data: "menu_reset" },
        { text: "💎 Premium", callback_data: "menu_premium" },
      ],
      [{ text: "❓ Допомога", callback_data: "menu_help" }],
    ],
  };
}

async function sendMainMenu(env, chatId, credits) {
  const text =
    "✨ N E X A I\\n" +
    "Твій персональний AI-простір\\n\\n" +
    "Привіт! Я NEXAI — мультимовний AI-помічник. 🌍\\n" +
    "Питай, створюй, перекладай та генеруй ідеї.\\n\\n" +
    `⚡ Безкоштовних запитів: ${credits}\\n\\n` +
    "Обери дію нижче або просто напиши мені повідомлення.";
  await sendTelegramMessage(env, chatId, text, mainMenuKeyboard());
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

  if (action === "menu_chat") {
    await sendTelegramMessage(env, chatId, "💬 Напиши своє запитання — я відповім тією ж мовою.\n\nМожеш починати!");
    return;
  }

  if (action === "menu_profile") {
    await sendTelegramMessage(env, chatId,
      `👤 Твій профіль NEXAI\\n\\nСтатус: Free\\nДоступно запитів: ${credits}\\nМова: автоматичне визначення\\n\\nPremium-функції з'являться пізніше.`,
      mainMenuKeyboard());
    return;
  }

  if (action === "menu_balance") {
    await sendTelegramMessage(env, chatId, `⚡ На твоєму балансі ${credits} безкоштовних запитів.`, mainMenuKeyboard());
    return;
  }

  if (action === "menu_reset") {
    await env.DB.prepare(
      "UPDATE users SET chat_history = '[]', updated_at = datetime('now') WHERE telegram_user_id = ?"
    ).bind(String(userId)).run();
    await sendTelegramMessage(env, chatId, "🧹 Історію діалогу очищено. Починаємо з чистого аркуша!", mainMenuKeyboard());
    return;
  }

  if (action === "menu_premium") {
    await sendTelegramMessage(env, chatId,
      "💎 NEXAI Premium\\n\\nПлатні тарифи ще готуються. Зараз ти можеш користуватися безкоштовними запитами. Ми повідомимо, коли Premium буде доступний.",
      mainMenuKeyboard());
    return;
  }

  if (action === "menu_help") {
    await sendTelegramMessage(env, chatId,
      "❓ Допомога\\n\\nНадсилай повідомлення звичайним текстом — NEXAI відповість тією ж мовою.\\n/start або /menu — головне меню\\n/reset — очистити історію\\n/balance — баланс запитів.",
      mainMenuKeyboard());
    return;
  }

  if (messageId) {
    await sendTelegramMessage(env, chatId, "Обери потрібну дію в меню.", mainMenuKeyboard());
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

async function sendTelegramMessage(env, chatId, text, replyMarkup = null) {
  const safeText = String(text || "").slice(0, MAX_TELEGRAM_MESSAGE);
  const payload = { chat_id: chatId, text: safeText };
  if (replyMarkup) payload.reply_markup = replyMarkup;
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
