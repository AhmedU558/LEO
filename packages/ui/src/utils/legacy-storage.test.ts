// @vitest-environment happy-dom

import { beforeEach, expect, it } from 'vitest';
import { adoptLegacyStorage } from './legacy-storage';

beforeEach(() => localStorage.clear());

it('moves old settings to the new names without replacing newer ones', () => {
  localStorage.setItem('ownpilot-chat-model', 'old');
  localStorage.setItem('ownpilot_maxToolCalls', '5');
  localStorage.setItem('leo_maxToolCalls', '9');
  localStorage.setItem('theme', 'leo');

  adoptLegacyStorage(localStorage);

  expect({ ...localStorage }).toEqual({
    'leo-chat-model': 'old',
    leo_maxToolCalls: '9',
    theme: 'leo',
  });
});
