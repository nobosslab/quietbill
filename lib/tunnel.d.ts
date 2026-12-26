/** Leads a public address to this port and stays until this process ends. When the tunnel breaks off it starts a new one, and `tell` hears each address. */
export declare function tunnel(port: number, tell: (url: string) => void, { command, wait, pause }?: {
    command?: string | undefined;
    wait?: number | undefined;
    pause?: number | undefined;
}): Promise<() => void>;
