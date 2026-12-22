// The tags link previews are made from, and the text that goes in them. Everything here comes from strangers.

export type Preview = {
    title: string,
    description: string,
    url: string,
    imageUrl: string,
    imageAlt: string,
    // A picture across the card, rather than a small one beside the text.
    largeImage: boolean,
    type: 'article' | 'profile',
    // Something it could show didn't come in time: worth making again soon.
    incomplete?: boolean,
};

export const DESCRIPTION_MAX_LENGTH = 200;

// index.html's own tags are between these: the site's, for every page without a preview of its own.
const TAGS_BLOCK_REGEX = /<!-- link-preview:start[\s\S]*?link-preview:end -->/;

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ' };

// Post text is read as HTML by the app (sanitizeStr), which needs a browser. This is close enough for a preview; what
// keeps the page safe is escapeHtml.
const htmlToText = (text: string) => text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]{2,4}));/gi, (entity, decimal?: string, hex?: string, name?: string) => {
        if (name) return NAMED_ENTITIES[name.toLowerCase()] ?? entity;
        const code = decimal ? parseInt(decimal, 10) : parseInt(hex!, 16);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    });

// On one line, without what could hide or reorder the text around it: control characters, direction overrides and lone
// halves of a character.
const toOneLine = (text: string) => text
    .replace(/[\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ')
    .trim();

const shorten = (text: string, maxLength: number) => {
    const characters = Array.from(text);
    return characters.length > maxLength ? `${characters.slice(0, maxLength - 1).join('').trimEnd()}…` : text;
};

export const toDescription = (text: string) => shorten(toOneLine(htmlToText(text)), DESCRIPTION_MAX_LENGTH);

export const escapeHtml = (text: string) => text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const renderTags = ({ title, description, url, imageUrl, imageAlt, largeImage, type }: Preview) => {
    const meta = (attribute: 'name' | 'property', key: string, content: string) => `<meta ${attribute}="${key}" content="${escapeHtml(content)}" />`;

    return [
        `<title>${escapeHtml(title)}</title>`,
        meta('name', 'description', description),
        meta('property', 'og:site_name', 'Idena Social'),
        meta('property', 'og:type', type),
        meta('property', 'og:title', title),
        meta('property', 'og:description', description),
        meta('property', 'og:url', url),
        meta('property', 'og:image', imageUrl),
        meta('property', 'og:image:alt', imageAlt),
        meta('name', 'twitter:card', largeImage ? 'summary_large_image' : 'summary'),
    ].join('\n\t\t');
};

// index.html with the page's tags in place of the site's. The rest stays, so that a person taken for a crawler still gets
// the app. A function as the replacement: in a string, "$&" in a post would be special.
//
// Undefined when index.html has no block, as one from before link previews, met while a deployment is under way.
export const withPreviewTags = (indexHtml: string, preview: Preview) =>
    TAGS_BLOCK_REGEX.test(indexHtml) ? indexHtml.replace(TAGS_BLOCK_REGEX, () => renderTags(preview)) : undefined;
