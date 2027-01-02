# Moderation on Idena Social

Idena Social has no central administrator. Moderation decisions are recorded on the Idena blockchain by the **idena.social-mod** contract. They cover which accounts are banned, which posts are hidden, and who the moderators are. Each Idena Social app reads those decisions and chooses what to show. The contract only records decisions; it can't delete anything.

This document explains how moderation works in this app (idena.social-ui):

- **For everyone:** [who moderates](#who-moderates), [what gets hidden](#what-gets-hidden), [reporting](#reporting) and [appeals](#appeals).
- **For moderators:** [the moderator's guide](#the-moderators-guide).
- **For developers:** [the technical reference](#technical-reference).

The contract's own README is the reference for its methods, storage, events and gas.

---

## How moderation works

### Who moderates

There are two kinds of moderator:

- **Stakers** are identities with at least 1,000,000 iDNA staked. The contract checks the stake on a staker's first action in an epoch and trusts it until the epoch ends. Stake only drops at validation, when the epoch turns over and that trust lapses, so a staker whose stake drops below the threshold stops moderating straight away. The exception is an identity killed mid-epoch after its stake was confirmed: it keeps a staker's powers until the epoch ends.
- **Vouched moderators** are accounts that at least one staker has vouched for. A staker can have at most 5 vouches in effect at a time. A vouch stays in effect until its staker withdraws it, or until any staker revokes every vouch for that account.

Neither kind can be banned. A vouched moderator becomes bannable once a staker revokes their vouches.

| Role | Can |
|---|---|
| **Staker** | Everything a vouched moderator can, plus vouch for accounts and revoke vouches |
| **Vouched moderator** | Ban and unban accounts, hide and restore posts |
| **Anyone not banned** | Report accounts and posts |
| **Banned account** | Only withdraw vouches it made earlier; can't report |

The account you're logged in with determines your role, just as it determines who posts. Logged out, you have none. Your role shows as a badge on your own profile.

### What moderators can do

- **Ban an account**, for a number of epochs or permanently. A new ban replaces the previous one, and bans expire on their own.
- **Hide a post or a public message** (a "transaction ban"). It stays hidden until a moderator restores it, even if its author is never banned. Moderators can hide up to 100 posts in one transaction.
- **Unban an account or restore a post or public message**, optionally giving a reason.

Every decision is public on the blockchain: who made it, when, and the reason given.

### What gets hidden

#### Posts, replies and comments

1. **Posts made while their author is banned** are never shown anywhere. That covers feeds, threads, profiles and Notifications.
2. **Posts made before the ban, and posts hidden individually,** depend on their replies:
   - a post with replies or comments that are still shown stays in place as a placeholder, so the conversation under it survives;
   - otherwise it's removed entirely.

   The placeholder shows no content, no author and no actions.
3. **After an unban, or when a ban expires,** everything comes back, including posts made during the ban. Posts that were hidden individually stay hidden until they're restored.

| Hidden by | Placeholder |
|---|---|
| Moderators | "Post hidden by moderators · Spam" (with the reason, if one was given) |
| This app's own list ([see below](#this-apps-own-ban-list)) | "Post hidden" |

**Likes and tips from banned accounts still count.** In the likes and tips lists they carry a "Banned" label.

#### Public messages

A public message that's hidden, or sent by a banned account (before or during the ban), is left out of its conversation for everyone, moderators included: it has no placeholder and no Show. A message hidden individually is listed on the Moderation page's Banned tab and in the Log by its sender, without its text, with a link to its conversation. A message hidden before your browser first scanned it was never downloaded, so it's found through the indexer and links to the explorer instead.

#### Accounts

- **Profile details:** a banned account shows only its address and its robohash avatar, with no profile name, bio or picture. The app doesn't download the picture at all. After a ban ends, the details return when the cached profile is refreshed, within 24 hours.
- **The banned account's profile** shows a banner: "Banned until epoch 182 · Spam" or "Banned permanently", the moderator who banned it, and a **Message moderator** button.
- **Direct messages** from banned accounts are still delivered. The sender is labelled "Banned".
- **Notifications** shows no notifications for hidden replies and comments.
- **Activity** lists nothing for hidden posts, replies and comments, or for anything in a removed thread. Likes and tips from banned accounts still show, with the "Banned" label.
- **If your own account is banned,** your profile shows the banner, and the composers warn you before you pay a fee: "Your account is banned until epoch 182: your posts won't be shown on idena.social." The posting contract can't stop the post from being sent, but this app won't show it.

#### Link previews

A link to a hidden post, or to a banned account or its posts, shows the site's own preview when it's shared, with no name, text or picture. So does any link while the moderation contract can't be read. idena.social checks again within 10 minutes, but apps such as X and Facebook keep previews they've already made for as long as they choose.

### Reporting

Anyone the contract hasn't banned can report an account or a post. A reason is required.

**Where to report:**
- **The "⋯" menu on posts, replies and comments:** "Report post…" or "Report @alice…".
- **A profile:** the flag button next to Message.
- **A one-on-one conversation:** "Report" in its header. This reports the account, not a message: moderators can't read direct messages, so a message would give them nothing to review.
- **A public message:** "Report" under the message, in its conversation. The sheet reads "Report message by @alice".

**The option isn't offered:**
- for your own posts and account;
- for accounts that are already banned;
- when the contract has banned you.

If you're not logged in, the report sheet asks you to log in.

```
Report post by @alice                          ✕
───────────────────────────────────────────────
A post by
alice                    Human · Age 12 · Stake 4200
Why?
[Spam] [Scam/phishing] [Illegal] [Harassment] [Other]
 ┌───────────────────────────────────────────┐
 │ Fake airdrop link                         │
 └───────────────────────────────────────────┘
                                 17 / 280 bytes
Reports are public on the blockchain: anyone can
see your address and this reason.
Max fee 2.42 iDNA: only the gas used is charged.
                            [Cancel]  [Report]
```

- **Reason:** Report stays disabled until you pick a reason or type one. "Other" asks you to write it. Reasons can be up to 280 bytes; most characters are 1 byte, but accented letters, other alphabets and emoji take 2 to 4.
- **Reports are public.** A report is a blockchain event that includes your address. Keep that in mind before reporting someone who might retaliate.
- **Once is enough.** If you've already reported something, the sheet shows "You reported this on 21 Nov 2026: Spam" instead of the button.
- **Cost:** about 0.6 iDNA with a short reason, up to about 1.3 iDNA with a 280-byte one ([fees](#fees)).

Moderators can report too, alongside their own tools.

### Appeals

A banned account's profile names the moderator who banned it and offers **Message moderator**. Messages from banned accounts are still delivered, so that's the way to ask for a ban to be reviewed. Any moderator can unban an account, not only the one who banned it.

### This app's own ban list

Separately from the contract, whoever runs this app can hide accounts and posts in its code. These are the UI ban lists ([configuration](#configuration)). Things to know about them:

- **They only add to what's hidden.** A listed account or post stays hidden whatever the contract says, and an on-chain unban can't lift it. There's no list that un-hides anything the contract hides.
- **They affect what's shown, not who moderates.** A listed moderator can still moderate on chain, and this app still applies their decisions.
- **A listed account's profile** reads "This account is hidden on idena.social". All of its posts follow rule 2 above: there's no ban date, so they're placeholders if they have replies and are removed otherwise.

---

## The moderator's guide

### Seeing hidden content: Show

- **In normal views** you see the same as everyone else, except that placeholders offer **Show**.
- **Show reveals the post in place, on your screen only.** The post is marked "Hidden from others · reason", with these actions:
  - **Hide again**;
  - **Restore…**, for a post hidden individually through the contract;
  - **Moderate @author**, which opens the author's Moderate panel.

  Like, reply and tip are disabled on a revealed post, because a reply would turn a removed post into a public placeholder.
- **Revealing doesn't last.** Nothing is saved: revealed posts hide again when you navigate away or reload. Their text and media are fetched when you reveal them and aren't stored.
- **Posts removed entirely** have no placeholder. You reach them through the Moderation page, where hidden posts are collapsed behind Show too.
- **Show needs you to be logged in** with the moderator's account ([next section](#verifying-that-you-own-your-address)), like every moderator action, and with a login that proves you own it: your private key or your own node, not just your address.

### Verifying that you own your address

Your moderator role, and with it Show, comes from the account you're logged in with. Logging in with your private key or your own node proves that you own that account, so nobody can use Show by claiming a moderator's address.

- **Logged in with your private key:** the app checks that your encrypted key, with its password, unlocks to the account's address. This browser saves the key only encrypted with that password, never the password, and asks for it to unlock the key when no tab of the app has it unlocked.
- **Logged in with your own node:** the app has the node export its key under a one-time password, and checks that the key unlocks to the node's address.
- **Logged in with your address:** nothing is checked, since anyone can type any address, so there's no Show: placeholders say "Log in with your private key or node to show it." in its place. Your role, its badge and every moderator action still work. Each action is signed in the Idena Web App, and the contract checks who signed it.

Both checks are free and send no transaction. They run again each time the app starts; until they finish, the Moderation page shows "Checking your login…". The proof lasts until you log out.

**What this does and doesn't protect.** Hidden content is still public on the blockchain and on IPFS. The check stops people impersonating a moderator in this app. It isn't access control over the content.

### The "⋯" menu

Every post, reply and comment has one. **Copy link** copies the link to its own page: a reply or comment opens spotlighted under its post.

```
┌──────────────────────────────────┐
│ Copy link                        │
│ View on explorer                 │
│ Report post…                     │
│ Report @alice…                   │
│ ──────────── Moderation ──────── │  moderators only
│ Hide this post…                  │
│ Ban @alice…                      │
└──────────────────────────────────┘
```

Actions the contract would refuse are shown disabled, with the reason: "Stakers can't be banned." or "Moderators can't be banned: a staker must revoke their vouches first." Your own posts have no Report or Ban items. Placeholders have no menu: Restore and Unban are on revealed posts, in the Moderate panel and on the Moderation page.

### The Moderate panel

**Moderate** is on every other account's profile, and in a one-on-one conversation's header. The panel shows:
- the account's current ban, and who made it;
- whether it's a staker, who vouches for it, and who it vouches for;
- reports against it: how many accounts reported it, the newest, and up to three reasons, with a link to the Reports tab.

Its actions depend on the account and on your role:
- **Ban…** or **Unban…**;
- for stakers: **Vouch as moderator…** or **Withdraw vouch…**, and **Revoke moderator status…** ([vouching](#vouching)).

### The Moderation page

It's in the menu for moderators only, because it shows hidden content. Its badge counts report groups that have a report you haven't seen yet; opening the Reports tab clears it. The header shows your role.

- **Reports** (`/moderation`): the [reports queue](#the-reports-queue).
- **Banned** (`/moderation/banned`):
  - accounts banned through the contract, each with **Review posts** ([cleaning up](#cleaning-up-a-banned-account)) and **Unban…**;
  - posts and public messages hidden individually, each with **Restore…**. A public message shows its sender, its age and a link to its conversation, or to the explorer ([public messages](#public-messages));
  - "Hidden by this UI (in code)": this app's own list, read-only.
- **Log** (`/moderation/log`): every moderation action, newest first, with its moderator, reason and time, including the reasons given for unbans and restores. Hidden posts are collapsed behind Show; visible ones link to the post, or to the reply's or comment's own page. Public messages link to their conversation, or to the explorer. Reports aren't listed here.
- **Moderators** (`/moderation/moderators`): vouched moderators and who vouches for them.
- **My vouches** (`/moderation/vouches`): for stakers, and for anyone with vouches still in effect ([vouching](#vouching)).

### The reports queue

```
┌───────────────────────────────────────────────┐
│ Post by alice · 4 reporters · newest 2h       │
│ ┌───────────────────────────────────────────┐ │
│ │ Get 1000 iDNA free at …                   │ │
│ │ View the post                             │ │
│ └───────────────────────────────────────────┘ │
│ • Spam                         Ban reporter…  │
│   0x12… · Human, stake 3,400 · 2h             │
│ • Scam/phishing                Ban reporter…  │
│   0x9a… · Verified, stake 120 · 5h            │
│ • …                                           │
│ +1 more                                       │
│ [Hide post…]  [Ban alice…]  [Dismiss]         │
└───────────────────────────────────────────────┘
```

- **Grouping:** reports are grouped by what they target, an account or a post, and each reporter counts once, with their latest reason. Groups with the most reporters come first, then the most recent.
- **Who reported:** anyone not banned can report, including addresses with no identity. So each report shows the reporter's identity status and stake. **Validated reporters only** limits the queue to Newbie, Verified and Human reporters.
- **What was reported:**
  - a reported account shows its status, age and stake;
  - a reported post shows its text and media, with a link to it (a reply or comment opens on its own page, spotlighted under its post). A post that's hidden is collapsed behind Show;
  - a reported public message shows its text, or "Hidden from others." once it's hidden, with a link to its conversation, and offers **Hide message…**;
  - any other reported transaction (a direct message, or a post too old to have been loaded) shows its type and sender, with an explorer link. Ban is offered, but Hide isn't.
- **Resolved groups:** a group closes while its account is banned, or while its post is hidden (individually, or because its author is banned). If the ban or hide is lifted, it opens again. **Show resolved or dismissed** lists closed groups below the open ones.
- **Dismiss** closes a group in your browser only: the contract can't record a dismissal, so other moderators still see it. A newer report reopens it, and **Reopen** undoes a dismissal.
- **Report spam:** **Ban reporter…** bans an account that floods the queue. Reports from accounts that are banned leave the queue, and banned accounts can't report.

### Banning, unbanning, hiding, restoring

Each action opens a sheet that checks it against the contract as soon as it opens, and again just before you sign ([checks before signing](#checks-before-signing)). If the contract would refuse it, the sheet says why, and the action stays disabled.

#### Ban

```
Ban alice                                      ✕
───────────────────────────────────────────────
alice                    Human · Age 12 · Stake 4200
┌───────────────────────────────────────────────┐
│ Banned until epoch 182 · spam                 │
│ by 0x9f…                                      │
│ This ban will replace it.                     │
└───────────────────────────────────────────────┘
Duration
 (•) Until the next validation (14 Dec)
 ( ) 3 epochs
 ( ) 10 epochs
 ( ) Permanent
 ( ) Custom  [____] epochs
Reason
[Spam] [Scam/phishing] [Illegal] [Harassment]
 ┌───────────────────────────────────────────┐
 │ Repeated link spam in #trading            │
 └───────────────────────────────────────────┘
                                 30 / 280 bytes
Hides alice's posts, replies and comments on
idena.social while the ban lasts.
Max fee 8.92 iDNA: only the gas used is charged.
                               [Cancel]  [Ban]
```

- **Duration:** "Until the next validation" lasts one epoch. Its date comes from the network's next validation time. Longer bans are given in epochs, because epochs vary in length. A custom ban can be up to 65,535 epochs.
- **Reasons:** the chips keep reasons consistent across moderators, which keeps the log readable.

#### Hide a post

The same sheet without a duration: "Only this post is hidden. alice can keep posting."

A public message is hidden the same way, with **Hide** under it in its conversation or **Hide message…** in the reports queue. The sheet then reads "Hide message" and "Only this message is hidden."

#### Unban

The sheet shows the current ban, takes an optional reason ([Appeal accepted] [Mistake]), and says what the unban changes, counting the posts this app has loaded, except those their author deleted: "12 posts restored, 5 posts shown for the first time (made during the ban). 3 posts hidden individually stay hidden."

#### Restore a post

The same, for one post. If its author is still banned, the sheet says so: "alice is banned, so this post stays hidden until the ban ends."

A hidden public message is restored from the Banned tab, with "Restore message" as the sheet's title.

#### While it's on its way

Once the transaction is sent, the sheet waits for its receipt, and it can't be closed in the meantime. "Done." means the contract applied the action; it shows across the app at once. If the contract refused it, the sheet shows the contract's reason: "Rejected: <reason>. The fee was still charged." If the node drops the transaction before it's in a block, the sheet says so, and nothing was charged for it. After 5 minutes without either, the sheet stops waiting, and the transaction may still go through.

Logged in with your address, the transaction opens in the Idena Web App in a new tab, and the sheet asks you to sign it there. It waits up to 10 minutes, as it has to be signed first, and **Stop waiting** unlocks it sooner. A transaction you signed still goes through, and shows once it's in a block.

### Cleaning up a banned account

Unbanning brings back everything the account posted, including posts made during the ban. Before unbanning, a moderator can hide the posts that should stay hidden. **Review posts** on the Banned tab opens `/moderation/banned/<address>`:

```
alice
Banned until epoch 182 · spam
by 0x9f…
───────────────────────────────────────────────
Posted during the ban: they first appear on the unban
 ☑ Post · Nov 20 · Show
 ☑ …
Posted before the ban: restored on the unban
 ☑ Post · Nov 18 · Show
 ☐ Reply · Nov 02 · Show
 ☑ …
Already hidden individually (3): they stay hidden
 …
───────────────────────────────────────────────
                [Hide 46 selected…]  [Unban…]
```

- **Everything starts selected.** Untick the posts that should come back.
- **Only posts this app has loaded are listed.** Scanning further back finds older ones. Posts their author deleted aren't listed: they don't come back.
- **One reason for the whole batch,** optional and best left short: the reason goes in every post's event, so a long one adds to every post's cost ([fees](#fees)). The account's ban already explains why.
- **Up to 100 posts per transaction.** The sheet says how many transactions a selection needs, for example "147 posts · 2 transactions (100 + 47)". They're sent one after another, each once the one before is confirmed: "Transaction 1 of 2: Waiting for confirmation…". Logged in with your address, each needs its own click, because browsers only let the app open the Idena Web App's tab right after one: "Transaction 1 of 2 done.", then **Sign transaction 2 of 2**.
- **Resending is safe.** The contract skips posts that are already hidden, so if you're not sure a batch went through, send the same selection again.

### Vouching

Stakers make other accounts moderators by vouching for them.

- **Vouch as moderator…** is in the Moderate panel, for stakers, on accounts that aren't stakers themselves. It's disabled, with the reason, when the account is banned or all 5 of your vouches are in use. The confirmation is explicit: "alice will be able to ban and unban any non-moderator, and hide and restore posts. Your vouch stays even if your stake drops. You can withdraw it at any time." It also shows who else vouches and how many of your vouches are in use.
- **Withdraw vouch…** replaces it once you vouch for the account, and says whether the account stays a moderator through other vouches.
- **Revoke moderator status…** removes every vouch for a vouched moderator, whoever made them: "Removes all 4 vouches for alice, from 0xab…, 0xcd…, …. alice stops being a moderator immediately and can then be banned." Each of those stakers gets their vouch back to use again. It isn't offered for an account that is also a staker, since that account moderates through its stake.
- **My vouches (2/5)** lists your vouches with when you made them, whether others also vouch, and **Withdraw…** on each.
- **If your stake drops below the threshold, or the contract bans you,** your vouches stay in effect, but you can't moderate. A drop at validation takes effect with the new epoch. If your identity is killed mid-epoch, the contract keeps accepting your actions until the epoch ends, provided it confirmed your stake that epoch, but this app goes by your current stake and stops offering them. The Moderation menu item stays, and the page shows only My vouches, headed "You can no longer moderate, but your 3 vouches stay in effect."
- **Near the threshold,** a staker within 5% of it sees "Stake 1,003,120: you stop moderating below 1,000,000." on the Moderation page.

### Fees

Only the gas a transaction uses is charged. The **max fee** shown on each sheet is a cap that your balance must cover when you sign. Most of it is gas reserved for the contract's stake check, and that reserved gas isn't spent. A staker's max fee always includes it, even once the contract has confirmed their stake for the epoch and skips the check. A staker's 1,000,000 iDNA is locked in stake, so the max fee has to come from the account's liquid balance.

Fees scale with the network's fee per gas, so they're given here at 0.000112 iDNA. The table was measured on the previous contract (`0x8A44bA30…`), before the history index; how the current one differs is below the table. Measured rows were measured on mainnet at 0.000123 iDNA and scaled to match; their reasons were 7 to 24 bytes, and a longer reason costs more.

Rows marked *est.* weren't measured on that contract. They're conservative estimates: the measured cost on the contract before it, less 5,000 gas for the call and for each callback, rounded up. That contract saved more than that on every action measured. A staker's estimate is for their first action in an epoch; later ones skip the stake check and cost less.

| Action | Charged | Max fee |
|---|---|---|
| Ban, as a vouched moderator | 1.42 iDNA | 8.9 |
| Ban, as a staker | 2.3 iDNA *est.* | 8.9 |
| Hide a post, as a vouched moderator | 1.11 iDNA | 4.7 |
| Hide a post, as a staker | 1.7 iDNA *est.* | 5.4 |
| Restore a post, as a vouched moderator | 0.78 iDNA | 4.7 |
| Restore a post, as a staker | 1.5 iDNA *est.* | 5.4 |
| Unban, as a vouched moderator | 0.75 iDNA | 4.6 |
| Unban, as a staker | 1.4 iDNA *est.* | 5.4 |
| Hide 2 posts in one batch, as a staker | 2.3 iDNA *est.* | 7.2 |
| Report, 22-byte reason | 0.57 iDNA | 2.4 |
| Report, 278-byte reason | 1.3 iDNA *est.* | 2.8 |
| Vouch, as a staker's first action in the epoch | 1.65 iDNA | 5.3 |
| Withdraw a vouch | 0.8 iDNA *est.* | 2.5 |
| Revoke (one voucher), as a staker | 1.3 iDNA *est.* | 5.4 |

The current contract, with its history index, costs a little more than the table, measured in the contract runner: about 340 more gas per action (0.04 iDNA), 940 more for a ban (0.11 iDNA), and 2,700 more for a ban that replaces one still in effect (0.30 iDNA), since it reads the ban it replaces. Hiding posts costs less, because their reason is no longer stored: a hide with a short reason costs about what the table says, one with a 280-byte reason about 38% less, and in a batch each post costs from about 0.5 iDNA with no reason to about 0.8 iDNA with a 280-byte reason. Its costs haven't been measured on mainnet yet.

On the current contract, a batch costs about 0.5 iDNA for each extra post with no reason, and up to about 0.8 iDNA per post with a 280-byte reason, because the reason goes in every post's event. A full batch of 100 is roughly 50 to 80 iDNA. A vouched moderator's actions run directly in the contract, with no stake check, which is why they cost less. So do a staker's after their first action in an epoch, except that a ban always checks that its target isn't a staker.

---

## Technical reference

### Configuration

Moderation is configured in code only (`src/logic/moderation.ts`); none of it appears in Settings.

```ts
// The idena.social-mod contract the app follows. null turns the contract integration off.
export const moderationConfig: ModerationConfig | null = {
    contractAddress: '0x…',
    // The contract stores each ban's start time and indexes the blocks of its events (idena.social-mod ea17741 and later).
    historyIndex: true,
    // The rest mirror the contract's rules: update them with the contract.
    stakeThreshold: 1_000_000,
    maxVouches: 5,
    maxReasonBytes: 280,
    maxBanEpochs: 65_535,
    maxTransactionBatch: 100,
    defaultCallbackGas: 4_000_000,
    gasPerBatchedBan: 1_100_000, // 2_000_000 for a contract without a history index
    gasPerExistingVoucher: 60_000, // approximate, for vouch and revokeVouches
};

// Hidden by this app whatever the contract says, even when the config is null.
// Any case, with or without 0x. Removing an entry is the only way to lift it.
export const uiBannedAddresses: string[] = [
    // '0x1234…', // spam, 2026-11-21
];

export const uiBannedTransactions: string[] = [
    // '0xabcd…', // illegal content
];
```

- **`null` turns off everything that comes from the contract:** no event replay, no contract bans, no "⋯" menu, no reporting, no Moderation page and no badges. With `null` and empty UI lists, the app shows everything.
- **Changing `contractAddress`:** the cache records which contract it was built from, and when that differs, it's cleared and the new contract is replayed from its first transaction.
- **`historyIndex`:** set it for a contract that stores when each ban started and records the blocks its events are in (its README, "Reading history"). With it, an app that finds posts with RPC reads moderation from the node and makes no moderation requests to the indexer ([how the app reads the contract](#how-the-app-reads-the-contract)). Without it, moderation's history comes from the indexer. Such a contract also reserves less gas per post in a batch: set `gasPerBatchedBan` to `1_100_000` with it.
- **UI ban lists:** entries are normalised when the module loads, so they can be pasted in any case. A unit test checks that each entry is a 20-byte address or a 32-byte hash, so a typo can't quietly match nothing.

### How the app reads the contract

- **History comes from the indexer,** unless the contract has a history index and posts are found with RPC (see below). The app lists the contract's transactions from the indexer (`api/Address/<contract>/Txs`) and fetches each relevant one's events (`api/Transaction/<hash>/Events`). A node can't list a contract's transactions: `bcn_transactions` only covers the node's own accounts, and the default node blocks it.
- **Replay:** events are applied in chain order to derive the active address bans (with the start of each uninterrupted ban), transaction bans, vouches and reports. Failed transactions are skipped. A callback that refuses an action leaves a successful transaction without the action's event, so the events, not the receipts' success flags, are the truth.
- **Polling:** every 10 seconds, the app asks for the contract's newest transactions until it reaches the last one it applied. Transactions still in the mempool are left for later. A sync is applied and saved only once every page and event list has arrived, so an interrupted sync simply runs again. At startup, scanning waits for one sync, for at most 5 seconds, so it doesn't fetch content that's about to be hidden.
- **With RPC, new transactions come from the node.** When posts are found with RPC, the block scanner already reads every new block's transaction receipts, so it applies moderation transactions from those, in block order, before the block's posts. The history is still synced at startup (and after switching to RPC), until a sync succeeds 2 minutes later and, from a node, has been read to the end: by then everything mined before the scanner started has been replayed. After that it's no longer polled, so a busy network doesn't send every visitor's moderation poll to a shared server. Transactions applied from receipts are kept in memory only, and the next startup sync replays them. Report events come with the receipt, so reports applied this way need no second pass.
- **With RPC and a history index, moderation comes from the node.** An ordinary visitor reads the contract's current state with `contract_iterateMap`: bans (`b:`, including when each uninterrupted ban started), hidden posts (`t:`) and vouched moderators (`m:`). Then it follows only the blocks after that in the contract's `h:` index, reading their moderation events from the blocks' receipts (`bcn_blockAt`, `bcn_txReceipt`). That's a few requests however long the history is, and a later visit only reads the blocks since the last one. Ordinary visitors make no moderation requests to the indexer at all.
- **Visitors don't read reports.** The contract indexes report blocks apart (`r:`), and visitors never read them, so report spam doesn't slow them down. The reports you send from this browser are kept in its cache, so the report sheet still shows "You reported this". Another browser won't know about them.
- **Moderators replay the whole history** (every block in `h:` and `r:`, up to 10 pages of 20 blocks per sync) for the moderation log, the reports queue and vouches. Until the replay reaches the block the contract's state was read at, that state decides what's hidden. Moderators still use the indexer for looking up reported transactions that aren't loaded posts.
- **Hidden posts' reasons are only in the contract's events.** So a visitor sees "Post hidden by moderators" without the reason for a post hidden before their first visit; posts hidden after it show the reason. On the Banned page, a hidden post's time and reason appear once the replay reaches it.
- **Reports are replayed separately.** Anyone can send reports cheaply, and each transaction needs its own events request. So the main sync only notes report transactions (hash, sender and place in chain order). A second pass fetches their events, 20 per poll: every report for moderators, only your own for everyone else (for "You reported this"). Report spam therefore can't delay bans, and visitors don't make a request for every report ever sent.
- **Ban expiry** compares a ban's `endEpoch` with the current epoch from `dna_epoch`. The epoch is refreshed every 10 minutes, and every minute once the next validation is due.
- **Storage:** the replayed events and the replay's position are kept in IndexedDB (`moderation_events`, `moderation_meta`). The cache is replayed from scratch when the contract address or the replay version changes, when it's inconsistent, when the replay switches between the indexer and a node, and after Settings › clear cached content.
- **Hidden content isn't fetched.** The text and media of hidden posts aren't downloaded or cached when posts are scanned. Otherwise every viewer's browser would download and keep content the moderators removed, which could include illegal images. Once a ban ends they're fetched like any post's content stored on IPFS, when the post is about to show on screen. A moderator who reveals a hidden post fetches its content then, without caching it.
- **Map keys** (for `contract_readMap`) are lowercase `0x` addresses or hashes, as UTF-8 and then hex. Address lists (`m:`, `v:`) come back as hex, 40 characters per address. A stake epoch (`s:`) comes back as hex too: a 2-byte little-endian u16, so `0xf000` is epoch 240.

### Checks before signing

The default node (restricted.idena.io) blocks `contract_estimateCall`, and its `bcn_estimateRawTx` runs an unsigned call as the zero address (a signed one runs as its signer). A refused action is still charged, and when a stake check in the contract's callback refuses it, the transaction even succeeds ([confirming actions](#confirming-actions)). So the app repeats the contract's checks with `contract_readMap` and `dna_identity` reads before anything is signed, whichever of the three ways you're logged in, and sends moderation actions without a dry run, with the max fee from the gas they reserve ([gas](#gas)).

**Who counts as a staker** in the table below follows the contract: an address whose `dna_identity` stake is at least `stakeThreshold`, or whose `s:<address>` holds the current epoch from `dna_epoch`. The second covers an identity killed after the contract confirmed its stake that epoch. A failed read of either counts as the node not answering, never as "not a staker". Only these checks read `s:`; badges, menus, the Moderate panel and the Moderation page go by live stake.

| Action | Checks |
|---|---|
| Every action | Moderation is configured; you're logged in; nothing on the same target is already on its way; your balance covers the max fee |
| Moderator actions | You're a staker or a vouched moderator; `b:<you>` isn't active; the reason fits in `maxReasonBytes` |
| Ban | The target is an address and isn't you; it isn't a staker; `m:<target>` is empty (not a vouched moderator); the epochs are within `maxBanEpochs` |
| Unban | `b:<target>` is active |
| Hide / restore | `t:<hash>` is unset / set |
| Batch hide | 1 to `maxTransactionBatch` hashes, each a valid hash |
| Report | `b:<you>` isn't active; a reason is given and fits; an account target isn't you |
| Vouch | You're a staker and not banned; the target isn't you or banned, and you don't vouch for it yet; your vouches in effect (`v:<you>`, keeping those still listed in each target's `m:`) are fewer than `maxVouches` |
| Withdraw | You vouch for the target (allowed even if you're banned or no longer a staker) |
| Revoke | You're a staker and not banned; `m:<target>` isn't empty |

### Confirming actions

- **By receipt.** The app looks up the transaction every 3 seconds (`bcn_transaction`) until it's in a block, as the node fails a request for a pending transaction's receipt. One the node hasn't known for about a minute counts as dropped. Then the app reads the receipt (`bcn_txReceipt`) and checks for the action's own event (for example `ban`, or a `banTransaction` per newly hidden post). A refused action is charged either way, and shows in one of two ways:
  - **In a callback,** the transaction succeeds without the event, and the error comes from its `actionResult.subActionResults`. Checks that follow an identity lookup run there: a ban's, since it always looks up its target, and the stake check on a staker's first action in an epoch.
  - **Inside the call,** the transaction fails, with the error in the receipt's `error`. That's every other check, including every check on reports and withdrawals, and on a vouched moderator's or a confirmed staker's actions other than a ban.
- **Finding the transaction.** The node returns its hash as soon as it accepts it: `contract_call` when you're logged in with your own node, which signs it, or `bcn_sendRawTx` when you're logged in with your private key and this browser signs it. Logged in with your address, the Idena Web App signs and sends it, and no hash comes back. So the app reads each new block (`bcn_blockAt`, then `bcn_transaction`) for the transaction from your address with the nonce and epoch it was built with, since a nonce is used once per address and epoch. The restricted node has no list of an address's transactions. If that transaction has another recipient or payload, it took the built one's place, which can then never be mined, and the sheet says so: "Another transaction from your account took this one's place, so it was never sent. Nothing was charged for it."
- **Shown at once.** The indexer can lag the chain by a minute. So a confirmed transaction's events are applied to the app's state straight away, and dropped once the replay lists the transaction, or after 3 minutes.
- **One action per target at a time.** A second action on a target with one on its way would only be charged and refused, so it's blocked until the first settles.

### Gas

- **Send 0 iDNA.** The contract never reads the amount sent: on mainnet, idena-go gives a call that sends nothing a nil amount, which fails the call if the contract reads it.
- **Callback gas.** Every ban, and a staker's first action in an epoch, checks stake in a callback after an identity lookup. The callback's gas (`_gasLimit`, in WASM gas, which is 100 times finer than the gas the node charges) is reserved out of the transaction's gas limit, so the max fee has to cover it. A ban reserves it twice, because it looks up the target too. The callbacks use well under 2M WASM gas (on mainnet, a ban's used 0.64M and a staker's vouch 0.83M), so the app passes 2.5M rather than the contract's default 4M.
- **Confirmed stakers.** A lookup that finds the stake confirms it in `s:` until the epoch ends, and the staker's later actions run inline and reserve nothing, apart from a ban's lookup of its target. The app still sizes a staker's max fee for the lookup, which covers the inline path too.
- **Vouch and revoke** cost about 60,000 WASM gas more per voucher the target already has, so the app adds that for each voucher in `m:<target>`.
- **Batches:** a hidden post costs about 0.5M WASM gas with no reason and 1.4M with a 280-byte one. The contract's default reservation is 4M plus 2M per post. The app passes a tighter `_gasLimit` from the post count and the reason's length. A vouched moderator's batch runs inline, so its max fee covers the whole batch. A confirmed staker's batch runs inline too, and the max fee sized for its callback covers it.
- **The charge** is the gas used × the fee per gas, plus the size fee (10 gas per byte). A receipt's `txFee` is only part of it: the indexer's `fee` is the full charge.

### Implementation notes

- **"Replies that are still shown" is recursive.** Replies that are themselves removed don't count, so a spam post whose only replies are more spam disappears along with them.
- **Likes are posts.** A like is a reply whose text is an emoji. Likes don't count as replies when deciding on a placeholder, or every liked spam post would leave one. They're never hidden, so likes from banned accounts keep counting. A "like" that carries media isn't one any app sends: it's hidden like any other post, or a banned account could get media past every ban.
- **When "during the ban" starts.** It starts at the timestamp of the first `ban` event of the current uninterrupted ban. A replacement ban made while the previous one is in effect doesn't reset it; after an unban or expiry, the next ban starts a new period. The `epoch` field stored with a ban isn't used for this: a ban made mid-epoch would also catch that epoch's earlier posts.
- **Placeholders can appear late.** Replies arrive as blocks are scanned, so a removed post can become a placeholder once its first reply is found.

### Not supported

- **Moderation settings in the app.** The configuration is code-only by design.
- **Un-hiding what the contract hides.** The UI lists only add to it.
- **Shared report dismissals.** That would need a contract method or a server. Dismissals are kept per browser.
- **Moderating direct messages.** Moderators can't read them. Senders are labelled instead, and reports from a conversation target the account. Public messages can be reported, hidden and restored.
- **A public moderation log.** The Moderation page shows hidden content, so it's for moderators only. The decisions themselves are public on chain.
