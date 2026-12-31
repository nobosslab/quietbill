type Mixnet = Pick<typeof import("@nymproject/mix-fetch"), "setupMixTunnel" | "mixFetch">;
/** Opens one tunnel for this command and puts it in the place of `fetch`. Nothing else here uses the network. */
export declare function throughMixnet(load?: () => Promise<Mixnet>): Promise<void>;
export {};
