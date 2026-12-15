import Resolver from '@forge/resolver';
import { contextSchema, devMakeRolling, devRollOverNow, devStatus } from './dev';
import { applyCart, getPanel, getSetup, submitSetup, uiContextSchema } from './ui';

const resolver = new Resolver();

resolver.define('getSetup', ({ context }) => getSetup(uiContextSchema.parse(context)));
resolver.define('submitSetup', ({ context, payload }) => submitSetup(uiContextSchema.parse(context), payload));
resolver.define('getPanel', ({ context }) => getPanel(uiContextSchema.parse(context)));
resolver.define('applyCart', ({ context, payload }) => applyCart(uiContextSchema.parse(context), payload));
resolver.define('devStatus', ({ context }) => devStatus(contextSchema.parse(context)));
resolver.define('devMakeRolling', ({ context }) => devMakeRolling(contextSchema.parse(context)));
resolver.define('devRollOverNow', ({ context, payload }) => devRollOverNow(contextSchema.parse(context), payload));

export const handler = resolver.getDefinitions();
