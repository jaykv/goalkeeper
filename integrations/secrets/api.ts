import { defineService } from '@goalkeeper/sdk/server';

export interface Secrets {
  values(): { name: string; value: string }[];
}

export const SecretsService = defineService<Secrets>('secrets');
