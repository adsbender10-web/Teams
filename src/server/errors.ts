/** Something the person can fix. The message is shown to them as is. */
export class UserError extends Error {}

/** Missing, or not theirs to see. Both look the same from outside, so nothing leaks. */
export class NotFoundError extends Error {}
