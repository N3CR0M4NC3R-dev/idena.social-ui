// Support for the idena.social contracts before v7 (v1 to v6): their posts, tips and messages stay readable, but can't
// be replied to, tipped, liked or deleted. The app reads contract v7 by default (contract.ts, contractScan.ts) and
// comes here only for what was sent to an earlier contract. The app imports it as `preV7`.
//
// To drop it:
// - Delete this folder, then remove what refers to it: search the code for 'preV7' and 'pre-v7', and follow the
//   compile errors. App's contracts list then holds contract v7 alone, and its history starts at v7's deploy block.
// - Bump the DB version (db.ts) to clear the cache once, as its v6 step does: what came from those contracts is cached
//   too (its ids prefixed v1: to v6:), and a cached post is shown again from a captured range without its contract
//   being checked.
export { contracts, isContract, isId } from './contracts';
export { getNewPost, isMessageReadable, processMessage, processTip, readIndexerReceipt, readRpcReceiptEvents } from './scan';
