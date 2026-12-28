// Calendar's own checks inside a real Ekklesia, in a real browser. ci/integration.sh adds them to the
// end of Ekklesia's browser test, which runs once when the module is installed and again after each
// thing that must not lose its data: a restart, new containers, disabling, and a reinstallation.
//
//   node ci/calendar-in-ekklesia.mjs
//
// The first time there is no event, and one is made with the keyboard alone: written, published, and
// cancelled on its first date. Every time after that it must still be there, with the same dates. That
// check goes through the module's own API and pages, so an empty calendar can't pass for a kept one.
//
// It uses only Node.js's own fetch and WebSocket, because it runs inside the platform's image. Nothing
// it prints carries a credential, a cookie, or a response.

const required = (name) => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required.`);
  }
  return value;
};

const api = `https://${required("SMOKE_HOSTNAME")}/api/v1/modules/calendar`;
const dashboard = `https://${required("SMOKE_DASHBOARD_HOSTNAME")}`;
const devtools = required("SMOKE_CDP_ADDRESS");
const TIMEOUT_MS = 20_000;
const NAME = "Youth Night";
const COMPUTER = { deviceScaleFactor: 1, height: 900, mobile: false, width: 1440 };
const PHONE = { deviceScaleFactor: 2, height: 844, mobile: true, width: 390 };

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function check(condition, description) {
  console.log(`${condition ? "ok  " : "FAIL"} calendar: ${description}`);
  if (!condition) {
    process.exit(1);
  }
}

/** One page of its own, signed in to nothing, and the commands sent to it. */
async function openPage() {
  const answer = await fetch(`http://${devtools}/json/version`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const { webSocketDebuggerUrl } = await answer.json();
  // Chromium names its socket after the host it was asked on.
  const socket = new WebSocket(webSocketDebuggerUrl.replace(/^ws:\/\/[^/]+/u, `ws://${devtools}`));
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", () => reject(new Error("DevTools did not answer.")), {
      once: true,
    });
  });
  const waiting = new Map();
  socket.addEventListener("message", ({ data }) => {
    const { error, id, result } = JSON.parse(String(data));
    const command = waiting.get(id);
    waiting.delete(id);
    if (error === undefined) {
      command?.resolve(result);
    } else {
      command?.reject(new Error(`DevTools ${command.method} failed.`));
    }
  });
  let sent = 0;
  const command = (method, params, sessionId) =>
    new Promise((resolve, reject) => {
      sent += 1;
      waiting.set(sent, { method, reject, resolve });
      socket.send(JSON.stringify({ id: sent, method, params, sessionId }));
    });
  const { browserContextId } = await command("Target.createBrowserContext", {});
  const { targetId } = await command("Target.createTarget", {
    browserContextId,
    url: "about:blank",
  });
  const { sessionId } = await command("Target.attachToTarget", { flatten: true, targetId });
  return {
    close: async () => {
      await command("Target.disposeBrowserContext", { browserContextId });
      socket.close();
    },
    send: (method, params = {}) => command(method, params, sessionId),
  };
}

const page = await openPage();

async function evaluate(expression) {
  const { exceptionDetails, result } = await page.send("Runtime.evaluate", {
    awaitPromise: true,
    expression,
    returnByValue: true,
  });
  if (exceptionDetails !== undefined) {
    throw new Error("A page expression threw.");
  }
  return result.value;
}

async function until(expression, description) {
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await evaluate(`Boolean(${expression})`).catch(() => false)) {
      return;
    }
    await pause(100);
  }
  check(false, `${description}, within ${TIMEOUT_MS / 1000} seconds`);
}

/** Calendar's own part of the page: the host mounts a module in a shadow root. */
const CALENDAR = `[...document.querySelectorAll("*")].find((one) => one.shadowRoot?.querySelector(".calendar-page"))?.shadowRoot`;
const says = (text) => `${CALENDAR}?.textContent.includes(${JSON.stringify(text)})`;
const isShown = (selector) => `${CALENDAR}?.querySelector(${JSON.stringify(selector)})`;

/** What the keyboard is on: its accessible name, near enough. */
const FOCUSED = `(() => {
  let on = document.activeElement;
  while (on?.shadowRoot?.activeElement) on = on.shadowRoot.activeElement;
  return on === null || on === document.body
    ? ""
    : on.getAttribute("aria-label") ?? (on.labels?.[0]?.textContent || on.textContent);
})()`;

const KEYS = { ArrowDown: 40, Enter: 13, Tab: 9 };

async function press(key, { back = false } = {}) {
  const pressed = {
    code: key,
    key,
    modifiers: back ? 8 : 0,
    windowsVirtualKeyCode: KEYS[key],
    ...(key === "Enter" ? { text: "\r" } : {}),
  };
  await page.send("Input.dispatchKeyEvent", { ...pressed, type: "keyDown" });
  await page.send("Input.dispatchKeyEvent", { ...pressed, type: "keyUp" });
}

/** Tabs to something, the way someone without a mouse gets there. */
async function tabTo(name, options) {
  for (let presses = 0; presses < 80; presses += 1) {
    if ((await evaluate(FOCUSED)).includes(name)) {
      return;
    }
    await press("Tab", options);
  }
  check(false, `Tab reaches "${name}"`);
}

const goTo = (path) => page.send("Page.navigate", { url: `${dashboard}${path}` });

async function resize(size, scheme) {
  await page.send("Emulation.setDeviceMetricsOverride", size);
  await page.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: scheme }],
  });
}

const get = (path) =>
  evaluate(
    `fetch(${JSON.stringify(`${api}/${path}`)}, { credentials: "include" }).then((answer) => answer.json())`,
  );

const day = (date, days) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Every date the event has in the next weeks. The run may have gone past midnight since it was made. */
async function datesKept() {
  const { today } = await get("church");
  const { occurrences } = await get(`occurrences?from=${day(today, -2)}&to=${day(today, 33)}`);
  return occurrences.filter(({ name }) => name === NAME);
}

async function signIn() {
  await goTo("/");
  await until(`document.querySelector('[data-testid="login-email"]')`, "the sign-in form shows");
  for (const [field, value] of [
    ["login-email", required("SMOKE_OWNER_EMAIL")],
    ["login-password", required("SMOKE_OWNER_PASSWORD")],
  ]) {
    await evaluate(`document.querySelector('[data-testid="${field}"]').focus()`);
    await page.send("Input.insertText", { text: value });
  }
  await press("Enter");
  await until(`document.querySelector('[data-testid="host-shell"]')`, "the owner signs in");
}

/** An event that repeats every week, made, published, and cancelled on its first date by keyboard. */
async function makeEvent() {
  await goTo("/calendar");
  await until(isShown(".calendar-month"), "the month shows");
  await tabTo("New event");
  await press("Enter");
  await until(`${FOCUSED} === "Event name"`, "a new event starts in its name");
  await page.send("Input.insertText", { text: NAME });
  await tabTo("Repeats");
  await press("Enter");
  const chosen = `(() => {
    const list = ${CALENDAR}?.querySelector("[aria-activedescendant]");
    return ${CALENDAR}?.getElementById(list?.getAttribute("aria-activedescendant"))?.textContent ?? "";
  })()`;
  for (let presses = 0; !(await evaluate(chosen)).startsWith("Every week on"); presses += 1) {
    if (presses === 20) {
      check(false, "the arrow keys reach a weekly repeat");
    }
    await press("ArrowDown");
  }
  await press("Enter");
  await until(says("Next dates"), "the next dates show");
  await tabTo("Publish", { back: true });
  await press("Enter");
  await until(`${isShown(".calendar-month")} && ${says("Published")}`, "the event is published");

  await until(isShown(".calendar-chip"), "it is on the month");
  await tabTo(NAME);
  await press("Enter");
  await until(isShown('[aria-label="More"]:enabled'), "its details open");
  await tabTo("More");
  await press("Enter");
  await until(`${FOCUSED} === "Cancel event"`, "the menu opens");
  await press("Enter");
  await until(`${FOCUSED}.startsWith("This event")`, "it asks which dates to cancel");
  await tabTo("Cancel event");
  await press("Enter");
  await until(isShown(".calendar-chip--cancelled"), "the first date is crossed out");
}

await page.send("Page.enable");
await page.send("Runtime.enable");
await resize(COMPUTER, "light");
await signIn();

const isFirst = (await datesKept()).length === 0;
if (isFirst) {
  await makeEvent();
}

const dates = await datesKept();
const [start] = dates;
check(
  dates.length >= 4 &&
    dates.every(
      ({ cancelled, date, visibility }, week) =>
        date === day(start.date, 7 * week) &&
        cancelled === (week === 0) &&
        visibility === "internal",
    ),
  "the event is on every week, and cancelled on its first date only",
);

for (const [size, scheme, name] of [
  [COMPUTER, "light", "a computer"],
  [PHONE, "dark", "a phone in the dark"],
]) {
  await resize(size, scheme);
  await goTo("/calendar/events");
  await until(says(NAME), `the event is listed on ${name}`);
  check(
    await evaluate("document.documentElement.scrollWidth <= innerWidth"),
    `nothing runs off the side on ${name}`,
  );
}

await page.close();
console.log(
  isFirst
    ? "ok   calendar: MADE an event with the keyboard alone"
    : "ok   calendar: KEPT the event, with the same dates",
);
