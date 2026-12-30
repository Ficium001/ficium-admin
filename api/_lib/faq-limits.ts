/** Characters in a common question, shared by the page and its API. On its own so the browser never loads server code. */
export const FAQ_LIMITS = { topic: [1, 40], question: [5, 140], answer: [10, 1500] } as const;
