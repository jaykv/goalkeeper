import { defineWebIntegration } from '@goalkeeper/sdk/web';

export default defineWebIntegration({ composerModes: [{ id: 'plan', label: 'Plan first', hint: 'Reads the code and writes a plan for you to check. Changes nothing yet.' }] });
