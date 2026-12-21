import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/shared/event-name-date.js', import.meta.url), 'utf8');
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

function fakeDialogContext() {
  const buttons = new Map<string, () => void>();
  const dialog: any = {
    isConnected: false,
    setAttribute() {}, addEventListener() {}, showModal() {}, close() {},
    remove() { dialog.isConnected = false; },
    querySelector: (selector: string) => ({ addEventListener: (_type: string, listener: () => void) => buttons.set(selector, listener), focus() {} }),
  };
  const sandbox: Record<string, any> = {
    window: {},
    document: { activeElement: null, createElement: () => dialog, body: { append: () => { dialog.isConnected = true; } } },
  };
  vm.runInNewContext(source, sandbox, { filename: 'event-name-date.js' });
  return { confirm: sandbox.window.EventNameDate.confirmName as (name: string) => Promise<boolean>, buttons };
}

for (const [button, expected] of [['confirm', true], ['cancel', false]] as const) {
  test(`the popup resolves ${expected} on its ${button} button`, async () => {
    const { confirm, buttons } = fakeDialogContext();
    const answer = confirm('Zlot 3.05');
    buttons.get(`.person-registration-dialog__${button}`)!();
    assert.equal(await answer, expected);
  });
}
