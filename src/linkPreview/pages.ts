import { getNameHolderWithRpc, getProfileTextWithRpc } from '../logic/asyncUtils';
import { getMediaNoun } from '../logic/media';
import { getDisplayAddress, getTextWithDisplayTags, isValidLowerCaseAddress } from '../logic/utils';
import { findPostImage, readIpfs, readVideoThumbnail } from './images';
import { findPost, isAccountHidden, readPoster, type FoundPost } from './lookup';
import { LookupFailedError, type Sources } from './sources';
import { toDescription, type Preview } from './tags';

// What a post's and a profile's link shows. Undefined for one the app doesn't show: it gets the site's own preview.

export const postImagePath = (postId: string) => `/preview/image/post/${postId}`;
export const profileImagePath = (address: string) => `/preview/image/profile/${address}`;

type ProfileText = Awaited<ReturnType<typeof getProfileTextWithRpc>>;

// As in the app: a Human's own picture, else the robohash of their kind.
const getAuthorImageUrl = (siteUrl: string, address: string, isHuman: boolean, { pictureUrl }: ProfileText) =>
    isHuman && pictureUrl?.startsWith('ipfs://') ? siteUrl + profileImagePath(address) : `https://robohash.org/${address}?set=set${isHuman ? 5 : 1}`;

const readText = async (sources: Sources, { message }: FoundPost) => {
    if (!message.startsWith('ipfs://')) return message;

    const bytes = await readIpfs(sources, message);
    return bytes ? new TextDecoder().decode(bytes) : '';
};

// How long a post's page waits for its video's first piece. Crawlers don't wait long, and a video kept only on its
// poster's node can't be had while that node is offline.
const THUMBNAIL_WAIT_MS = 2_500;

const hasThumbnail = async (sources: Sources, post: FoundPost): Promise<boolean | 'unknown'> => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
        return await Promise.race([
            readVideoThumbnail(sources, post).then((thumbnail) => !!thumbnail),
            new Promise<'unknown'>((resolve) => {
                timer = setTimeout(() => resolve('unknown'), THUMBNAIL_WAIT_MS);
            }),
        ]);
    } catch {
        return 'unknown';
    } finally {
        clearTimeout(timer);
    }
};

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const getPostPreview = async (sources: Sources, siteUrl: string, postId: string): Promise<Preview | undefined> => {
    // The author's name is asked for as soon as they're known, alongside the search for the post.
    const posterPromise = readPoster(sources, postId);
    const [ post, profile ] = await Promise.all([
        findPost(sources, postId, posterPromise),
        posterPromise.then((address) => address ? getProfileTextWithRpc(sources.rpcClient, address) : undefined),
    ]);
    if (!post || !profile) return;

    const image = findPostImage(post);
    const [ text, thumbnail ] = await Promise.all([readText(sources, post), image ? false : hasThumbnail(sources, post)]);
    const author = profile.name || getDisplayAddress(post.poster);
    const hasPicture = !!image || thumbnail === true;

    return {
        title: `${author}${post.topic ? ` in r/${post.topic}` : ''} on Idena Social`,
        description: toDescription(getTextWithDisplayTags(text)) || (post.media.length ? capitalize(getMediaNoun(post.media[0].mediaType)) : ''),
        url: `${siteUrl}/post/${postId}`,
        imageUrl: hasPicture ? siteUrl + postImagePath(postId) : getAuthorImageUrl(siteUrl, post.poster, post.isHuman, profile),
        imageAlt: hasPicture ? `${image ? 'Image' : 'Video'} posted by ${author}` : `Profile picture of ${author}`,
        largeImage: hasPicture,
        type: 'article',
        incomplete: thumbnail === 'unknown',
    };
};

// The address of a profile's link, which can have the name in its place. Undefined when nobody holds the name.
const readProfileAddress = async (sources: Sources, addressOrName: string) => {
    if (isValidLowerCaseAddress(addressOrName)) return addressOrName;

    const holder = await getNameHolderWithRpc(sources.rpcClient, addressOrName);
    if (holder === undefined) throw new LookupFailedError('node: the name\'s holder');
    return holder || undefined;
};

export const getProfilePreview = async (sources: Sources, siteUrl: string, addressOrName: string): Promise<Preview | undefined> => {
    const address = await readProfileAddress(sources, addressOrName);
    if (!address) return;

    const [ hidden, profile, { result: identity, error } ] = await Promise.all([
        isAccountHidden(sources, address),
        getProfileTextWithRpc(sources.rpcClient, address),
        sources.rpcClient('dna_identity', [address]),
    ]);
    if (hidden) return;
    if (error) throw new LookupFailedError('node: the identity');

    const shortAddress = getDisplayAddress(address);

    return {
        title: `${profile.name ? `${profile.name} (${shortAddress})` : shortAddress} on Idena Social`,
        description: toDescription(profile.bio ?? '') || 'Posts, replies and media on Idena Social.',
        url: `${siteUrl}/profile/${addressOrName}`,
        imageUrl: getAuthorImageUrl(siteUrl, address, identity?.state === 'Human', profile),
        imageAlt: `Profile picture of ${profile.name || shortAddress}`,
        largeImage: false,
        type: 'profile',
    };
};
