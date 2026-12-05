import { z } from 'zod';

export const routeState = z.enum(['ready', 'checking', 'too_far', 'unavailable']);
