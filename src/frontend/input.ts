export const inputText = (event: unknown): string => {
  const target = typeof event === 'object' && event !== null && 'target' in event ? event.target : null;
  return typeof target === 'object' && target !== null && 'value' in target && typeof target.value === 'string' ? target.value : '';
};
