const SYSTEM_PROMPT = "You are a polished multilingual AI assistant. Reply in the same language as the latest user message. Format answers beautifully for Telegram using Markdown: **bold** important points and headings, *italic* sparingly, short paragraphs, clean bullet lists when useful, and code blocks for code. Make section headings SHORT AND IN UPPERCASE. Avoid excessive emojis, decorative asterisks, and huge walls of text. Be accurate and concise. If unsure, say so. Never claim actions you cannot perform.";
const START_CREDITS = 15;
// Add the two approved Telegram user IDs here to grant unlimited access.
const UNLIMITED_USER_IDS = ["6290343063", "873376838"];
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
    const pending = await getPendingImageAction(env.DB, telegramUserId);
    if (pending?.type === "search") {
      await setPendingImageAction(env.DB, telegramUserId, null);
      await processImageSearch(env, chatId, telegramUserId, photos[photos.length - 1].file_id, message.caption || "");
    } else {
      await sendTelegramMessage(env, chatId,
        "Щоб знайти інформацію за фото, спочатку відкрий 🧰 AI-інструменти → 🔎 Пошук за фото.\n\nФото для пошуку приймаються після активації цієї функції.");
    }
    return;
  }
  if (!userText) return;

  if (userText === "/myid") {
    await sendTelegramMessage(env, chatId, `🆔 Твій Telegram ID: ${telegramUserId}\n\nНадішли цей номер адміністратору NEXAI, щоб отримати безлімітний доступ.`);
    return;
  }

  if (userText === "/start" || userText === "/menu") {
    await ensureUser(env.DB, telegramUserId);
    await setPendingImageAction(env.DB, telegramUserId, null);
    const user = await getUser(env.DB, telegramUserId);
    await sendMainMenu(env, chatId, user?.credits ?? START_CREDITS);
    return;
  }

  if (userText === "/help") {
    await sendTelegramMessage(env, chatId,
      "🤖 Як користуватися NEXAI\n\nПросто надішли повідомлення — я відповім тією ж мовою. У меню AI-інструментів також є генератор фото та пошук інформації за фотографією.\n\n/start або /menu — головне меню\n/balance — залишок запитів\n/myid — мій Telegram ID\n/reset — очистити контекст діалогу\n/help — допомога",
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
    await setPendingImageAction(env.DB, telegramUserId, null);
    const current = await getUser(env.DB, telegramUserId);
    const currentMode = parseStoredChat(current?.chat_history).mode;
    await env.DB.prepare(
      "UPDATE users SET chat_history = ?, updated_at = datetime('now') WHERE telegram_user_id = ?"
    ).bind(JSON.stringify({ mode: currentMode, messages: [] }), String(telegramUserId)).run();
    await sendTelegramMessage(env, chatId, "🧹 Контекст очищено. Можемо почати нову розмову.", mainMenuKeyboard());
    return;
  }

  const pendingImageAction = await getPendingImageAction(env.DB, telegramUserId);
  if (pendingImageAction?.type === "generate") {
    await setPendingImageAction(env.DB, telegramUserId, null);
    await processImageRequest(env, chatId, telegramUserId, userText, null);
    return;
  }
  if (pendingImageAction?.type === "search") {
    await sendTelegramMessage(env, chatId, "🔎 Чекаю на фотографію. Надішли її одним повідомленням, щоб я міг розпізнати об'єкт і знайти інформацію в інтернеті.\n\nЩоб скасувати, напиши /menu.");
    return;
  }

  if (userText.startsWith("/")) {
    await sendTelegramMessage(env, chatId, "Не знаю такої команди. Напиши /help.");
    return;
  }

  await ensureUser(env.DB, telegramUserId);
  const unlimited = UNLIMITED_USER_IDS.includes(String(telegramUserId));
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
  const unlimited = UNLIMITED_USER_IDS.includes(String(telegramUserId));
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

async function processImageSearch(env, chatId, telegramUserId, fileId, userCaption = "") {
  await ensureUser(env.DB, telegramUserId);
  const unlimited = UNLIMITED_USER_IDS.includes(String(telegramUserId));
  let charged = false;

  if (!env.TAVILY_API_KEY) {
    await sendTelegramMessage(env, chatId,
      "🔎 Пошук за фото ще не підключений до пошукового сервісу. Адміністратор має додати TAVILY_API_KEY у Cloudflare Worker Secrets.");
    return;
  }

  if (!unlimited) {
    const debit = await env.DB.prepare(
      "UPDATE users SET credits = credits - 1, updated_at = datetime('now') WHERE telegram_user_id = ? AND credits > 0 RETURNING credits"
    ).bind(String(telegramUserId)).all();
    if (!debit.results?.length) {
      await sendTelegramMessage(env, chatId, "Безкоштовні запити закінчилися. Для пошуку за фото потрібен доступний запит.");
      return;
    }
    charged = true;
  }

  try {
    await sendTelegramMessage(env, chatId, "🔎 Аналізую фотографію та шукаю інформацію…");
    const fileInfoResponse = await fetch(
      `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getFile?file_id=${encodeURIComponent(fileId)}`
    );
    const fileInfo = await fileInfoResponse.json();
    if (!fileInfoResponse.ok || !fileInfo.ok || !fileInfo.result?.file_path) {
      throw new Error("Telegram getFile failed: " + JSON.stringify(fileInfo));
    }
    if (fileInfo.result.file_size && fileInfo.result.file_size > 8 * 1024 * 1024) {
      throw new Error("Image is larger than 8 MB");
    }

    const imageResponse = await fetch(
      `https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${fileInfo.result.file_path}`
    );
    if (!imageResponse.ok) throw new Error("Could not download Telegram image");
    const imageBytes = new Uint8Array(await imageResponse.arrayBuffer());
    if (!imageBytes.length || imageBytes.length > 8 * 1024 * 1024) {
      throw new Error("Invalid or oversized image");
    }
    let binary = "";
    const chunkSize = 0x8000;
    for (let offset = 0; offset < imageBytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...imageBytes.subarray(offset, Math.min(offset + chunkSize, imageBytes.length)));
    }
    const imageDataUri = "data:image/jpeg;base64," + btoa(binary);

    const vision = await env.AI.run("@cf/moondream/moondream3.1-9B-A2B", {
      task: "query",
      image: imageDataUri,
      question: "Describe the main visible object as specifically as possible for a web search. Identify any readable brand, model, product name, distinctive markings, text, location clues, and likely category. Do not guess exact model numbers when not visible. Reply in concise English search keywords and a short description.",
      reasoning: false,
      max_tokens: 350,
    });
    const description = String(vision?.answer || vision?.response || "").trim();
    if (!description) throw new Error("Vision model returned an empty description");

    const query = [description, userCaption].filter(Boolean).join(" ").slice(0, 700);
    const searchResponse = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${env.TAVILY_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        query,
        search_depth: "basic",
        max_results: 5,
        include_answer: false,
        include_images: false,
      }),
    });
    const searchData = await searchResponse.json();
    if (!searchResponse.ok) {
      throw new Error("Tavily search failed: " + JSON.stringify(searchData).slice(0, 500));
    }
    const results = Array.isArray(searchData.results) ? searchData.results.slice(0, 5) : [];
    if (!results.length) {
      await sendTelegramMessage(env, chatId,
        "🔎 Я проаналізував фото, але не знайшов достатньо релевантних сторінок.\n\nЩо розпізнано: " + description.slice(0, 900) + "\n\nСпробуй надіслати чіткіше фото або інший ракурс.");
      return;
    }

    const lines = [
      "🔎 <b>РЕЗУЛЬТАТИ ПОШУКУ ЗА ФОТО</b>",
      "",
      "<b>Що на фото:</b> " + escapeTelegramHtml(description.slice(0, 900)),
      "",
      "<b>Знайдено в інтернеті:</b>",
      "",
    ];
    for (let i = 0; i < results.length; i++) {
      const item = results[i];
      const title = escapeTelegramHtml(String(item.title || "Результат").slice(0, 180));
      const snippet = escapeTelegramHtml(String(item.content || "").slice(0, 380));
      const url = String(item.url || "");
      if (!/^https?:\/\//i.test(url)) continue;
      lines.push(`<b>${i + 1}. ${title}</b>`);
      if (snippet) lines.push(snippet);
      lines.push(url, "");
    }
    await sendTelegramMessage(env, chatId, lines.join("\n").slice(0, MAX_TELEGRAM_MESSAGE), null, "HTML");
  } catch (error) {
    if (charged) {
      await env.DB.prepare(
        "UPDATE users SET credits = credits + 1, updated_at = datetime('now') WHERE telegram_user_id = ?"
      ).bind(String(telegramUserId)).run();
    }
    console.error("NEXAI photo search error:", error?.stack || error);
    await sendTelegramMessage(env, chatId,
      "Не вдалося виконати пошук за фото. Якщо запит було списано, я повернув його на баланс. Спробуй інше фото або трохи пізніше.");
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
    "SELECT credits, chat_history FROM users WHERE telegram_user_id = ?"
  ).bind(String(telegramUserId)).first();
}

function mainMenuKeyboard() {
  return {
    inline_keyboard: [
      [{ text: "💬 Спілкуватися з AI", callback_data: "menu_chat" }],
      [{ text: "🧰 AI-інструменти", callback_data: "menu_tools" }],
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

function usageBar(remaining, total) {
  const filled = Math.max(0, Math.min(10, Math.round((remaining / total) * 10)));
  return "▰".repeat(filled) + "▱".repeat(10 - filled);
}

function profileKeyboard() {
  return {
    inline_keyboard: [
      [
        { text: "🧰 AI-інструменти", callback_data: "menu_tools" },
        { text: "⚡ Баланс", callback_data: "menu_balance" },
      ],
      [{ text: "↩️ Головне меню", callback_data: "menu_home" }],
    ],
  };
}

function toolsMenuKeyboard() {
  return {
    inline_keyboard: [
      [{ text: "✍️ Написання текстів", callback_data: "mode_writing" }],
      [{ text: "🌍 Перекладач", callback_data: "mode_translate" }],
      [{ text: "💡 Генератор ідей", callback_data: "mode_ideas" }],
      [{ text: "💻 Програмування", callback_data: "mode_coding" }],
      [{ text: "📚 Навчання", callback_data: "mode_learning" }],
      [{ text: "🎨 Генератор фото", callback_data: "image_generate" }],
      [{ text: "🔎 Пошук за фото", callback_data: "image_search" }],
      [{ text: "💬 Звичайний чат", callback_data: "mode_general" }],
      [{ text: "↩️ Головне меню", callback_data: "menu_home" }],
    ],
  };
}

function mainMenuText(credits) {
  return "✨ N E X A I\n" +
    "Твій персональний AI-простір\n\n" +
    "Привіт! Я NEXAI — мультимовний AI-помічник. 🌍\n" +
    "Питай, створюй, перекладай та генеруй ідеї.\n\n" +
    `⚡ Безкоштовних запитів: ${credits}\n\n` +
    "Обери дію нижче або просто напиши мені повідомлення.";
}

async function sendMainMenu(env, chatId, credits) {
  await sendTelegramMessage(env, chatId, mainMenuText(credits), mainMenuKeyboard());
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

  if (action === "menu_tools") {
    await editTelegramMessage(env, chatId, messageId,
      "🧰 AI-інструменти\n\nОбери режим — він збережеться для наступних повідомлень.",
      toolsMenuKeyboard());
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

  if (action === "image_search") {
    await setPendingImageAction(env.DB, userId, { type: "search" });
    await editTelegramMessage(env, chatId, messageId,
      "🔎 ПОШУК ЗА ФОТО\\n\\nНадішли фотографію предмета, товару, рослини, пам'ятки або іншого об'єкта.\\n\\nЯ проаналізую зображення, сформую пошуковий запит і знайду корисні сторінки в інтернеті.\\n\\nЩоб скасувати, напиши /menu.");
    return;
  }

  if (action === "menu_home") {
    await editTelegramMessage(env, chatId, messageId, mainMenuText(credits), mainMenuKeyboard());
    return;
  }

  if (action === "menu_chat") {
    await editTelegramMessage(env, chatId, messageId, "💬 Режим чату активовано!\n\nНапиши своє запитання — я відповім тією ж мовою.");
    return;
  }

  if (action === "menu_profile") {
    const activeMode = parseStoredChat(user?.chat_history).mode;
    const unlimited = UNLIMITED_USER_IDS.includes(String(userId));
    const used = Math.max(0, START_CREDITS - credits);
    const progress = usageBar(credits, START_CREDITS);
    const profileText =
      "👤 ПРОФІЛЬ NEXAI\n" +
      "━━━━━━━━━━━━━━━━━━\n\n" +
      `💎 Тариф: ${unlimited ? "Unlimited 👑" : "Free"}\n` +
      `🧰 Активний режим: ${MODE_NAMES[activeMode]}\n` +
      "🌍 Мова: автоматично\n\n" +
      (unlimited
        ? "⚡ ЛІМІТ ЗАПИТІВ\nБезлімітний доступ активний 👑\n\n"
        : "⚡ ЛІМІТ ЗАПИТІВ\n" +
          `${progress} ${credits}/${START_CREDITS}\n` +
          `Використано: ${used} із ${START_CREDITS}\n\n`) +
      "Твій AI-простір завжди під рукою ✨";
    await editTelegramMessage(env, chatId, messageId, profileText, profileKeyboard());
    return;
  }

  if (action === "menu_balance") {
    const unlimited = UNLIMITED_USER_IDS.includes(String(userId));
    await editTelegramMessage(env, chatId, messageId, unlimited
      ? "👑 У тебе активний безлімітний доступ до NEXAI!"
      : `⚡ На твоєму балансі ${credits} безкоштовних запитів.`);
    return;
  }

  if (action === "menu_reset") {
    const current = parseStoredChat(user?.chat_history);
    await env.DB.prepare(
      "UPDATE users SET chat_history = ?, updated_at = datetime('now') WHERE telegram_user_id = ?"
    ).bind(JSON.stringify({ mode: current.mode, messages: [] }), String(userId)).run();
    await editTelegramMessage(env, chatId, messageId, "🧹 Історію діалогу очищено. Режим роботи збережено.");
    return;
  }

  if (action === "menu_premium") {
    await editTelegramMessage(env, chatId, messageId,
      "💎 NEXAI Premium\n\nПлатні тарифи ще готуються. Зараз ти можеш користуватися безкоштовними запитами. Ми повідомимо, коли Premium буде доступний.");
    return;
  }

  if (action === "menu_help") {
    await editTelegramMessage(env, chatId, messageId,
      "❓ Допомога\n\nНадсилай повідомлення звичайним текстом — NEXAI відповість тією ж мовою.\n/start або /menu — головне меню\n/reset — очистити історію\n/balance — баланс запитів.");
    return;
  }

  if (messageId) {
    await editTelegramMessage(env, chatId, messageId, "Обери потрібну дію в меню.", mainMenuKeyboard());
  }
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
