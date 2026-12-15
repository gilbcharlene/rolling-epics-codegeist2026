export type AdfMark = { readonly type: 'strong' } | { readonly type: 'link'; readonly attrs: { readonly href: string } };

export type AdfInline =
  | { readonly type: 'text'; readonly text: string; readonly marks?: readonly AdfMark[] }
  | { readonly type: 'mention'; readonly attrs: { readonly id: string } };

export type AdfParagraph = { readonly type: 'paragraph'; readonly content: readonly AdfInline[] };

export type AdfListItem = { readonly type: 'listItem'; readonly content: readonly [AdfParagraph] };

export type AdfBlock = AdfParagraph | { readonly type: 'bulletList'; readonly content: readonly AdfListItem[] };

export type AdfDoc = { readonly type: 'doc'; readonly version: 1; readonly content: readonly AdfBlock[] };

export const text = (value: string): AdfInline => ({ type: 'text', text: value });

export const strong = (value: string): AdfInline => ({ type: 'text', text: value, marks: [{ type: 'strong' }] });

export const link = (value: string, href: string): AdfInline => ({
  type: 'text',
  text: value,
  marks: [{ type: 'link', attrs: { href } }],
});

export const mention = (accountId: string): AdfInline => ({ type: 'mention', attrs: { id: accountId } });

export const paragraph = (...content: readonly AdfInline[]): AdfParagraph => ({ type: 'paragraph', content });

export const bullets = (items: readonly (readonly AdfInline[])[]): AdfBlock => ({
  type: 'bulletList',
  content: items.map((item): AdfListItem => ({ type: 'listItem', content: [paragraph(...item)] })),
});

export const doc = (...content: readonly AdfBlock[]): AdfDoc => ({ type: 'doc', version: 1, content });

export const plainText = (value: AdfDoc): string =>
  value.content
    .flatMap((block) => (block.type === 'paragraph' ? [block] : block.content.map((item) => item.content[0])))
    .map((block) => block.content.map((inline) => (inline.type === 'text' ? inline.text : `@${inline.attrs.id}`)).join(''))
    .join('\n');
