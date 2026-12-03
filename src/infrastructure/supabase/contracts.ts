import { z } from 'zod';
import type { Json } from './database.types';

export type RpcBody = { [key: string]: Json | undefined };

export const idSchema = z.uuid();
export const timeSchema = z.iso.datetime({ offset: true });

export const actionResult = z.object({ id: idSchema, status: z.string().optional(), message: z.string().optional() });
