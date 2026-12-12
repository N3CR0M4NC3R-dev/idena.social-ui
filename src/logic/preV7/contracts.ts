import { CONTRACT_ADDRESS, CONTRACT_FROM } from '../contract';

// The contracts before v7, by version: its address, and the block and time it went live, when the app started using
// it (firstBlock, from). Each contract started its post and message ids again at 1, so an earlier one's ids are
// prefixed with its version: v6:12 is contract v6's post or message 12 (getIdPrefix). Contract v7's ids have none.
export const contractVersions = {
    v1: { address: '0x8d318630eB62A032d2f8073d74f05cbF7c6C87Ae', firstBlock: 10135627 },
    v2: { address: '0xC5B35B4Dc4359Cc050D502564E789A374f634fA9', firstBlock: 10219188, from: 1767946325 },
    v3: { address: '0xc0324f3Cf8158D6E27dc0A07c221636056174718', firstBlock: 10604687, from: 1775551992 },
    v4: { address: '0xa1c5c1A8c6a1Af596078A5c9653F24c216fE1cb2', firstBlock: 10627018, from: 1775992052 },
    v5: { address: '0x18b0a55eb99AcA113f50eEBbdeAf6f96E789277f', firstBlock: 10727655, from: 1777976356 },
    v6: { address: '0x840e092e31e9656fF15E541505039ed77585338E', firstBlock: 10929805, from: 1781956251 },
};

// idena.social-ui v3, during contract v1: a reply sent before it names the post it replies to by its id in hex, a later
// one in decimal.
export const replyIdsInDecimalFrom = 1767578641;

const { v1, v2, v3, v4, v5, v6 } = contractVersions;

// Newest first, as App's contracts list takes them.
export const contracts = [
    { address: v6.address, firstBlock: v6.firstBlock, until: CONTRACT_FROM },
    { address: v5.address, firstBlock: v5.firstBlock, until: v6.from },
    { address: v4.address, firstBlock: v4.firstBlock, until: v5.from },
    { address: v3.address, firstBlock: v3.firstBlock, until: v4.from },
    { address: v2.address, firstBlock: v2.firstBlock, until: v3.from },
    { address: v1.address, firstBlock: v1.firstBlock, until: v2.from },
];

// Whether a contract (lowercase) is one before v7.
export const isContract = (contract?: string) => contract !== CONTRACT_ADDRESS.toLowerCase();

// The prefix of an id from a contract before v7: the version of the contract in use at its time.
export const getIdPrefix = (timestamp: number) => {
    if (timestamp < v2.from) return 'v1:';
    if (timestamp < v3.from) return 'v2:';
    if (timestamp < v4.from) return 'v3:';
    if (timestamp < v5.from) return 'v4:';
    if (timestamp < v6.from) return 'v5:';
    return 'v6:';
};

// Whether a post or message id is from a contract before v7: such posts can't be replied to, tipped, liked or deleted
// any more, and such messages can't be quoted in a reply (contract v7 can't name them).
export const isId = (id: string) => /^v\d+:/.test(id);
