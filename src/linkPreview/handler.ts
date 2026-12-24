import { Buffer } from 'node:buffer';
import process from 'node:process';
import { getProfilePictureWithRpc, getProfileTextWithRpc, isProfileName } from '../logic/asyncUtils';
import { defaultNodeApiKey, defaultNodeUrl } from '../logic/session';
import { isValidLowerCaseAddress } from '../logic/utils';
import { readPostImage, type PreviewImage } from './images';
import { findPost, isAccountHidden, isPostId } from './lookup';
import { getPostPreview, getProfilePreview } from './pages';
import { createSources, type Sources } from './sources';
import { withPreviewTags, type Preview } from './tags';

// The link preview server: an AWS Lambda behind idena.social's CloudFront (idena.social-infra, website-stack.ts), which
// sends it crawlers asking for a post or profile, and everyone asking for a preview's picture.
//
// - /preview/page/post/<id>, /preview/page/profile/<address or name>: index.html with the page's preview tags.
// - /preview/image/post/<id>, /preview/image/profile/<address>: the picture those tags name. Only a visible post's or
//   account's: it isn't a way to fetch any file from IPFS.
//
// Anything that isn't shown, or can't be found out in time, gets the site's own preview.

export type LambdaRequest = { rawPath: string };
export type LambdaResponse = { statusCode: number, headers: Record<string, string>, body: string, isBase64Encoded?: boolean };

const SITE_URL = process.env.SITE_URL ?? 'https://idena.social';
const INDEX_HTML_URL = process.env.INDEX_HTML_URL ?? `${SITE_URL}/index.html`;
const SOURCES_CONFIG = {
    nodeUrl: process.env.NODE_URL ?? defaultNodeUrl,
    nodeApiKey: process.env.NODE_API_KEY ?? defaultNodeApiKey,
    indexerApiUrl: process.env.INDEXER_API_URL ?? 'https://api.idena.io',
};

const DEFAULT_IMAGE_PATH = '/link-preview.png';

const PAGE_DEADLINE_MS = 8_000;
const IMAGE_DEADLINE_MS = 12_000;
const INDEX_HTML_DEADLINE_MS = 5_000;
const INDEX_HTML_MAX_AGE_MS = 60_000;

// How long CloudFront keeps an answer: moderation and deletions show within 10 minutes, and what couldn't be found (a
// post just made, a thumbnail on a node that's offline) is looked for again after one. Not for the crawler: it decides for itself.
const FOUND = 'public, max-age=0, s-maxage=600';
const NOT_FOUND = 'public, max-age=0, s-maxage=60';

let indexHtml: { html: string, fetchedAt: number } | undefined;

const getIndexHtml = async () => {
    if (indexHtml && Date.now() - indexHtml.fetchedAt < INDEX_HTML_MAX_AGE_MS) return indexHtml.html;

    const response = await fetch(INDEX_HTML_URL, { signal: AbortSignal.timeout(INDEX_HTML_DEADLINE_MS) });
    if (!response.ok) throw new Error(`index.html: ${response.status}`);

    indexHtml = { html: await response.text(), fetchedAt: Date.now() };
    return indexHtml.html;
};

export const forgetIndexHtml = () => {
    indexHtml = undefined;
};

// Undefined on any failure: a link then shows the site's own preview.
const attempt = async <T>(path: string, look: () => Promise<T | undefined>) => {
    try {
        return await look();
    } catch (error: unknown) {
        console.error(path, error instanceof Error ? error.message : error);
        return undefined;
    }
};

const pageResponse = (html: string, preview: Preview | undefined): LambdaResponse => {
    const body = preview && withPreviewTags(html, preview);

    return {
        statusCode: 200,
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': body && !preview.incomplete ? FOUND : NOT_FOUND },
        body: body ?? html,
    };
};

const imageResponse = (image: PreviewImage | undefined): LambdaResponse => image ? {
    statusCode: 200,
    headers: {
        'content-type': image.type,
        'cache-control': FOUND,
        // Opened by itself, it can only be a picture.
        'x-content-type-options': 'nosniff',
        'content-security-policy': 'default-src \'none\'; sandbox',
    },
    body: Buffer.from(image.bytes).toString('base64'),
    isBase64Encoded: true,
} : {
    statusCode: 302,
    headers: { location: SITE_URL + DEFAULT_IMAGE_PATH, 'cache-control': NOT_FOUND },
    body: '',
};

const getPostImage = async (sources: Sources, postId: string) => {
    const post = await findPost(sources, postId);

    return post && await readPostImage(sources, post);
};

const getProfileImage = async (sources: Sources, address: string): Promise<PreviewImage | undefined> => {
    const [ hidden, { pictureUrl } ] = await Promise.all([isAccountHidden(sources, address), getProfileTextWithRpc(sources.rpcClient, address)]);
    if (hidden || !pictureUrl) return;

    const picture = await getProfilePictureWithRpc(sources.rpcClient, pictureUrl, address);

    return picture ? { bytes: new Uint8Array(await picture.arrayBuffer()), type: picture.type } : undefined;
};

const notFound: LambdaResponse = { statusCode: 404, headers: { 'content-type': 'text/plain', 'cache-control': NOT_FOUND }, body: 'Not found' };

export const handler = async ({ rawPath }: LambdaRequest): Promise<LambdaResponse> => {
    const [ , kind, subject, typedId ] = /^\/preview\/(page|image)\/(post|profile)\/([^/]+)$/.exec(rawPath) ?? [];
    const id = typedId?.toLowerCase();

    // Pictures are only linked to by address.
    if (!id || !(subject === 'post' ? isPostId(id) : isValidLowerCaseAddress(id) || (kind === 'page' && isProfileName(id)))) return notFound;

    if (kind === 'image') {
        const sources = createSources(SOURCES_CONFIG, IMAGE_DEADLINE_MS);
        return imageResponse(await attempt(rawPath, () => subject === 'post' ? getPostImage(sources, id) : getProfileImage(sources, id)));
    }

    const sources = createSources(SOURCES_CONFIG, PAGE_DEADLINE_MS);
    const [ html, preview ] = await Promise.all([
        getIndexHtml(),
        attempt(rawPath, () => subject === 'post' ? getPostPreview(sources, SITE_URL, id) : getProfilePreview(sources, SITE_URL, id)),
    ]);

    return pageResponse(html, preview);
};
