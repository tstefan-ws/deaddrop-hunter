// What public reports say about the operators in our data, by cluster id.
// Every `name` needs a source that names the exact wallet or contract. A kit name says which tool is
// used, never who the person is. Entries with no sources are our own nicknames and say so.

const BLUETEAM = ['blueteam.cool', 'https://blueteam.cool/posts/etherhiding-ecosystem-mapped/'];
const MALANTA = ['Malanta', 'https://www.malanta.ai/blog-posts/blockchain-clickfix-attacker-infrastructure'];
const OHEY = ['Ohey', 'https://ohey.ca/threats/etherhiding/contracts/'];

const LENAI_KIT = {
  name: 'LenAI kit',
  about: 'A ClickFix kit sold to many customers. The name says which kit this is, not who runs it.',
  sources: [[...OHEY, 'Lists a contract from this wallet']],
};

const BY_CLUSTER = {
  'c-caf2c54e': {
    name: 'LenAI',
    about: 'LenAI sells the Aeternum loader and the ErrTraffic kit, so this wallet serves many customers. An address here belongs to a customer we can’t name.',
    sources: [
      ['Unit 42', 'https://unit42.paloaltonetworks.com/aeternum-blockchain-c2-analysis/', 'Names the wallet'],
      ['StrikeReady', 'https://www.strikeready.com/blog/clickfix-blockchain-c2-windows-macos', 'Names the wallet'],
      [...BLUETEAM, 'Names the wallet'],
      [...MALANTA, 'Names the wallet'],
    ],
  },
  'c-34c15320': {
    name: 'ErrTraffic, “Analytics” cluster',
    about: 'This operator keeps one main contract and rewrites the address inside it. Infected websites read the contract, so a blocked domain is replaced without touching those sites again. Visitors see a fake “verify you are human” page.',
    advice: ['Block the full host name, not the parent domain.', 'Several of these look like hijacked subdomains of real businesses.'],
    sources: [
      [...BLUETEAM, 'Names the wallet and the contract'],
      [...MALANTA, 'Names the wallet and the contract'],
      ['Sekoia', 'https://www.sekoia.com/blog/unveiling-errtraffic-inside-a-growing-clickfix-malware-distribution-framework', 'Gives the cluster its name'],
    ],
  },
  'c-d7d0b350': {
    name: 'Slaiclind (XorVeil)',
    about: 'Malanta rates this wallet and 0x36f5…7d53 as one operator, with high confidence.',
    sources: [[...MALANTA, 'Names the wallet']],
  },
  'c-36f570d1': {
    name: 'Slaiclind (XorVeil)',
    about: 'Malanta rates this wallet and 0xd7d0…0949 as one operator, with high confidence.',
    sources: [[...MALANTA, 'Names the wallet']],
  },
  'c-4b3ebea0': {
    name: 'ErrTraffic overlay deployer',
    about: 'Seen in fake job interview lures. The report does not prove who owns the wallet.',
    sources: [['Newton Paul', 'https://newtonpaul.com/blog/dprk-contagious-interview-polygon-loader/', 'Names the wallet']],
  },
  'c-de275ad3': {
    name: 'SmartLoader',
    about: 'Two sources tie this operator’s contract to the SmartLoader malware. Neither names the wallet or a person.',
    sources: [
      ['Netskope', 'https://www.netskope.com/blog/developers-in-the-crosshairs-fake-ai-tools-deliver-infostealer', 'Names the contract'],
      ['SmartLoader C2 tracker', 'https://github.com/studennikov-serg/smartloader-c2-tracker', 'Names the contract'],
    ],
  },
  'c-9f717c18': {
    name: 'PermitKey wallet drainer',
    about: 'PermitKey is a kit that empties crypto wallets.',
    sources: [[...OHEY, 'Lists a contract from this wallet']],
  },
  'c-7a9f3e12': {
    name: 'BW panel',
    about: 'Ohey lists a contract from this wallet as BW panel.',
    sources: [[...OHEY, 'Lists a contract from this wallet']],
  },
  'c-c0f2dbf3': LENAI_KIT,
  'c-1a71eb79': LENAI_KIT,
  'c-720a9e69': LENAI_KIT,
  'c-e3a29d16': LENAI_KIT,
  'c-0000021b': LENAI_KIT,
  'c-19532c0f': {
    name: 'Hidden Monero miner',
    nickname: true,
    about: 'These contracts hold settings for a hidden miner: which pool to join and which wallet gets paid. It behaves like SilentCryptoMiner, a public miner builder, but that is a likely match and not a proven one.',
    sources: [],
  },
  'c-de2f7044': {
    name: 'The gelentvwagen operator',
    nickname: true,
    about: 'We gave this operator a nickname from one of its domains. We found no public report about it.',
    sources: [],
  },
};

export const knownOperator = (clusterId) => (clusterId && Object.hasOwn(BY_CLUSTER, clusterId) ? BY_CLUSTER[clusterId] : null);

/** Shown on the Latest page, in this order, when they are in the data. */
export const FEATURED = ['c-34c15320', 'c-caf2c54e', 'c-de2f7044'];
