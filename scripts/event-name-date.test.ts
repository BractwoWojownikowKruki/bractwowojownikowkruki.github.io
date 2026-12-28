import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/shared/event-name-date.js', import.meta.url), 'utf8');
const promptSource = readFileSync(new URL('../public/shared/person-registration-prompt.js', import.meta.url), 'utf8');
const context: Record<string, unknown> = { window: {} };
vm.runInNewContext(source, context, { filename: 'event-name-date.js' });
const { containsDate, confirmName } = (context.window as {
  EventNameDate: { containsDate: (name: string) => boolean; confirmName: (name: string) => Promise<boolean> };
}).EventNameDate;

test('detects the usual ways of typing a date into a name', () => {
  for (const name of [
    'Wolin 1-3.08', 'Trening 3.05', 'Zlot 03.05.2025', 'Zlot 3.5.25', 'Zlot 2025-05-03', 'Zlot 3/05/2025',
    'Zlot 03-05-2025', 'Zjazd 3 maja', 'Zjazd 1–3 Maja', 'Zjazd 12-14 lipca', 'Biesiada 5 paź', 'Zlot maj 2025', 'Zlot 3.5', 'Zlot 3/5', 'Zlot (12/8)',
    'Zlot Sierpień 2026', 'Turniej 1 września', '01.05-03.05 Zlot',
  ]) assert.equal(containsDate(name), true, name);
});

test('leaves ordinary names alone', () => {
  for (const name of [
    'Wolin', 'Festiwal Wikingów 2025', 'Majówka', 'Marsz na 100 km', 'Trening 2', 'Grupa 1-2', 'Regulamin v1.5',
    'Bitwa pod Grunwaldem', 'Dzień Lipy', 'Zjazd XXV', 'Trening 24/7', 'Maraton 42.195 km', 'Bieg 1.5 km', 'Instrukcja 1.2.3',
  ]) assert.equal(containsDate(name), false, name);
});

test('a name without a date is accepted without any popup', async () => {
  assert.equal(await confirmName('Wolin'), true);
});

type Listener = (event: { preventDefault(): void }) => void;

/** Loads both shared scripts in page order around one fake dialog. */
function fakeDialogContext({ showModalError }: { showModalError?: Error } = {}) {
  const buttons = new Map<string, () => void>();
  const dialogListeners = new Map<string, Listener>();
  const focused: string[] = [];
  const trigger = { isConnected: true, disabled: false, focus() { focused.push('trigger'); } };
  const dialog = {
    isConnected: false,
    open: false,
    innerHTML: '',
    setAttribute() {},
    addEventListener(type: string, listener: Listener) { dialogListeners.set(type, listener); },
    showModal() {
      if (showModalError) throw showModalError;
      dialog.open = true;
    },
    close() { dialog.open = false; },
    remove() { dialog.isConnected = false; },
    querySelector: (selector: string) => ({
      addEventListener: (_type: string, listener: () => void) => buttons.set(selector, listener),
      focus() { focused.push(selector); },
    }),
  };
  const sandbox: Record<string, any> = {
    window: {},
    document: { activeElement: trigger, createElement: () => dialog, body: { append: () => { dialog.isConnected = true; } } },
  };
  vm.runInNewContext(promptSource, sandbox, { filename: 'person-registration-prompt.js' });
  vm.runInNewContext(source, sandbox, { filename: 'event-name-date.js' });
  return {
    confirm: sandbox.window.EventNameDate.confirmName as (name: string) => Promise<boolean>,
    buttons, dialog, dialogListeners, focused, trigger,
  };
}

const CANCEL = '.person-registration-dialog__cancel';

for (const [button, expected] of [['confirm', true], ['cancel', false]] as const) {
  test(`the popup resolves ${expected} on its ${button} button`, async () => {
    const { confirm, buttons, dialog, focused } = fakeDialogContext();
    const answer = confirm('Zlot 3.05');
    assert.deepEqual(focused, [CANCEL], 'the safe choice has the initial focus');
    buttons.get(`.person-registration-dialog__${button}`)!();
    assert.equal(await answer, expected);
    assert.equal(dialog.isConnected, false);
    assert.deepEqual(focused, [CANCEL, 'trigger'], 'focus returns to where the user was');
  });
}

test('the popup keeps its texts and button order', async () => {
  const { confirm, buttons, dialog } = fakeDialogContext();
  const answer = confirm('Zlot 3.05');
  assert.match(dialog.innerHTML, />Data w nazwie wyjazdu\?<\/h2>/);
  assert.match(dialog.innerHTML, />Nazwa wygląda, jakby zawierała datę\. Datę wpisuje się w osobnych polach „Data rozpoczęcia” i „Data zakończenia”\.<\/p>/);
  assert.match(dialog.innerHTML, /__confirm">Zapisz mimo to<\/button>\s*<button[^>]*__cancel">Popraw nazwę<\/button>/);
  assert.doesNotMatch(dialog.innerHTML, /<ul/);
  buttons.get(CANCEL)!();
  await answer;
});

test('Escape means the name should be corrected', async () => {
  const { confirm, dialog, dialogListeners } = fakeDialogContext();
  const answer = confirm('Zlot 3.05');
  let prevented = false;
  dialogListeners.get('cancel')!({ preventDefault() { prevented = true; } });
  assert.equal(await answer, false);
  assert.equal(prevented, true);
  assert.equal(dialog.isConnected, false);
});

test('focus does not return to an element that was disabled while the popup was open', async () => {
  const { confirm, buttons, focused, trigger } = fakeDialogContext();
  const answer = confirm('Zlot 3.05');
  trigger.disabled = true;
  buttons.get(CANCEL)!();
  await answer;
  assert.deepEqual(focused, [CANCEL]);
});

test('a popup that cannot open is removed from the page and reported to the caller', async () => {
  const { confirm, dialog } = fakeDialogContext({ showModalError: new Error('showModal unavailable') });
  await assert.rejects(confirm('Zlot 3.05'), /showModal unavailable/);
  assert.equal(dialog.isConnected, false);
});
