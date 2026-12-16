/** Saved research can contain directions for an operator instead of a field value. */
export function isFieldInstruction(value: string): boolean {
    const text = value.trim().replace(/^[(\[]|[)\]]$/g, '').trim();
    return /^(?:leave (?:it |this (?:field )?)?(?:blank|empty|unset|unfilled)|do not (?:fill(?: in)?|enter|provide)|skip(?: this field)?|not (?:provided|available|verified|established|applicable)|unknown|n\/a)(?:$|[.;,:]|\s+[-–—(])/i.test(text)
        || /^(?:attach|upload|provide)\s+(?:a |an |the )?(?:current |verified )?.{0,60}\b(?:screenshot|logo|image|file)\b/i.test(text)
        || /^(?:choose|select) (?:the )?(?:closest\b|an? (?:option|category|value)\b|from (?:the )?(?:dropdown|list)\b)/i.test(text)
        || /^required\b.*\bnot provided\b/i.test(text);
}
