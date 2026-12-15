import Resolver from '@forge/resolver';
import { contextSchema, devMakeRolling, devRollOverNow, devStatus } from './dev';

const resolver = new Resolver();

resolver.define('devStatus', ({ context }) => devStatus(contextSchema.parse(context)));
resolver.define('devMakeRolling', ({ context }) => devMakeRolling(contextSchema.parse(context)));
resolver.define('devRollOverNow', ({ context, payload }) => devRollOverNow(contextSchema.parse(context), payload));

export const handler = resolver.getDefinitions();
