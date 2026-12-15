export const noComments = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      comment: 'Comments are not allowed. Let names, types and tests carry the meaning.',
    },
  },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          context.report({ loc: comment.loc, messageId: 'comment' });
        }
      },
    };
  },
};

export const localPlugin = { rules: { 'no-comments': noComments } };
