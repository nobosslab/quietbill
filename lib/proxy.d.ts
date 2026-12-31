export declare const throughNym: (env: NodeJS.ProcessEnv) => boolean;
/** What Node needs to see when it starts, or undefined when nothing is asked for or all of it is there. Only addresses on this machine go directly. */
export declare function proxied(env: NodeJS.ProcessEnv): Record<string, string> | undefined;
/** Node reads these once, at its start. So the command starts anew in the same process, with them. */
export declare function throughProxy(): void;
/** Inside somebody else's program we cannot do that. Better nothing at all than a request that shows the address. */
export declare function mustBeProxied(): void;
