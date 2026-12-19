import Resolver from '@forge/resolver';
import { devEvalRun, devRunEvals } from './evals';
import { contextSchema, devMakeRolling, devRollOverNow, devStatus } from './dev';
import { devSeed, getHistory, getProjectSeries, getSeriesDetail, historyContextSchema, restore } from './history';
import { applyCart, getPanel, getSettings, getSetup, stopRolling, submitSetup, uiContextSchema, updateSettings } from './ui';

const resolver = new Resolver();

resolver.define('getSetup', ({ context }) => getSetup(uiContextSchema.parse(context)));
resolver.define('submitSetup', ({ context, payload }) => submitSetup(uiContextSchema.parse(context), payload));
resolver.define('getPanel', ({ context }) => getPanel(uiContextSchema.parse(context)));
resolver.define('applyCart', ({ context, payload }) => applyCart(uiContextSchema.parse(context), payload));
resolver.define('getSettings', ({ context }) => getSettings(uiContextSchema.parse(context)));
resolver.define('updateSettings', ({ context, payload }) => updateSettings(uiContextSchema.parse(context), payload));
resolver.define('stopRolling', ({ context }) => stopRolling(uiContextSchema.parse(context)));
resolver.define('getHistory', ({ context }) => getHistory(historyContextSchema.parse(context)));
resolver.define('getProjectSeries', ({ context }) => getProjectSeries(historyContextSchema.parse(context)));
resolver.define('getSeriesDetail', ({ context, payload }) => getSeriesDetail(historyContextSchema.parse(context), payload));
resolver.define('devSeed', ({ context }) => devSeed(historyContextSchema.parse(context)));
resolver.define('devEvalRun', ({ context }) => devEvalRun(historyContextSchema.parse(context)));
resolver.define('devRunEvals', ({ context }) => devRunEvals(historyContextSchema.parse(context)));
resolver.define('restore', ({ context, payload }) => restore(historyContextSchema.parse(context), payload));
resolver.define('devStatus', ({ context }) => devStatus(contextSchema.parse(context)));
resolver.define('devMakeRolling', ({ context }) => devMakeRolling(contextSchema.parse(context)));
resolver.define('devRollOverNow', ({ context, payload }) => devRollOverNow(contextSchema.parse(context), payload));

export const handler = resolver.getDefinitions();
