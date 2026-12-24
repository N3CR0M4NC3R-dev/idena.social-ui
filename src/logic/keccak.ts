import { keccak_256 } from '@noble/hashes/sha3';
import { toHexString } from 'idena-sdk-js-lite';

// Keccak-256, as idena hashes transactions: in hex, without 0x. Text is hashed as UTF-8.
export const keccak256 = (data: string | Uint8Array) =>
    toHexString(keccak_256(typeof data === 'string' ? new TextEncoder().encode(data) : data), false);
