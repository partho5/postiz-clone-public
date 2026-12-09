// Missed-slot posting prompts: the one text that reaches the model when a brand's slot was missed. Other code only
// imports these names. A developer-owned engine prompt: users never edit it and it is not stored in the database.

// What the text generator is asked: a new post in the brand's own voice, from the brand's last posts (newest first).
// `{posts}` is the numbered list of those posts.
export const MISSED_SLOT_REQUEST = `Here are the last posts a brand published, newest first:
{posts}

Write one new post for the same brand about the same kind of subject, in the same voice and the same language as these
posts. It must be new: do not repeat or paraphrase any of them. Text only, with no hashtags unless the posts above use
them.`;

// The numbered list of earlier posts that fills `{posts}`: the number, then the post's text.
export const MISSED_SLOT_POST_LINE = '{number}. {text}';
