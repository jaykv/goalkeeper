import { defineWebIntegration } from '@goalkeeper/sdk/web';

export default defineWebIntegration({ composerModes: [{ id: 'ask', label: 'Just answer', hint: 'Answers about the code, citing files. Changes nothing.' }] });
