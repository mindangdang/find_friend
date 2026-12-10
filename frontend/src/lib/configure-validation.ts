import { Platform } from 'react-native';
import { z } from 'zod';

// Configure schema validation before route modules construct schemas under the web CSP.
if (Platform.OS === 'web' && !__DEV__) z.config({ jitless: true });
